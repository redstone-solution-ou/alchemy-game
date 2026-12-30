"""Tests of the RL interface: the messages, the rewards and the end of a game, also in Hardcore compact."""
import pytest
from alchemy_agent import AlchemyAgent, AlchemyAgentSession
from conftest import item

from alchemy_game import benchmark, game
from alchemy_game.env import AlchemyEnv


def play_env(env: AlchemyEnv, seed: int) -> tuple[list[float], list[dict], list[str]]:
    """Play one game with the agent: a new agent session at each new session of the game."""
    session, message, done = AlchemyAgentSession(), env.reset(seed), False
    rewards, infos, messages = [], [], [message]
    while not done:
        message, reward, done, info = env.step(session.send(message).text)
        if info["new_session"]:
            session = AlchemyAgentSession()
        rewards, infos, messages = rewards + [reward], infos + [info], messages + [message]
    return rewards, infos, messages


@pytest.mark.parametrize("level", game.PAGE_LEVELS)
def test_a_game_gives_the_prompt_then_the_feedback_of_each_cook_and_the_sum_of_the_rewards_is_the_best_quality(level):
    rewards, infos, messages = play_env(AlchemyEnv(level), 1000)
    state = game.training_game(1000, level)
    played = benchmark.play_game(state, AlchemyAgentSession())[0]
    qualities = [stone["quality"] for stone in played["cooks"]]
    assert messages[0] == game.build_prompt(state) and len(rewards) == 30 and messages[-1].endswith(
        f"Game over. Points: {game.points_text(max(qualities))}.")
    assert [info["quality"] for info in infos] == qualities and sum(rewards) == pytest.approx(max(qualities))
    assert all(reward >= 0 for reward in rewards) and [info["cooks_left"] for info in infos] == list(range(29, -1, -1))


def test_hardcore_compact_asks_for_the_memory_after_each_cook_and_starts_each_session_with_the_cut_memory():
    env = AlchemyEnv(game.COMPACT_LEVEL)
    rewards, infos, messages = play_env(env, 1001)
    record = benchmark.run_item(item(game.COMPACT_LEVEL, 1001), AlchemyAgent())
    cooks = [info for info in infos if not info["new_session"]]
    assert [info["quality"] for info in cooks] == record["qualities"] and len(infos) == 59
    assert [info["memory"] for info in infos if info["new_session"]] == [s["memory"] for s in record["sessions"][1:]]
    assert messages[0] == game.session_prompt(game.training_game(1001, game.COMPACT_LEVEL), "")
    assert [message for message in messages[1:] if game.COMPACTION_NOTICE in message] == [
        s["message"] for s in record["sessions"][:-1]]
    assert sum(rewards) == pytest.approx(max(record["qualities"])) and env.wants_memory is False


def test_a_seed_of_the_test_set_and_a_step_after_the_end_raise_value_error():
    env = AlchemyEnv("easy")
    with pytest.raises(ValueError):
        env.reset(0)
    env.reset(150)
    for _ in range(30):
        env.step("")
    with pytest.raises(ValueError, match="at most 30 cooks"):
        env.step("")
