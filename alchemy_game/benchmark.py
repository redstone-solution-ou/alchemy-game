"""The benchmark of the alchemy game: the test set, the play of one game by a model, the record and the summary.

One item is one game of the test set: the game of a seed in a level. One game is one multi-turn session, with one
turn for each cook and one turn for the message of the end of the game. In Hardcore compact, each cook has its own
session: the prompt and the memory, the cook, then the message of the harness and the memory for the next session.

A session has send(text) and close(). send gives a reply with the attributes `text` and `usage`. `new_session()` gives
a new session. `call_errors` is the tuple of the exception classes of a failed call. A failed call before the end of
the game stops the game, and its exception goes to the caller: thus the caller can record an error, and play the game
again later. A failed call after cook 30 keeps the record of the 30 cooks, with the error text. Each other exception
stops the game.
"""
from dataclasses import dataclass, field
from itertools import accumulate

from . import game

NAME = "alchemy"


class CallError(Exception):
    """A failed model call: for example a usage limit, a timeout or a server error."""


@dataclass
class Reply:
    """The text of one model answer and its token use."""

    text: str
    usage: dict = field(default_factory=dict)


def fetch(data_dir=None) -> None:
    """There is nothing to download: the seeds give the games."""
    print(f"[{NAME}] nothing to download: the seeds give the games")


def load_items(data_dir=None) -> list[dict]:
    """The 150 games of the test set: 90 games in the levels easy, medium, hard, easy and so on, then 60 games in the
    levels hardcore, hardcore compact, hardcore and so on. The seeds give the games, thus no file is necessary."""
    return [{"id": f"{level}/{seed}", "level": level, "seed": seed} for level, seed in game.TEST_GAMES]


def play_game(state: dict, session, call_errors: tuple = (CallError,)) -> tuple[dict, list, object]:
    """Send the prompt, then the feedback of each cook. The feedback of the last cook also says that the game ends,
    and gives the points. The reply to it is not a cook.

    return: (the game, the reply of each cook, the reply to the message of the end of the game or the exception of
    this failed call)
    """
    replies, message = [], game.build_prompt(state)
    while not game.is_over(state):
        reply = session.send(message)
        replies.append(reply)
        state, message = game.play_cook(state, reply.text)
    return state, replies, game_over_reply(session, message, call_errors)


def game_over_reply(session, message: str, call_errors: tuple = (CallError,)):
    """The reply to the message of the end of the game. A failed call gives its exception, thus the record keeps the
    30 cooks. Each other exception stops the game."""
    try:
        return session.send(message)
    except call_errors as error:
        return error


def play_session(state: dict, memory: str, new_session, call_errors: tuple = (CallError,)) -> tuple[dict, dict, object]:
    """One session of Hardcore compact: the prompt and the memory, the cook, then the message of the harness. Before
    cook 30, the reply to this message is the memory for the next session.

    return: (the game, the record of the session, the reply to the message of the end of the game or None)
    """
    session = new_session()
    try:
        prompt = game.session_prompt(state, memory)
        reply = session.send(prompt)
        state, message = game.play_cook(state, reply.text)
        record = {"prompt": prompt, "memory": memory, "reply": reply.text, "usage": reply.usage, "message": message}
        if game.is_over(state):
            return state, record, game_over_reply(session, message, call_errors)
        memory_reply = session.send(message)
        return state, {**record, "memory_reply": memory_reply.text, "memory_usage": memory_reply.usage}, None
    finally:
        session.close()


def play_compact_game(state: dict, new_session, call_errors: tuple = (CallError,)) -> tuple[dict, list[dict], object]:
    """The 30 sessions of a game of Hardcore compact. The memory of a session is the memory reply of the session
    before, cut at 1000 characters.

    return: (the game, the record of each session, the reply to the message of the end of the game or the exception
    of this failed call)
    """
    sessions, memory, game_over = [], "", None
    while not game.is_over(state):
        state, session, game_over = play_session(state, memory, new_session, call_errors)
        sessions.append(session)
        memory = game.cut_memory(session.get("memory_reply", ""))
    return state, sessions, game_over


def run_item(item: dict, new_session, call_errors: tuple = (CallError,)) -> dict:
    """Play one game in one multi-turn session, or in Hardcore compact in one session for each cook."""
    state = game.game_of_seed(item["seed"], item["level"])
    if item["level"] == game.COMPACT_LEVEL:
        state, sessions, game_over = play_compact_game(state, new_session, call_errors)
        replies = [Reply(text=session["reply"], usage=session["usage"]) for session in sessions]
        return record_of(item, state, replies, game_over, sessions)
    session = new_session()
    try:
        state, replies, game_over = play_game(state, session, call_errors)
    finally:
        session.close()
    return record_of(item, state, replies, game_over)


def record_of(item: dict, state: dict, replies: list, game_over, sessions: list[dict] | None = None) -> dict:
    """The game, the values, the problems and the exact quality of each cook, the points, the reply of each cook,
    in Hardcore compact the record of each session, and apart from them the reply to the message of the end of the
    game, or the error of this call."""
    cooks = state["cooks"]
    qualities = [stone["quality"] for stone in cooks]
    return {"level": item["level"], "seed": item["seed"], "recipe": state["recipe"], "noise": state["noise"],
            "choices": [stone["choice"] for stone in cooks], "problems": [stone["problems"] for stone in cooks],
            "qualities": qualities, "points": 100 * max(qualities),
            "replies": [reply.text for reply in replies], "usage": [reply.usage for reply in replies],
            **({"sessions": sessions} if sessions is not None else {}), **game_over_fields(game_over)}


def game_over_fields(game_over) -> dict:
    """The text and the token use of the reply to the message of the end of the game, or the text of its error."""
    if isinstance(game_over, BaseException):
        return {"game_over_error": str(game_over)}
    return {"game_over_reply": game_over.text, "game_over_usage": game_over.usage}


def summarize(results: list[dict]) -> dict:
    """The mean points and `best_quality_by_cook`, for all the games and for each level.

    `best_quality_by_cook`: for k from 1 to 30, the mean of the best quality after k cooks.
    """
    levels = {level: [r for r in results if r["level"] == level] for level in game.LEVELS}
    return {**mean_scores(results), "levels": {level: mean_scores(rs) for level, rs in levels.items() if rs}}


def mean_scores(results: list[dict]) -> dict:
    """The count of the games, the mean points and `best_quality_by_cook` of these games."""
    curves = [list(accumulate(result["qualities"], max)) for result in results]
    return {"n": len(results), "points": sum(result["points"] for result in results) / len(results),
            "best_quality_by_cook": [sum(column) / len(curves) for column in zip(*curves)]}
