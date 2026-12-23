"""Fake LLM provider for E2E testing without real API keys."""

import hashlib
import json
import re

from src.core.llm_provider import LLMProvider
from src.core.replies import note_reply
from src.core.usage import record_usage

# The version the made-up models say answered, as real providers name theirs
FAKE_VERSION = "fake-1"

# Criterion lines of the batched screening prompt: "I1. ...", "E2. ..."
_CRITERION_ID_LINE = re.compile(r"^([IE]\d+)\. ", re.MULTILINE)
# The questions of a classification prompt: "F1. Facet", "F1.2 Category", "Q3. Condition"
_FACET_LINE = re.compile(r"^(F\d+)\. .*?(?=^(?:F\d+|Q\d+)\. |^How to answer|\Z)", re.M | re.S)
_CATEGORY_LINE = re.compile(r"^(F\d+\.\d+) ", re.MULTILINE)
_CONDITION_LINE = re.compile(r"^(Q\d+)\. (.*)$", re.MULTILINE)


# A paper whose title says so meets a provider without credit, the first time a question is
# asked about it: so the browser tests see a run stop, and go on once the trouble is over
_NO_CREDIT_TITLE = re.compile(r"^Title: .*\(no credit\)", re.MULTILINE)
_refused: set[str] = set()


def _refuse_once(prompt: str) -> None:
    from src.services.provider_trouble import ProviderTrouble

    if _NO_CREDIT_TITLE.search(prompt) and prompt not in _refused:
        _refused.add(prompt)
        raise ProviderTrouble(
            "The fake provider answers no more: the account has no credit left (made up).",
            lasting=True,
        )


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
        _refuse_once(prompt or "")
        # Made-up usage, so that runs in test mode record tokens as real ones do
        record_usage("fake", "fake", len(prompt or "") // 4, 40, served=FAKE_VERSION)
        answer = self._answer(prompt, response_schema)
        # And a reply as a model writes it, so that test mode keeps replies as real runs do
        note_reply("fake", "fake", json.dumps(answer, ensure_ascii=False), FAKE_VERSION)
        return answer

    def _answer(self, prompt, response_schema):
        if self._responses:
            return self._responses.pop(0)

        # Detect response type based on schema
        is_classification = isinstance(response_schema, dict) and "answers" in response_schema

        is_rq_answer = isinstance(response_schema, dict) and "findings" in response_schema

        is_batch_screening = isinstance(response_schema, dict) and "evaluations" in response_schema
        is_screening = (
            isinstance(response_schema, dict) and "answer" in response_schema and not is_rq_answer
        )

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

        if is_rq_answer:
            return self.rq_answer(prompt or "")

        if is_classification:
            return {"answers": self.classification_answers(prompt or "")}
        if isinstance(response_schema, dict) and "authors" in response_schema:
            return self.page_authors(prompt or "")
        if isinstance(response_schema, dict) and "places" in response_schema:
            return {"places": self.code_places(prompt or "")}
        if isinstance(response_schema, dict) and "categories" in response_schema:
            return {"categories": self.new_categories(prompt or "")}
        return {"reasoning": self.reasoning, "confidence": self.confidence}

    def page_authors(self, prompt: str) -> dict:
        """Who a page says it is by: the names in its line "By ...", and one that is not there."""
        line = re.search(r"^(?:Written )?[Bb]y (.+?)$", prompt, re.MULTILINE)
        if not line:
            return {"authors": [], "stated": False}
        names = [
            name.strip(" .") for name in re.split(r",| and ", line.group(1)) if name.strip(" .")
        ]
        return {"authors": names, "stated": True}

    def rq_answer(self, prompt: str) -> dict:
        """A draft from the first row of the first table, and a number that is in none."""
        row = re.search(r"^- (.+?): (\d+) papers \((.+?%)\)", prompt, re.MULTILINE)
        paper = re.search(r"^ {4}(P\d+): ", prompt, re.MULTILINE)
        said = (
            f"{row.group(1)} comes up in {row.group(2)} papers ({row.group(3)})"
            if row
            else "No paper has been classified for this question"
        )
        return {
            "answer": f"{said}{f' [{paper.group(1)}]' if paper else ''}. (Made-up answer)",
            "findings": [f"{said}.", "This made-up finding names 987 papers."],
            "limits": ["The answers are made up in the test mode."],
        }

    def classification_answers(self, prompt: str) -> list[dict]:
        """The first category of each facet, two concepts of the title, and a research type
        of validation, in the form of classification_answers.py."""
        paper = _paper_of(prompt)
        quote = " ".join(paper.split()[:12])
        concepts = [w for w in re.findall(r"[A-Za-z-]{5,}", paper)][:2] or ["concept"]
        answers = []
        for block in _FACET_LINE.finditer(prompt):
            categories = _CATEGORY_LINE.findall(block.group(0))
            answers.append(
                self._classification_answer(
                    block.group(1),
                    "assigned",
                    quote,
                    categories=categories[:1],
                    keywords=[]
                    if categories
                    else [{"keyword": word, "quote": quote} for word in dict.fromkeys(concepts)],
                )
            )
        for number, _ in _CONDITION_LINE.findall(prompt):
            # Of the six conditions: presents a solution (2), and evaluates it (3)
            yes = (int(number[1:]) - 1) % 6 in (1, 2)
            answers.append(self._classification_answer(number, "yes" if yes else "no", quote))
        return answers

    def new_categories(self, prompt: str) -> list[dict]:
        """Two categories for the concepts of a coding prompt, unless there are some."""
        if "These categories exist" in prompt:
            return []
        return [
            {"name": "Short words", "definition": "Concepts of at most nine letters (made up)."},
            {"name": "Long words", "definition": "Longer concepts (made up)."},
        ]

    def code_places(self, prompt: str) -> list[dict]:
        """Concepts by their length: short ones first category, long ones second."""
        categories = re.findall(r"^(K\d+)\. ", prompt, re.MULTILINE)
        places = []
        for number, label in re.findall(r"^(C\d+)\. ([^(\n]*)", prompt, re.MULTILINE):
            long = len(label.strip()) > 9
            # One in ten fits nothing
            nothing = int(hashlib.sha256(label.strip().encode()).hexdigest(), 16) % 10 == 0
            category = "none" if nothing else categories[min(int(long), len(categories) - 1)]
            places.append({"id": number, "category": category, "reason": self.reasoning})
        return places

    def _classification_answer(
        self, question: str, answer: str, quote: str = "", confidence: float | None = None, **more
    ) -> dict:
        return {
            "id": question,
            "quote": quote,
            "answer": answer,
            "categories": [],
            "keywords": [],
            "suggestion": "",
            "explanation": self.reasoning,
            "confidence": self.confidence if confidence is None else confidence,
            **more,
        }

    def screening_answer(self, prompt: str, criterion_id: str = "") -> dict:
        """The answer to one screening question, in the form of screening_answers.py."""
        return {
            "quote": "",
            "answer": "unclear" if self.decision is None else "yes" if self.decision else "no",
            "explanation": self.reasoning,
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
            "answer": answer,
            "explanation": f"Made-up reasoning of {self.vote_name} for the answer {answer}.",
            "confidence": round(0.55 + 0.44 * self._draw(self.voice, paper, question, "sure"), 2),
        }

    def classification_answers(self, prompt: str) -> list[dict]:
        paper = _paper_of(prompt)
        deeper = "Text of the paper: " in prompt
        if self._draw(self.voice, paper, "classification fails", str(deeper)) < 0.01:
            raise RuntimeError("503 The model is overloaded (made up)")
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", paper) if len(s.split()) > 4]
        answers = []

        def quote_for(question: str) -> str:
            if not sentences:
                return ""
            if self._draw(self.voice, paper, question, "invents") < 0.03:
                return "as shown in our earlier work on the same system"
            picked = sentences[int(self._draw(paper, question, "quote") * len(sentences))]
            return " ".join(picked.split()[:30])

        for block in _FACET_LINE.finditer(prompt):
            number, name = block.group(1), block.group(0).split("\n", 1)[0].split(". ", 1)[1]
            categories = _CATEGORY_LINE.findall(block.group(0))
            own = self._draw(self.voice, paper, name, "own") < 0.12
            truth = self._draw(paper, name, self.voice if own else "")
            quote = quote_for(name)
            sure = round(0.45 + 0.54 * self._draw(self.voice, paper, name, "sure"), 2)
            self.reasoning = f"Made-up reasoning of {self.vote_name} on {name}."
            if truth < (0.04 if deeper else 0.12):
                answers.append(self._classification_answer(number, "unclear", "", sure))
            elif truth > 0.96:
                answers.append(self._classification_answer(number, "not applicable", "", sure))
            elif not categories:
                words = sorted(
                    set(re.findall(r"\b[A-Za-z][a-z]{3,}(?: [a-z]{4,})?\b", paper)),
                    key=lambda w: self._draw(w.lower(), name),
                )[: 2 + int(truth * 3)]
                keywords = [{"keyword": w.lower(), "quote": w} for w in words]
                answers.append(
                    self._classification_answer(number, "assigned", quote, sure, keywords=keywords)
                    if keywords
                    else self._classification_answer(number, "unclear", "", sure)
                )
            elif truth > 0.92:
                suggestion = {"suggestion": "a made-up category"}
                answers.append(
                    self._classification_answer(number, "none fits", quote, sure, **suggestion)
                )
            else:
                picked = [categories[int(self._draw(paper, name, "pick") * len(categories))]]
                if "every one that applies" in block.group(0) and truth > 0.6:
                    second = int(self._draw(paper, name, "second") * len(categories))
                    picked = sorted({*picked, categories[second]})
                answers.append(
                    self._classification_answer(number, "assigned", quote, sure, categories=picked)
                )
        for number, question in _CONDITION_LINE.findall(prompt):
            truth = self._draw(paper, question, "")
            likely = (0.15, 0.7, 0.6, 0.08, 0.03, 0.06)[(int(number[1:]) - 1) % 6]
            answer = "yes" if truth < likely else "unclear" if truth > 0.93 else "no"
            if deeper and answer == "unclear":
                answer = "no"
            self.reasoning = f"Made-up reasoning of {self.vote_name} for the answer {answer}."
            answers.append(
                self._classification_answer(
                    number, answer, quote_for(question) if answer == "yes" else ""
                )
            )
        return answers


def _paper_of(prompt: str) -> str:
    """Title and abstract of the paper in a prompt."""
    title = re.search(r"^Title: (.*)$", prompt, re.MULTILINE)
    abstract = re.search(
        r"^Abstract: (.*?)(?=^Text of the paper: |^\s*$|\Z)", prompt, re.MULTILINE | re.DOTALL
    )
    return f"{title.group(1) if title else ''}. {abstract.group(1).strip() if abstract else ''}"
