"""Fake LLM provider for E2E testing without real API keys."""

import hashlib
import re

from src.core.llm_provider import LLMProvider
from src.core.usage import record_usage

# Criterion lines of the batched screening prompt: "I1. ...", "E2. ..."
_CRITERION_ID_LINE = re.compile(r"^([IE]\d+)\. ", re.MULTILINE)


class FakeProvider(LLMProvider):
    """A configurable fake LLM provider for testing.

    decision: its answer to every screening question (True: yes, False: no, None: unclear)
    """

    def __init__(
        self, decision: bool | None = True, confidence: float = 0.9, reasoning: str = "test"
    ):
        self.decision = decision
        self.confidence = confidence
        self.reasoning = reasoning
        self.call_count = 0
        self._responses: list[dict] | None = None
        self._should_raise: Exception | None = None

    def set_responses(self, responses: list[dict]):
        """Queue specific responses for sequential calls."""
        self._responses = list(responses)

    def set_error(self, error: Exception):
        """Make the provider raise an error on next call."""
        self._should_raise = error

    async def generate_completion(
        self, prompt, system_prompt=None, temperature=0.1, max_tokens=4000
    ):
        self.call_count += 1
        if self._should_raise:
            raise self._should_raise
        return "ok"

    async def generate_structured_output(
        self,
        prompt,
        system_prompt=None,
        response_schema=None,
        temperature=0.1,
        max_tokens=4000,
        previous_response_id=None,
    ):
        self.call_count += 1
        if self._should_raise:
            raise self._should_raise
        # Made-up usage, so that runs in test mode record tokens as real ones do
        record_usage("fake", "fake", len(prompt or "") // 4, 40)
        if self._responses:
            return self._responses.pop(0)

        # Detect response type based on schema
        is_classification = isinstance(response_schema, dict) and (
            "classifications" in response_schema
            or (
                "properties" in response_schema
                and "classifications" in response_schema["properties"]
            )
        )

        is_rq_summary = isinstance(response_schema, dict) and (
            "summary" in response_schema and "key_findings" in response_schema
        )

        is_batch_screening = isinstance(response_schema, dict) and "evaluations" in response_schema
        is_screening = isinstance(response_schema, dict) and "answer" in response_schema

        if is_screening:
            return self.screening_answer(prompt or "")

        if is_batch_screening:
            # One evaluation per criterion id listed in the batched screening prompt
            return {
                "evaluations": [
                    {"id": criterion_id, **self.screening_answer(prompt or "", criterion_id)}
                    for criterion_id in _CRITERION_ID_LINE.findall(prompt or "")
                ]
            }

        if is_rq_summary:
            return {
                "summary": "Based on the analysis of included sources, this research question "
                "is addressed by multiple studies with varying approaches.",
                "key_findings": [
                    "Finding 1: Multiple approaches were identified.",
                    "Finding 2: Results show consistent patterns across studies.",
                    "Finding 3: Some areas remain under-explored.",
                ],
                "evidence_quality": "moderate",
                "gaps": ["Limited coverage of emerging techniques."],
            }

        if is_classification:
            return {
                "classifications": [
                    {
                        "facet_name": "venue",
                        "category": "journal",
                        "confidence": self.confidence,
                        "reasoning": self.reasoning,
                    }
                ]
            }
        return {"reasoning": self.reasoning, "confidence": self.confidence}

    def screening_answer(self, prompt: str, criterion_id: str = "") -> dict:
        """The answer to one screening question, in the form of screening_answers.py."""
        return {
            "quote": "",
            "reasoning": self.reasoning,
            "answer": "unclear" if self.decision is None else "yes" if self.decision else "no",
            "confidence": self.confidence,
        }


class VariedFakeProvider(FakeProvider):
    """Made-up answers that differ by paper, question and model, for trying the app out.

    The same question always gets the same answer. Three voices mostly agree; now and then
    one deviates, finds the paper unclear, quotes words that are not there, or fails.
    """

    def __init__(self, voice: str):
        super().__init__()
        self.voice = voice
        self.vote_name = f"fake-{voice}"
        self.model = f"fake-{voice}"

    def _draw(self, *parts: str) -> float:
        """A number from 0 to 1 that depends only on the parts."""
        digest = hashlib.sha256("\x1f".join(parts).encode()).digest()
        return int.from_bytes(digest[:6], "big") / 2**48

    def screening_answer(self, prompt: str, criterion_id: str = "") -> dict:
        paper = _paper_of(prompt)
        question = criterion_id or prompt.split("criterion?", 1)[-1].split("How to answer", 1)[0]
        exclusion = criterion_id.startswith("E") or "this exclusion criterion" in prompt
        if self._draw(self.voice, paper, question, "fails") < 0.015:
            raise RuntimeError("503 The model is overloaded (made up)")

        # What the paper "really" says, and now and then this voice's own reading of it
        own = self._draw(self.voice, paper, question, "own") < 0.1
        truth = self._draw(paper, question, self.voice if own else "")
        yes, no = (0.08, 0.95) if exclusion else (0.5, 0.85)
        answer = "yes" if truth < yes else "no" if truth < no else "unclear"

        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", paper) if len(s.split()) > 4]
        quote = ""
        if sentences and answer != "unclear":
            picked = sentences[int(self._draw(paper, question, "quote") * len(sentences))]
            quote = " ".join(picked.split()[:30])
        if quote and self._draw(self.voice, paper, question, "invents") < 0.04:
            quote = "as shown in our earlier work on the same system"
        return {
            "quote": quote,
            "reasoning": f"Made-up reasoning of {self.vote_name} for the answer {answer}.",
            "answer": answer,
            "confidence": round(0.55 + 0.44 * self._draw(self.voice, paper, question, "sure"), 2),
        }


def _paper_of(prompt: str) -> str:
    """Title and abstract of the paper in a prompt."""
    title = re.search(r"^Title: (.*)$", prompt, re.MULTILINE)
    abstract = re.search(
        r"^Abstract: (.*?)(?=^Text of the paper: |^\s*$|\Z)", prompt, re.MULTILINE | re.DOTALL
    )
    return f"{title.group(1) if title else ''}. {abstract.group(1).strip() if abstract else ''}"
