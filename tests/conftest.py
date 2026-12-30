"""Shared helpers of the tests: a model that the tests control, and the play of one game of the test set."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from alchemy_game import benchmark  # noqa: E402
from alchemy_game.benchmark import Reply  # noqa: E402


class ScriptedSession:
    """A session of ScriptedModel: it answers with the reply function of its model."""

    def __init__(self, owner):
        self.owner = owner

    def send(self, text: str) -> Reply:
        self.owner.prompts.append(text)
        reply = self.owner.reply(text)
        if isinstance(reply, Exception):
            raise reply
        return Reply(text=reply, usage={"output_tokens": 1})

    def close(self) -> None:
        self.owner.closed += 1


class ScriptedModel:
    """A model in the process of the tests: reply(prompt) gives the answer, or an exception that the session raises.
    Each call gives a new session. The model keeps each message and the count of the closed sessions."""

    def __init__(self, reply):
        self.reply = reply
        self.prompts, self.closed = [], 0

    def __call__(self) -> ScriptedSession:
        return ScriptedSession(self)


def item(level: str, seed: int) -> dict:
    return {"id": f"{level}/{seed}", "level": level, "seed": seed}


def play(backend, level: str = "medium", seed: int = 1) -> dict:
    return benchmark.run_item(item(level, seed), backend)


def replying(texts: list[str]) -> ScriptedModel:
    """A model that gives the texts in turn, one text for each message."""
    queue = iter(texts)
    return ScriptedModel(lambda prompt: next(queue))
