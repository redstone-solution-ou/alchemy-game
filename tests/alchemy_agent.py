"""An agent that the code controls, for the tests of the alchemy game. It plays through the session interface.

It reads only the prompt and the quality that the harness sends back after each cook. It gets the level from the goal
line. Its first cook gives the middle of each range. While the best stone shows 0.0 %, each next cook gives a random
value to each value. The first message is the seed of the random generator, thus 2 runs of a game give the same cooks.

From the first stone above 0.0 %, it does a dichotomy on the range of each value (Dichotomy). Each probe changes one
value of the best stone. The weight and the temperature get the first probes, then the 6 controls get probes in turn.
The mix gives its probes to its liquids in turn.

After a probe with the quality of the best stone (a tie), the interval keeps the values between the best value and the
probe. In an easy game, a control that can get a mark first gets a probe on the other side of the best value. A worse
quality there shows an active control, and the interval then keeps the values between the 2 values of the tie.

In an easy game, a control gets no more probes after probes of 2 different values show the same quality as the best
stone. These probes count only when the best stone shows 1 % or more. For the mix, the 2 values are the parts of the
same liquid, and each other liquid must have parts in the best stone. When the best stone shows 5 % or more, the liquid
of the first value also gets the next probe of the mix. A control with a probe of a different quality is active, thus
it continues to get probes.

In Hardcore compact, each cook has its own session. After the quality of a cook, the agent writes the state of its
search into its memory, as one JSON line, with the count of its cooks. In the next session, it reads this state back
from the end of the first message, and gives the next cook. The first message of a session is the seed of the random
generator, thus the count of the cooks gives a new seed to each session.
"""
import json
import random
import re
from collections.abc import Iterator
from dataclasses import dataclass

from alchemy_game.benchmark import Reply

CONTROL_LINE = re.compile(r"- (?P<name>[^:]+): (?P<low>\d+) to (?P<high>\d+) (?P<unit>\S+)(?: of each liquid)?, "
                          r"step (?P<step>\d+)")
EXAMPLE_LINE = re.compile(r"(?P<name>[^:]+): \d+")
QUALITY = re.compile(r"Stone \d+: (?P<percent>\d+\.\d) %")
GOAL_LINE = re.compile(r"^(?P<level>[\w ]+?) game\. ", re.MULTILINE)
MEMORY_HEADING = "\n\nYour memory:\n"
COMPACTION_NOTICE = "Your next reply is your memory"
MIX = "Mix"
PROBE_ORDER = ["Weight", "Temperature", MIX, "Heat-up time", "Cooking time", "Cool-down time"]
EASY = "easy"
EASY_INACTIVE_CONTROLS = 3
SAME_QUALITY_VALUES = 2
MARK_MINIMUM_QUALITY = 1.0
SECOND_PROBE_MINIMUM_QUALITY = 5.0


@dataclass(frozen=True)
class Field:
    """One line of a reply: the name, the range and the step of its value."""

    name: str
    low: int
    high: int
    step: int
    liquid: bool

    @property
    def control(self) -> str:
        return MIX if self.liquid else self.name

    def middle(self) -> int:
        return self.low + (self.high - self.low) // 2 // self.step * self.step

    def steps(self) -> int:
        return (self.high - self.low) // self.step

    def index(self, value: int) -> int:
        return (value - self.low) // self.step

    def value(self, index: int) -> int:
        return self.low + index * self.step


def read_fields(prompt: str) -> list[Field]:
    """The fields of the example reply, in its order, with the ranges of the control lines of the prompt."""
    ranges = {m["name"]: m for line in prompt.splitlines() if (m := CONTROL_LINE.match(line))}
    example = prompt.split("For example:\n", 1)[1].splitlines()
    names = [m["name"] for line in example if (m := EXAMPLE_LINE.fullmatch(line))]
    return [field_of(name, ranges.get(name, ranges[MIX]), name not in ranges) for name in names]


def field_of(name: str, line: re.Match, liquid: bool) -> Field:
    return Field(name, int(line["low"]), int(line["high"]), int(line["step"]), liquid)


def read_level(prompt: str) -> str:
    """The level of the goal line of the prompt, for example easy or hardcore compact."""
    return GOAL_LINE.search(prompt)["level"].lower()


def read_quality(text: str) -> float:
    """The quality of the last cook in %, from the feedback "Stone <cook>: <quality> %"."""
    return float(QUALITY.match(text)["percent"])


def has_liquid(fields: list[Field], values: list[int]) -> bool:
    return any(value > 0 for field, value in zip(fields, values) if field.liquid)


def random_cook(fields: list[Field], rng: random.Random) -> list[int]:
    """A random value on the steps of each field, with 1 part or more of a liquid in the pot."""
    while True:
        values = [field.value(rng.randint(0, field.steps())) for field in fields]
        if has_liquid(fields, values):
            return values


def changes_the_stone(fields: list[Field], stone: list[int], index: int) -> bool:
    """A probe of a liquid changes the stone only when a different liquid has parts. Else the mix keeps its
    proportions, or the pot becomes empty."""
    others = [value for i, (field, value) in enumerate(zip(fields, stone)) if field.liquid and i != index]
    return not fields[index].liquid or any(value > 0 for value in others)


def has_the_other_liquids(fields: list[Field], stone: list[int], index: int) -> bool:
    """Each liquid of the stone, other than the field of the index, has 1 part or more."""
    return all(value > 0 for i, (field, value) in enumerate(zip(fields, stone)) if field.liquid and i != index)


def ceil_div(numerator: int, denominator: int) -> int:
    return -(-numerator // denominator)


class Dichotomy:
    """The dichotomy of one value: its interval, at the start the full range of its field, and its best value so far.

    A probe tests the middle of the half of the interval without the best value, on the steps of the field. When the
    best value is the middle, the probe tests the middle of the half above it. After the probe, the interval keeps the
    half with the best value. A probe compares 2 values only, thus the dichotomy can miss a best value near the middle
    of the interval. After a probe with the quality of the best value, the interval can keep the values between the 2
    values (keep_between).
    """

    def __init__(self, field: Field, best: int):
        self.field, self.best, self.low, self.high = field, best, field.low, field.high

    def best_in_lower_half(self) -> bool:
        """True when the best value is in the lower half of the interval, or is its middle."""
        return 2 * self.best <= self.low + self.high

    def probe(self) -> int | None:
        """The value of the next probe, or None when the interval has one value only."""
        if self.low == self.high:
            return None
        low, high = self.field.index(self.low), self.field.index(self.high)
        if self.best_in_lower_half():
            return self.field.value(ceil_div(low + 3 * high, 4))
        return self.field.value((3 * low + high) // 4)

    def update(self, probe: int, better: bool) -> None:
        """Keep the half of the interval with the best value, after a probe that gives a better stone or not."""
        if better:
            self.best = probe
        twice_middle = self.field.index(self.low) + self.field.index(self.high)
        if self.best_in_lower_half():
            self.high = self.field.value(twice_middle // 2)
        else:
            self.low = self.field.value(ceil_div(twice_middle, 2))

    def keep_between(self, probe: int) -> None:
        """Keep the values from the best value to a probe with the same quality, without the probe. A curve with one
        peak has its best value between 2 values of the same quality."""
        if probe > self.best:
            self.low, self.high = self.best, probe - self.field.step
        else:
            self.low, self.high = probe + self.field.step, self.best


class DichotomySearch:
    """The cooks of one game: their count, the best stone, the dichotomy of each value from the first stone above
    0.0 %, the next control of the probes, the probe values of each field with the quality of the best stone, the last
    probe of each field with this quality while its control can get a mark (ties), the controls that a probe shows
    active, and the controls that are not active. The qualities are in %, as the feedback shows them."""

    def __init__(self, fields: list[Field], level: str, rng: random.Random):
        self.fields, self.level, self.rng = fields, level, rng
        self.indexes = {control: [i for i, field in enumerate(fields) if field.control == control]
                        for control in PROBE_ORDER}
        self.cooks, self.best, self.best_quality, self.last, self.probe = 0, None, None, None, None
        self.dichotomies, self.active, self.inactive, self.turn = None, set(), set(), 0
        self.same_quality_values, self.ties = [set() for _ in fields], {}
        self.next_index = {control: 0 for control in PROBE_ORDER}

    def first_cook(self) -> list[int]:
        return self.cook([field.middle() for field in self.fields])

    def next_cook(self, quality: float) -> list[int]:
        """The values of the next cook, after the quality of the last cook."""
        self.learn(quality)
        return self.choose()

    def choose(self) -> list[int]:
        """The values of the next cook, from what the search knows."""
        if self.best_quality == 0:
            return self.cook(random_cook(self.fields, self.rng))
        if self.dichotomies is None:
            self.dichotomies = [Dichotomy(field, value) for field, value in zip(self.fields, self.best)]
        return self.next_probe()

    def memory(self) -> str:
        """The state that the next cooks use, as one JSON line. The next cook sets the last values and the probe."""
        intervals = None if self.dichotomies is None else [[d.low, d.high, d.best] for d in self.dichotomies]
        state = {"cooks": self.cooks, "best": self.best, "quality": self.best_quality, "intervals": intervals,
                 "turn": self.turn, "next": [self.next_index[control] for control in PROBE_ORDER],
                 "active": sorted(self.active), "inactive": sorted(self.inactive),
                 "same": [sorted(values) for values in self.same_quality_values], "ties": sorted(self.ties.items())}
        return json.dumps(state, separators=(",", ":"))

    def restore(self, memory: str) -> "DichotomySearch":
        """The search with the state that a memory gives (see memory)."""
        state = json.loads(memory)
        self.cooks, self.best, self.best_quality = state["cooks"], state["best"], state["quality"]
        self.turn = state["turn"]
        if state["intervals"] is not None:
            self.dichotomies = [Dichotomy(field, best) for field, (_, _, best) in zip(self.fields, state["intervals"])]
            for dichotomy, (low, high, _) in zip(self.dichotomies, state["intervals"]):
                dichotomy.low, dichotomy.high = low, high
        self.next_index = dict(zip(PROBE_ORDER, state["next"]))
        self.active, self.inactive = set(state["active"]), set(state["inactive"])
        self.same_quality_values = [set(values) for values in state["same"]]
        self.ties = dict(state["ties"])
        return self

    def cook(self, values: list[int], probe: tuple[int, int] | None = None) -> list[int]:
        self.cooks, self.last, self.probe = self.cooks + 1, values, probe
        return values

    def learn(self, quality: float) -> None:
        if self.probe is not None:
            self.learn_probe(*self.probe, quality)
        if self.best_quality is None or quality > self.best_quality:
            self.best, self.best_quality = self.last, quality

    def learn_probe(self, index: int, value: int, quality: float) -> None:
        """Learn the quality of a probe: the marks and the next interval of the dichotomy. After a tie of the field
        (learn_tie), a worse quality shows an active control. Then the interval keeps the values between the best value
        and the probe of the tie."""
        tie = self.ties.pop(index, None)
        if quality != self.best_quality:
            self.active.add(self.fields[index].control)
        elif self.counts_for_a_mark(index):
            self.same_quality_values[index].add(value)
        if self.shows_inactive(index):
            self.inactive.add(self.fields[index].control)
        elif quality == self.best_quality:
            self.learn_tie(index, value)
        elif tie is not None and quality < self.best_quality:
            self.dichotomies[index].keep_between(tie)
        else:
            self.dichotomies[index].update(value, quality > self.best_quality)

    def counts_for_a_mark(self, index: int) -> bool:
        """A probe with the quality of the best stone counts for a mark when the best stone shows 1 % or more. For a
        probe of a liquid, each other liquid must also have parts in the best stone. Without a liquid of the best mix,
        each liquid in the pot can have more than its best share. Then the parts of these liquids do not change the
        quality."""
        return self.best_quality >= MARK_MINIMUM_QUALITY and (
            not self.fields[index].liquid or has_the_other_liquids(self.fields, self.best, index))

    def learn_tie(self, index: int, value: int) -> None:
        """Learn a probe with the quality of the best stone (a tie). While the control can get a mark, the interval
        keeps the half with the best value. Thus the next probe of the field tests the other side of the best value.
        The probe of the tie goes into ties. From 5 %, a probe that counts for a mark also gives the next probe of its
        control to the same field. When the control cannot get a mark, the interval keeps the values between the best
        value and the probe."""
        control = self.fields[index].control
        if not self.can_get_a_mark(control):
            self.dichotomies[index].keep_between(value)
            return
        self.dichotomies[index].update(value, False)
        self.ties[index] = value
        if self.best_quality >= SECOND_PROBE_MINIMUM_QUALITY and value in self.same_quality_values[index]:
            self.next_index[control] = self.indexes[control].index(index)

    def can_get_a_mark(self, control: str) -> bool:
        """In an easy game, a control can get a mark while no probe of it shows a different quality, and while the game
        has fewer than 3 marks."""
        return self.level == EASY and len(self.inactive) < EASY_INACTIVE_CONTROLS and control not in self.active

    def shows_inactive(self, index: int) -> bool:
        """In an easy game, a control is not active when probes of 2 different values of one field show the quality of
        the best stone, and no probe of the control shows a different quality. These probes must count for a mark
        (counts_for_a_mark). An easy game has 3 controls that are not active.

        One probe is not sufficient: 2 values at the same distance from the best value of an active control give the
        same quality. The steps of 0.1 % of the quality can hide the change of a probe: below 1 %, and near the best
        value also at a high quality. A control that is not active does not change the quality, thus a different
        quality shows an active control."""
        return (self.can_get_a_mark(self.fields[index].control)
                and len(self.same_quality_values[index]) >= SAME_QUALITY_VALUES)

    def next_probe(self) -> list[int]:
        """The best stone with the value of the next probe. With no probe left, the best stone again."""
        for index in self.candidates():
            value = self.dichotomies[index].probe()
            if value is not None and changes_the_stone(self.fields, self.best, index):
                self.advance(index)
                return self.cook(self.best[:index] + [value] + self.best[index + 1:], (index, value))
        return self.cook(list(self.best))

    def candidates(self) -> Iterator[int]:
        """The indexes of the fields of the next probes: each active control in turn from the next control, and in the
        mix each liquid in turn from the next liquid."""
        for shift in range(len(PROBE_ORDER)):
            control = PROBE_ORDER[(self.turn + shift) % len(PROBE_ORDER)]
            if control not in self.inactive:
                indexes, start = self.indexes[control], self.next_index[control] % len(self.indexes[control])
                yield from indexes[start:] + indexes[:start]

    def advance(self, index: int) -> None:
        control = self.fields[index].control
        self.turn = (PROBE_ORDER.index(control) + 1) % len(PROBE_ORDER)
        self.next_index[control] = self.indexes[control].index(index) + 1


class AlchemyAgentSession:
    """One game: the prompt, then the quality of each cook. In Hardcore compact, one session of a game: the prompt and
    the memory, then the quality of one cook, to which the reply is the memory."""

    def __init__(self):
        self.fields, self.search, self.closed = [], None, False

    def send(self, text: str) -> Reply:
        if self.search is None:
            prompt, _, memory = text.partition(MEMORY_HEADING)
            self.fields = read_fields(prompt)
            self.search = DichotomySearch(self.fields, read_level(prompt), random.Random(text))
            values = self.search.restore(memory).choose() if memory else self.search.first_cook()
        elif COMPACTION_NOTICE in text:
            self.search.learn(read_quality(text))
            return Reply(text=self.search.memory())
        else:
            values = self.search.next_cook(read_quality(text))
        return Reply(text="\n".join(f"{field.name}: {value}" for field, value in zip(self.fields, values)))

    def close(self) -> None:
        self.closed = True


class AlchemyAgent:
    """The agent as a model: each call gives a new session. It keeps each session."""

    def __init__(self):
        self.sessions = []

    def __call__(self) -> AlchemyAgentSession:
        session = AlchemyAgentSession()
        self.sessions.append(session)
        return session
