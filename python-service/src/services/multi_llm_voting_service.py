"""Multi-LLM voting service for improved reliability in systematic reviews.

This service implements a multi-researcher voting paradigm using multiple LLMs.
Each LLM acts as an independent "researcher" evaluating sources against criteria.
The final decision is made by majority vote, mimicking traditional inter-rater
reliability approaches in systematic mapping studies.
"""

import logging
from dataclasses import dataclass, field
from statistics import mean
from typing import Any

from src.core.concurrency import together
from src.core.llm_provider import LLMProvider
from src.core.prompts import build_all_criteria_prompt
from src.core.replies import keep_replies, last_reply
from src.services.provider_trouble import ProviderTrouble
from src.services.screening_answers import (
    ALL_ANSWERS_SCHEMA,
    ANSWER_SCHEMA,
    Answer,
    answer_word,
    read_answer,
)

logger = logging.getLogger(__name__)


def _model_of(provider: LLMProvider) -> str | None:
    """The model a provider calls, as configured (None if it has no model attribute)."""
    model = getattr(provider, "model", None)
    return model if isinstance(model, str) and model else None


def _name_of(provider: LLMProvider) -> str:
    """ "claude" for a ClaudeProvider; a provider may also carry its own vote_name."""
    name = getattr(provider, "vote_name", None)
    if isinstance(name, str) and name:
        return name
    return type(provider).__name__.replace("Provider", "").lower()


@dataclass
class VoteResult:
    """Result from a single LLM's vote on a criterion."""

    provider: str
    # True: yes; False: no; None: unclear, or the vote failed (then error says why)
    decision: bool | None
    confidence: float
    reasoning: str
    error: str | None = None
    # The model the provider was asked to use, e.g. "claude-haiku-4-5-20251001"
    model: str | None = None
    # The words of the paper the answer rests on, and whether they are in its text
    quote: str = ""
    quote_found: bool | None = None
    # The reply as the model wrote it, which all of the above was read from; with all
    # criteria in one call, the one reply to all of them. None when no reply came
    reply: str | None = None
    # The model version the provider says answered, when it says so
    served: str | None = None

    @classmethod
    def from_answer(
        cls,
        provider: str,
        model: str | None,
        answer: Answer,
        reply: str | None = None,
        served: str | None = None,
    ) -> "VoteResult":
        return cls(
            provider=provider,
            decision=answer.decision,
            confidence=answer.confidence,
            reasoning=answer.reasoning,
            error=answer.error,
            model=model,
            quote=answer.quote,
            quote_found=answer.quote_found,
            reply=reply,
            served=served,
        )

    @property
    def unclear(self) -> bool:
        """True when the model answered that the text leaves the question open."""
        return self.error is None and self.decision is None

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for JSON serialization."""
        return {
            "provider": self.provider,
            "model": self.model,
            "decision": self.decision,
            "confidence": self.confidence,
            "reasoning": self.reasoning,
            "error": self.error,
            "quote": self.quote,
            "quote_found": self.quote_found,
            "reply": self.reply,
            "served": self.served,
        }


@dataclass
class AggregatedVote:
    """Aggregated voting result across multiple LLMs."""

    criterion: str
    final_decision: bool
    vote_count: int  # Number of votes for the winning decision
    total_voters: int  # Total number of voters
    agreement_ratio: float  # e.g., 0.67 for 2/3 agreement
    individual_votes: list[VoteResult] = field(default_factory=list)
    aggregated_confidence: float = 0.5
    aggregated_reasoning: str = ""
    # True when the votes settle nothing: fewer than two valid votes, or neither "yes"
    # nor "no" from more than half of them. final_decision is then False only as a
    # placeholder; the paper must go to human review rather than count this criterion
    # as not met.
    undecided: bool = False

    @property
    def failed_votes(self) -> int:
        """Number of providers whose vote failed (an error or an unusable reply)."""
        return sum(1 for v in self.individual_votes if v.error is not None)

    @property
    def unclear_votes(self) -> int:
        """Number of models that found the text leaves the question open."""
        return sum(1 for v in self.individual_votes if v.unclear)

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for JSON serialization."""
        return {
            "criterion": self.criterion,
            "final_decision": self.final_decision,
            "vote_count": self.vote_count,
            "total_voters": self.total_voters,
            "agreement_ratio": self.agreement_ratio,
            "individual_votes": [v.to_dict() for v in self.individual_votes],
            "aggregated_confidence": self.aggregated_confidence,
            "aggregated_reasoning": self.aggregated_reasoning,
            "undecided": self.undecided,
            "failed_votes": self.failed_votes,
            "unclear_votes": self.unclear_votes,
        }


@dataclass
class VotingSummary:
    """Summary of voting across all criteria."""

    total_providers: int
    providers_used: list[str]
    overall_agreement_ratio: float
    total_criteria_evaluated: int
    unanimous_decisions: int  # every provider voted and all agree
    split_decisions: int  # the valid votes disagree, but a majority decides
    undecided_criteria: int = 0  # no majority for "yes" or "no", or too few valid votes
    failed_votes: int = 0  # single votes that failed, summed over all criteria
    unclear_votes: int = 0  # single votes that answered "unclear"
    quotes_not_found: int = 0  # single votes whose quote is not in the paper's text
    models_used: list[str] = field(default_factory=list)  # in the order of providers_used

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for JSON serialization."""
        return {
            "total_providers": self.total_providers,
            "providers_used": self.providers_used,
            "overall_agreement_ratio": self.overall_agreement_ratio,
            "total_criteria_evaluated": self.total_criteria_evaluated,
            "unanimous_decisions": self.unanimous_decisions,
            "split_decisions": self.split_decisions,
            "undecided_criteria": self.undecided_criteria,
            "failed_votes": self.failed_votes,
            "unclear_votes": self.unclear_votes,
            "quotes_not_found": self.quotes_not_found,
            "models_used": self.models_used,
        }


class MultiLLMVotingService:
    """Service for multi-LLM consensus voting.

    Implements the multi-researcher paradigm from systematic mapping study methodology:
    - Each LLM independently answers each criterion with yes, no or unclear
    - More than half of the valid votes decide (no confidence weighting); without such a
      majority the criterion stays undecided and the paper goes to a person
    - A model whose answer cannot be used has no vote (minimum 2 for a majority)
    - A provider that does not answer at all is no vote either way: nothing is judged
    - Stores individual votes for audit trail
    """

    def __init__(self, providers: list[LLMProvider]):
        """Initialize with list of LLM providers.

        Args:
            providers: List of LLMProvider instances to use for voting.
                      Must have at least 2 providers.
        """
        if len(providers) < 2:
            raise ValueError(
                f"MultiLLMVotingService requires at least 2 providers. Got {len(providers)}."
            )
        self.providers = providers
        self.provider_names = [_name_of(p) for p in providers]
        # The exact model of each provider, recorded with every vote
        self.provider_models = [_model_of(p) for p in providers]

    async def vote_on_criterion(
        self,
        prompt: str,
        criterion: str,
        source_content: dict[str, Any] | None = None,
    ) -> AggregatedVote:
        """
        Have all providers vote on a single criterion.
        Returns aggregated result with majority decision.

        Args:
            prompt: The prompt to send to each LLM
            criterion: The criterion text being evaluated
            source_content: The paper as sent, to look the quotes up in

        Returns:
            AggregatedVote with final decision and individual votes
        """
        # Run all providers in parallel
        tasks = [
            self._get_single_vote(provider, name, prompt, source_content)
            for provider, name in zip(self.providers, self.provider_names, strict=True)
        ]

        votes: list[VoteResult] = await together(*tasks)
        return self._aggregate(criterion, votes)

    async def vote_on_all_criteria(
        self,
        inclusion_criteria: list[str],
        exclusion_criteria: list[str],
        source_content: dict[str, Any],
        research_questions: list[str],
    ) -> tuple[list[AggregatedVote], list[AggregatedVote]]:
        """Have every provider evaluate all criteria of a source in one call.

        The per-criterion path sends the document once per criterion and provider; this
        sends it once per provider (13 criteria and 3 providers: 3 calls instead of 39).
        Majority rule, the two-valid-votes minimum and the handling of failed votes are
        the same as in vote_on_criterion. One difference: a provider whose reply fails
        (an error, or a reply cut off at max_tokens) fails on every criterion at once.

        Returns:
            (inclusion_votes, exclusion_votes), one AggregatedVote per criterion, in the
            order the criteria were given.
        """
        criteria = list(inclusion_criteria) + list(exclusion_criteria)
        if not criteria:
            return [], []

        criterion_ids = [f"I{i}" for i in range(1, len(inclusion_criteria) + 1)] + [
            f"E{i}" for i in range(1, len(exclusion_criteria) + 1)
        ]
        prompt = build_all_criteria_prompt(
            inclusion_criteria=list(inclusion_criteria),
            exclusion_criteria=list(exclusion_criteria),
            source_content=source_content,
            research_questions=research_questions,
        )
        # Generous on purpose: OpenAI reasoning tokens and Gemini thinking tokens count
        # against this cap, and a reply cut off by it fails this provider on every
        # criterion at once. (Each per-criterion call gets the provider default, 4000.)
        max_tokens = 4000 + 500 * len(criteria)

        replies = await together(
            *[
                self._get_batch_reply(
                    provider, name, prompt, ALL_ANSWERS_SCHEMA, max_tokens, criterion_ids
                )
                for provider, name in zip(self.providers, self.provider_names, strict=True)
            ]
        )

        aggregated = []
        for criterion_id, criterion in zip(criterion_ids, criteria, strict=True):
            votes = [
                self._vote_from_evaluation(
                    name, evaluations.get(criterion_id), error, model, source_content, came
                )
                for name, model, (evaluations, error, came) in zip(
                    self.provider_names, self.provider_models, replies, strict=True
                )
            ]
            aggregated.append(self._aggregate(criterion, votes))

        split = len(inclusion_criteria)
        return aggregated[:split], aggregated[split:]

    async def _get_batch_reply(
        self,
        provider: LLMProvider,
        provider_name: str,
        prompt: str,
        response_schema: dict[str, Any],
        max_tokens: int,
        criterion_ids: list[str],
    ) -> tuple[dict[str, dict[str, Any]], str | None, tuple[str | None, str | None]]:
        """Call one provider for all criteria; return its evaluations keyed by criterion id.

        An unusable reply, or one without an "evaluations" list, returns an error message
        instead, which becomes a failed vote on every criterion for this provider. A
        provider that does not answer at all raises ProviderTrouble. The third part is
        the reply as it came, and the model version that wrote it.
        """
        with keep_replies() as kept:
            try:
                result = await provider.generate_structured_output(
                    prompt=prompt,
                    response_schema=response_schema,
                    max_tokens=max_tokens,
                )
            except ProviderTrouble:
                raise
            except Exception as e:
                logger.error(f"Batch vote failed for {provider_name}: {e}")
                return {}, str(e), last_reply(kept)
        came = last_reply(kept)

        evaluations = result.get("evaluations") if isinstance(result, dict) else None
        if not isinstance(evaluations, list):
            message = f"malformed structured output, no 'evaluations' list: {str(result)[:200]}"
            logger.error(f"Batch vote failed for {provider_name}: {message}")
            return {}, message, came
        return self._index_evaluations(evaluations, criterion_ids), None, came

    @staticmethod
    def _index_evaluations(
        evaluations: list[Any], criterion_ids: list[str]
    ) -> dict[str, dict[str, Any]]:
        """Key a reply's evaluations by criterion id.

        Matching never guesses: an evaluation without a known id is ignored, an id that
        appears more than once is ambiguous and ignored as well, and every criterion
        left without an evaluation gets a failed vote.
        """
        wanted = set(criterion_ids)
        by_id: dict[str, dict[str, Any]] = {}
        duplicates: set[str] = set()
        for item in evaluations:
            if not isinstance(item, dict):
                continue
            criterion_id = str(item.get("id", "")).strip().rstrip(".").upper()
            if criterion_id not in wanted:
                continue
            if criterion_id in by_id:
                duplicates.add(criterion_id)
            by_id[criterion_id] = item
        for criterion_id in duplicates:
            del by_id[criterion_id]
        return by_id

    @staticmethod
    def _vote_from_evaluation(
        provider_name: str,
        evaluation: dict[str, Any] | None,
        error: str | None,
        model: str | None = None,
        source_content: dict[str, Any] | None = None,
        came: tuple[str | None, str | None] = (None, None),
    ) -> VoteResult:
        """Turn one provider's evaluation of one criterion into a vote.

        Same rules as _get_single_vote: an evaluation without a usable answer is a failed
        vote, never a silent "no". `came` is the provider's one reply to all criteria.
        """
        if error is None and evaluation is None:
            error = "no evaluation for this criterion in the reply"
        answer = (
            Answer(None, error=error)
            if error is not None
            else read_answer(evaluation, source_content)
        )
        return VoteResult.from_answer(provider_name, model, answer, *came)

    def _aggregate(self, criterion: str, votes: list[VoteResult]) -> AggregatedVote:
        """Majority vote over one criterion's votes; failed votes do not count."""
        # Filter out failed votes (but keep track of them)
        valid_votes = [v for v in votes if v.error is None]
        failed_votes = [v for v in votes if v.error is not None]

        if len(valid_votes) < 2:
            # Not enough valid votes for a meaningful majority
            logger.error(
                f"Insufficient valid votes for criterion '{criterion[:50]}...': "
                f"{len(valid_votes)} valid, {len(failed_votes)} failed"
            )
            # Return a failed result
            return AggregatedVote(
                criterion=criterion,
                final_decision=False,
                vote_count=0,
                total_voters=len(votes),
                agreement_ratio=0.0,
                individual_votes=votes,
                aggregated_confidence=0.0,
                aggregated_reasoning="Insufficient valid votes from LLM providers",
                undecided=True,
            )

        # Majority voting: each model has one vote, whatever its confidence, and an answer
        # needs more than half of the valid votes. "Unclear" is a vote for neither side:
        # reading it, or a tie, as "not met" would exclude a paper nobody found unfit.
        yes = sum(1 for v in valid_votes if v.decision is True)
        no = sum(1 for v in valid_votes if v.decision is False)
        unclear = len(valid_votes) - yes - no
        majority = len(valid_votes) / 2
        final_decision = yes > majority
        undecided = not final_decision and not no > majority

        # The largest group of equal answers, and its share of the valid votes
        vote_count = max(yes, no, unclear) if undecided else (yes if final_decision else no)
        agreement_ratio = vote_count / len(valid_votes)

        agreeing_votes = (
            valid_votes if undecided else [v for v in valid_votes if v.decision is final_decision]
        )
        aggregated_confidence = 0.0 if undecided else mean([v.confidence for v in agreeing_votes])

        # The reasons of the models that agree (of all of them when nothing is decided)
        aggregated_reasoning = " | ".join(
            f"[{v.provider}] {v.reasoning}" for v in agreeing_votes if v.reasoning
        )
        if undecided:
            parts = [
                f"{count} {word}"
                for count, word in ((yes, "yes"), (no, "no"), (unclear, "unclear"))
                if count
            ]
            aggregated_reasoning = (
                f"The votes decide nothing ({', '.join(parts)}). {aggregated_reasoning}".strip()
            )

        logger.info(
            f"Voting complete for criterion '{criterion[:50]}...': "
            f"{'undecided' if undecided else answer_word(final_decision)} "
            f"({yes} yes, {no} no, {unclear} unclear, {len(failed_votes)} failed)"
        )

        return AggregatedVote(
            criterion=criterion,
            final_decision=final_decision,
            vote_count=vote_count,
            total_voters=len(votes),
            agreement_ratio=agreement_ratio,
            individual_votes=votes,
            aggregated_confidence=aggregated_confidence,
            aggregated_reasoning=aggregated_reasoning,
            undecided=undecided,
        )

    async def _get_single_vote(
        self,
        provider: LLMProvider,
        provider_name: str,
        prompt: str,
        source_content: dict[str, Any] | None = None,
    ) -> VoteResult:
        """Get a single provider's vote.

        A reply without a usable answer is a failed vote: it counts for neither side and is
        excluded from the majority. A provider that does not answer at all raises
        ProviderTrouble: the paper is then not judged without it.
        """
        with keep_replies() as kept:
            try:
                reply = await provider.generate_structured_output(
                    prompt=prompt, response_schema=ANSWER_SCHEMA
                )
                answer = read_answer(reply, source_content)
            except ProviderTrouble:
                raise
            except Exception as e:
                answer = Answer(None, error=str(e) or type(e).__name__)
        if answer.error is not None:
            logger.error(f"Vote failed for {provider_name}: {answer.error}")
        return VoteResult.from_answer(provider_name, _model_of(provider), answer, *last_reply(kept))

    def compute_voting_summary(self, aggregated_votes: list[AggregatedVote]) -> VotingSummary:
        """Compute summary statistics across all voting results.

        Args:
            aggregated_votes: List of AggregatedVote results

        Returns:
            VotingSummary with overall statistics
        """
        models_used = [m or "unknown" for m in self.provider_models]
        if not aggregated_votes:
            return VotingSummary(
                total_providers=len(self.providers),
                providers_used=self.provider_names,
                overall_agreement_ratio=0.0,
                total_criteria_evaluated=0,
                unanimous_decisions=0,
                split_decisions=0,
                models_used=models_used,
            )

        # Unanimous means every provider voted and all agree. Two agreeing votes next
        # to a failed one are not unanimous, but not split either: nobody disagreed.
        decided = [v for v in aggregated_votes if not v.undecided]
        unanimous = sum(1 for v in decided if v.agreement_ratio == 1.0 and v.failed_votes == 0)
        split = sum(1 for v in decided if v.agreement_ratio < 1.0)

        # Average agreement over the criteria with at least two valid votes. A criterion
        # whose votes failed has an agreement of 0.0 that measures nothing.
        compared = [v for v in aggregated_votes if v.total_voters - v.failed_votes >= 2]
        avg_agreement = mean([v.agreement_ratio for v in compared]) if compared else 0.0

        return VotingSummary(
            total_providers=len(self.providers),
            providers_used=self.provider_names,
            overall_agreement_ratio=avg_agreement,
            total_criteria_evaluated=len(aggregated_votes),
            unanimous_decisions=unanimous,
            split_decisions=split,
            undecided_criteria=len(aggregated_votes) - len(decided),
            failed_votes=sum(v.failed_votes for v in aggregated_votes),
            unclear_votes=sum(v.unclear_votes for v in aggregated_votes),
            quotes_not_found=sum(
                1
                for aggregated in aggregated_votes
                for v in aggregated.individual_votes
                if v.quote_found is False
            ),
            models_used=models_used,
        )
