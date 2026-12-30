"""The RL interface of the alchemy game: reset(seed) gives the first message, and step(reply) gives the next message,
the reward, the end flag and an info dict.

The reward of a cook is the increase of the best quality, from 0 to 1. Thus the sum of the rewards of a game is the
best quality: the points of the game divided by 100. The info dict gives the exact quality of the cook.

The games come from game.training_game: a seed of the test set raises ValueError. In Hardcore compact, each cook has
its own session. After a cook, the message asks for the memory, and the next reply is the memory: its step gives the
reward 0. The message of this step starts a new session, and its info has new_session True. Give this message to the
policy in a new conversation.
"""
from . import game


class AlchemyEnv:
    """The games of one level, one game at a time. `state` holds the hidden recipe: do not give it to the policy."""

    def __init__(self, level: str = game.START_LEVEL):
        self.level, self.state, self.wants_memory = level, None, False

    def reset(self, seed: int) -> str:
        """Start the game of a seed, and give its first message."""
        self.state, self.wants_memory = game.training_game(seed, self.level), False
        return self.first_message("")

    def step(self, reply: str) -> tuple[str, float, bool, dict]:
        """Play one reply: a cook, or in Hardcore compact the memory after a cook.

        return: (the next message, the reward, True after cook 30, the info dict)
        """
        if self.wants_memory:
            self.wants_memory = False
            memory = game.cut_memory(reply)
            return self.first_message(memory), 0.0, False, {"new_session": True, "memory": memory}
        best = self.best_quality()
        self.state, message = game.play_cook(self.state, reply)
        stone, done = self.state["cooks"][-1], game.is_over(self.state)
        self.wants_memory = self.level == game.COMPACT_LEVEL and not done
        info = {"new_session": False, "quality": stone["quality"], "problems": stone["problems"],
                "cooks_left": game.cooks_left(self.state)}
        return message, max(0.0, stone["quality"] - best), done, info

    def first_message(self, memory: str) -> str:
        """The first message of a session: the prompt, and in Hardcore compact the memory after it."""
        if self.level == game.COMPACT_LEVEL:
            return game.session_prompt(self.state, memory)
        return game.build_prompt(self.state)

    def best_quality(self) -> float:
        return max((stone["quality"] for stone in self.state["cooks"]), default=0.0)
