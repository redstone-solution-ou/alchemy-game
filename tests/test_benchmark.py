"""Tests of the benchmark of the alchemy game: its test set, the play of a game by a model, Hardcore compact, the
record and the summary."""
import hashlib
import json
import re
from functools import reduce

import pytest
from conftest import ScriptedModel, item, play, replying

from alchemy_game import benchmark, game
from alchemy_game.benchmark import CallError, Reply

FROZEN_TEST_GAMES_SHA256 = "b42f33791969ae777ff62150ec3b592cc3842922e5dafa35161aebd82852c75e"
FROZEN_NEW_TEST_GAMES_SHA256 = "ecbcc5fab04efd4cad5210d6f437f2d8c7c297d7d32be20c7594a460d3e5c6a3"
FIRST_TEST_GAMES = 90
COMPACTION_NOTICE = ("This conversation will now be compacted. Your next reply is your memory for the next session, "
                     "at most 1000 characters.")


class StopRun(Exception):
    """An exception that is not a failed call: for example a check of the caller that stops the run."""


def test_the_test_set_has_30_games_in_each_level_in_turn_each_with_its_own_seed_and_the_new_levels_after_the_90():
    items = benchmark.load_items()
    assert benchmark.NAME == "alchemy" and len(items) == 150 and items == benchmark.load_items(None)
    assert items[:4] == [item("easy", 0), item("medium", 1), item("hard", 2), item("easy", 3)]
    assert items[88:92] == [item("medium", 88), item("hard", 89), item("hardcore", 90), item("hardcore_compact", 91)]
    assert items[-1] == item("hardcore_compact", 149)
    assert [sum(i["level"] == level for i in items) for level in game.LEVELS] == [30] * 5
    assert len({i["seed"] for i in items}) == 150 and list(game.TEST_SEEDS) == list(range(150))


def test_the_games_of_the_test_set_do_not_change():
    games = [game.game_of_seed(i["seed"], i["level"]) for i in benchmark.load_items()]
    assert hashlib.sha256(json.dumps(games[:FIRST_TEST_GAMES]).encode()).hexdigest() == FROZEN_TEST_GAMES_SHA256
    assert hashlib.sha256(json.dumps(games[FIRST_TEST_GAMES:]).encode()).hexdigest() == FROZEN_NEW_TEST_GAMES_SHA256


def test_a_game_has_30_cooks_and_the_message_after_cook_30_gives_its_quality_and_the_end_of_the_game():
    state = game.game_of_seed(1, "medium")
    start = game.start_choice(state["recipe"])
    start_reply = game.reply_text(state["recipe"], start)
    backend = ScriptedModel(lambda prompt: start_reply)
    result = play(backend, "medium", 1)
    prompts = backend.prompts
    quality = game.stone_quality(state["recipe"], start)
    shown = game.percent_text(quality)
    feedback = [f"Stone {n}: {shown}. Cooks left: {30 - n}." for n in range(1, 30)]
    game_over = f"Stone 30: {shown}. Cooks left: 0. Game over. Points: {game.points_text(quality)}."
    assert prompts == [game.build_prompt(state), *feedback, game_over]
    assert len(result["qualities"]) == 30 and len(result["replies"]) == 30 and backend.closed == 1
    assert result["game_over_reply"] == start_reply


def test_the_record_keeps_the_exact_qualities_the_points_the_game_and_each_reply():
    state = game.game_of_seed(2, "hard")
    best = game.best_choice(state["recipe"])
    best_reply = game.reply_text(state["recipe"], best)
    result = json.loads(json.dumps(play(replying(["hello"] + [best_reply] * 29 + ["Thank you."]), "hard", 2)))
    assert list(result) == ["level", "seed", "recipe", "noise", "choices", "problems", "qualities", "points",
                            "replies", "usage", "game_over_reply", "game_over_usage"]
    assert (result["level"], result["seed"]) == ("hard", 2)
    assert result["recipe"] == state["recipe"] and result["noise"] == state["noise"]
    assert result["qualities"] == [0] + [min(1, factor) for factor in state["noise"][1:]]
    assert result["points"] == 100 * max(result["qualities"])
    assert result["choices"] == [None] + [best] * 29
    assert result["problems"][0] == [f'No line "{line.split(":")[0]}: <value>".' for line in best_reply.splitlines()]
    assert result["problems"][1:] == [[]] * 29
    assert result["replies"] == ["hello"] + [best_reply] * 29 and len(result["usage"]) == 30
    assert result["game_over_reply"] == "Thank you." and result["game_over_usage"] == {"output_tokens": 1}


def test_the_record_keeps_the_text_and_the_token_use_of_the_reply_to_the_end_apart_from_the_cooks():
    state = game.game_of_seed(1, "medium")
    played = reduce(game.cook, [game.start_choice(state["recipe"])] * 30, state)
    replies = [Reply(text=f"cook {n}", usage={"output_tokens": n}) for n in range(1, 31)]
    end = Reply(text="Thank you.", usage={"output_tokens": 31})
    record = benchmark.record_of(item("medium", 1), played, replies, end)
    assert record["replies"] == [r.text for r in replies] and record["usage"] == [r.usage for r in replies]
    assert (record["game_over_reply"], record["game_over_usage"]) == ("Thank you.", {"output_tokens": 31})


def test_the_points_come_from_the_best_stone_not_from_the_last_stone():
    recipe = game.game_of_seed(1, "medium")["recipe"]
    start, best = game.start_choice(recipe), game.best_choice(recipe)
    replies = [game.reply_text(recipe, choice) for choice in [start] * 3 + [best] + [start] * 26]
    result = play(replying(replies + ["Thank you."]), "medium", 1)
    low = game.stone_quality(recipe, start)
    assert low < 1 and result["qualities"] == [low] * 3 + [1.0] + [low] * 26
    assert result["points"] == 100.0


def test_a_failed_call_raises_call_error_and_closes_the_session():
    backend = ScriptedModel(lambda prompt: CallError("usage limit") if prompt.startswith("Stone 2:") else "hello")
    with pytest.raises(CallError, match="usage limit"):
        play(backend, "medium", 1)
    assert backend.closed == 1 and len(backend.prompts) == 3


def test_another_exception_after_cook_30_stops_the_game():
    def reply(prompt: str) -> str:
        if "Game over." in prompt:
            raise StopRun("the session is not clean")
        return "hello"
    backend = ScriptedModel(reply)
    with pytest.raises(StopRun, match="not clean"):
        play(backend, "medium", 1)
    assert backend.closed == 1 and len(backend.prompts) == 31


def test_a_failed_call_after_cook_30_keeps_the_score_of_the_30_cooks_and_the_error_text():
    recipe = game.game_of_seed(0, "easy")["recipe"]
    start = game.start_choice(recipe)
    reply = game.reply_text(recipe, start)
    backend = ScriptedModel(lambda prompt: CallError("usage limit") if "Game over." in prompt else reply)
    result, quality = play(backend, "easy", 0), game.stone_quality(recipe, start)
    assert 0 < quality < 1 and result["qualities"] == [quality] * 30 and result["points"] == 100 * quality
    assert result["replies"] == [reply] * 30 and len(result["usage"]) == 30 and backend.closed == 1
    assert "game_over_reply" not in result and "game_over_usage" not in result
    assert result["game_over_error"] == "usage limit"


def compact_backend(state: dict, memory, end="Thank you.", cooks: list[str] | None = None) -> ScriptedModel:
    """A backend for a compact game: the cooks in turn (by default the start values for each cook), memory(cook) after
    the feedback of each cook, and end after the message of the end of the game. memory and end can also give an
    exception."""
    start = game.reply_text(state["recipe"], game.start_choice(state["recipe"]))
    replies = iter(cooks or [start] * game.MAX_COOKS)

    def reply(prompt: str):
        if prompt.startswith(game.TITLE):
            return next(replies)
        if COMPACTION_NOTICE in prompt:
            return memory(int(re.match(r"Stone (?P<cook>\d+):", prompt)["cook"]))
        return end
    return ScriptedModel(reply)


def compact_feedback(qualities: list[float]) -> list[str]:
    """The message after each cook of a compact game: the feedback, then before cook 30 the compaction notice."""
    feedback = [f"Stone {n}: {game.percent_text(quality)}. Cooks left: {30 - n}."
                for n, quality in enumerate(qualities, 1)]
    return ([f"{text} {COMPACTION_NOTICE}" for text in feedback[:-1]]
            + [f"{feedback[-1]} Game over. Points: {game.points_text(max(qualities))}."])


def test_hardcore_compact_plays_each_cook_in_a_new_session_that_starts_with_the_prompt_then_the_last_memory():
    state = game.game_of_seed(91, "hardcore_compact")
    backend = compact_backend(state, lambda cook: f"memory {cook}")
    record = play(backend, "hardcore_compact", 91)
    messages = compact_feedback(record["qualities"])
    expected = []
    for n in range(1, 31):
        expected += [game.session_prompt(state, f"memory {n - 1}" if n > 1 else ""), messages[n - 1]]
    assert backend.prompts == expected
    assert backend.closed == 30
    assert len({prompt.removesuffix(f"memory {n}") for n, prompt in enumerate(expected[::2])}) == 1
    assert messages[0].startswith("Stone 1: ") and messages[0].endswith(COMPACTION_NOTICE)
    points = game.points_text(max(record["qualities"]))
    assert COMPACTION_NOTICE not in messages[-1] and messages[-1].endswith(f"Points: {points}.")


def test_the_record_of_a_compact_game_keeps_each_session_with_its_prompt_memory_cook_reply_message_and_memory_reply():
    state = game.game_of_seed(91, "hardcore_compact")
    start = game.reply_text(state["recipe"], game.start_choice(state["recipe"]))
    record = json.loads(json.dumps(play(compact_backend(state, lambda cook: f"memory {cook}"), "hardcore_compact", 91)))
    assert list(record) == ["level", "seed", "recipe", "noise", "choices", "problems", "qualities", "points", "replies",
                            "usage", "sessions", "game_over_reply", "game_over_usage"]
    assert record["recipe"] == state["recipe"] and record["noise"] == state["noise"]
    assert record["level"] == "hardcore_compact"
    assert record["replies"] == [start] * 30 and record["choices"] == [game.start_choice(state["recipe"])] * 30
    messages = compact_feedback(record["qualities"])
    for n, session in enumerate(record["sessions"], 1):
        memory = f"memory {n - 1}" if n > 1 else ""
        expected = {"prompt": game.session_prompt(state, memory), "memory": memory, "reply": start,
                    "usage": {"output_tokens": 1}, "message": messages[n - 1]}
        if n < 30:
            expected |= {"memory_reply": f"memory {n}", "memory_usage": {"output_tokens": 1}}
        assert session == expected and list(session) == list(expected), n
    assert len(record["sessions"]) == 30 and record["game_over_reply"] == "Thank you."


def test_a_rejected_cook_of_a_compact_game_also_gets_the_compaction_notice_and_its_memory_goes_to_the_next_session():
    state = game.game_of_seed(91, "hardcore_compact")
    start = game.reply_text(state["recipe"], game.start_choice(state["recipe"]))
    cooks = ["I start with the middle of each range.", start, start.replace("Temperature: 500", "Temperature: 505")]
    backend = compact_backend(state, lambda cook: f"memory {cook}", cooks=cooks + [start] * 27)
    record = play(backend, "hardcore_compact", 91)
    missing = " ".join(f'No line "{line.split(":")[0]}: <value>".' for line in start.splitlines())
    messages = compact_feedback(record["qualities"])
    messages[0] = f"Stone 1: 0.0 %. The reply is rejected. {missing} Cooks left: 29. {COMPACTION_NOTICE}"
    messages[2] = ("Stone 3: 0.0 %. The reply is rejected. Temperature must be a multiple of 10 °C, not 505. "
                   f"Cooks left: 27. {COMPACTION_NOTICE}")
    expected = []
    for n in range(1, 31):
        expected += [game.session_prompt(state, f"memory {n - 1}" if n > 1 else ""), messages[n - 1]]
    assert backend.prompts == expected and backend.closed == 30
    for n, memory in ((1, ""), (3, "memory 2")):
        assert record["sessions"][n - 1] == {"prompt": game.session_prompt(state, memory), "memory": memory,
                                             "reply": cooks[n - 1], "usage": {"output_tokens": 1},
                                             "message": messages[n - 1], "memory_reply": f"memory {n}",
                                             "memory_usage": {"output_tokens": 1}}
    assert record["replies"][:3] == cooks and record["choices"][0] is record["choices"][2] is None


def test_a_memory_reply_longer_than_1000_characters_goes_to_the_next_session_cut_at_1000_characters():
    state = game.game_of_seed(91, "hardcore_compact")
    record = play(compact_backend(state, lambda cook: f"{cook:04d}" + "x" * 1500), "hardcore_compact", 91)
    assert record["sessions"][0]["memory_reply"] == "0001" + "x" * 1500
    assert record["sessions"][1]["memory"] == "0001" + "x" * 996
    assert record["sessions"][1]["prompt"].endswith("\n\nYour memory:\n0001" + "x" * 996)


def test_a_failed_call_of_a_memory_reply_raises_call_error_and_closes_each_session():
    state = game.game_of_seed(91, "hardcore_compact")
    backend = compact_backend(state, lambda cook: CallError("usage limit") if cook == 3 else "memory")
    with pytest.raises(CallError, match="usage limit"):
        play(backend, "hardcore_compact", 91)
    assert backend.closed == 3 and len(backend.prompts) == 6


def test_a_failed_call_after_cook_30_of_a_compact_game_keeps_the_30_sessions_and_the_error_text():
    state = game.game_of_seed(91, "hardcore_compact")
    backend = compact_backend(state, lambda cook: "memory", end=CallError("usage limit"))
    record = play(backend, "hardcore_compact", 91)
    assert record["game_over_error"] == "usage limit" and "game_over_reply" not in record
    assert len(record["sessions"]) == 30 and len(record["qualities"]) == 30 and backend.closed == 30


def test_another_exception_in_a_session_of_a_compact_game_stops_the_game():
    state = game.game_of_seed(91, "hardcore_compact")

    def memory(cook: int) -> str:
        if cook == 2:
            raise StopRun("the session is not clean")
        return "memory"
    backend = compact_backend(state, memory)
    with pytest.raises(StopRun, match="not clean"):
        play(backend, "hardcore_compact", 91)
    assert backend.closed == 2


def test_the_summary_gives_the_mean_points_and_the_mean_best_quality_after_each_cook_for_each_level_and_all():
    results = [{"level": "easy", "qualities": [0.2, 0.1, 0.5] + [0.0] * 27, "points": 50.0},
               {"level": "easy", "qualities": [0.4] + [0.3] * 29, "points": 40.0},
               {"level": "hard", "qualities": [0.0] * 29 + [1.0], "points": 100.0}]
    summary = benchmark.summarize(results)
    assert list(summary) == ["n", "points", "best_quality_by_cook", "levels"] and list(summary["levels"]) == [
        "easy", "hard"]
    assert summary["n"] == 3 and summary["points"] == pytest.approx(190 / 3)
    assert summary["best_quality_by_cook"] == pytest.approx([0.2, 0.2] + [0.3] * 27 + [1.9 / 3])
    easy, hard = summary["levels"]["easy"], summary["levels"]["hard"]
    assert easy["n"] == 2 and easy["points"] == 45 and easy["best_quality_by_cook"] == pytest.approx(
        [0.3, 0.3] + [0.45] * 28)
    assert hard == {"n": 1, "points": 100.0, "best_quality_by_cook": [0.0] * 29 + [1.0]}
