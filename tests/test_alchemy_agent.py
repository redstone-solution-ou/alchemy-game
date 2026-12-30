"""Tests of the agent that the code controls: its replies, its memory in Hardcore compact, and its dichotomy."""
import random

from alchemy_agent import (AlchemyAgent, AlchemyAgentSession, Dichotomy, DichotomySearch, Field, changes_the_stone,
                           random_cook, read_fields, read_level)
from conftest import item

from alchemy_game import benchmark, game

TEMPERATURE = Field("Temperature", 100, 900, 10, False)
WEIGHT = Field("Weight", 10, 1000, 10, False)
AMBER = Field("Amber", 0, 10, 1, True)
COOL_DOWN = Field("Cool-down time", 0, 360, 1, False)
PROBE_ORDER = ["Weight", "Temperature", "Mix", "Heat-up time", "Cooking time", "Cool-down time"]
CONTROL_LABELS = {"mix": "Mix", **game.VALUE_LABELS}


def test_the_agent_of_the_code_gives_a_valid_reply_at_each_cook_and_finds_better_stones():
    backend, items = AlchemyAgent(), benchmark.load_items()
    results = [benchmark.run_item(i, backend) for i in items]
    assert all(r["problems"] == [[]] * 30 for r in results)
    assert len(backend.sessions) == 120 + 30 * 30
    assert all(session.closed for session in backend.sessions)
    assert all(max(r["qualities"]) > r["qualities"][0] for r in results)
    points = {level: scores["points"] for level, scores in benchmark.summarize(results)["levels"].items()}
    assert points["easy"] > max(points["medium"], points["hard"]), points


def test_the_agent_plays_hardcore_compact_with_its_state_in_its_memory_thus_it_gives_the_cooks_of_hardcore():
    """In a game where the first stone shows more than 0.0 %, the agent never cooks random values. Thus it gives the
    same cooks in Hardcore and in Hardcore compact when its memory keeps all its state."""
    backend, same = AlchemyAgent(), 0
    for seed in range(90, 150, 2):
        hardcore = benchmark.run_item(item("hardcore", seed), backend)
        compact = benchmark.run_item(item("hardcore_compact", seed), backend)
        sessions = compact["sessions"]
        assert compact["problems"] == [[]] * 30 and len(sessions) == 30
        assert all(0 < len(s["memory_reply"]) <= game.MEMORY_MAX_CHARACTERS for s in sessions[:-1]), seed
        assert [s["memory"] for s in sessions[1:]] == [s["memory_reply"] for s in sessions[:-1]]
        assert max(compact["qualities"]) > compact["qualities"][0], seed
        if game.points_text(hardcore["qualities"][0]) != "0.0":
            assert compact["choices"] == hardcore["choices"], seed
            same += 1
    assert same >= 10, same


def search_state(search: DichotomySearch) -> dict:
    """The values of a search that the next cooks use: each attribute but the random generator, the last values and the
    last probe, with each dichotomy as its interval and its best value."""
    state = {key: value for key, value in vars(search).items() if key not in ("rng", "last", "probe", "dichotomies")}
    intervals = None if search.dichotomies is None else [(d.low, d.high, d.best) for d in search.dichotomies]
    return {**state, "intervals": intervals}


def test_the_memory_of_the_agent_gives_back_each_value_of_the_state_of_its_search_also_the_marks_of_easy():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    states = []
    for count in (1, 2, 6, 13, 30):
        _, session = agent_cooks(prompt, lambda cook, values: 50.0 if cook % 4 else 51.0, count)
        search = session.search
        search.learn(50.0)
        copy = DichotomySearch(search.fields, search.level, random.Random(0)).restore(search.memory())
        assert search_state(copy) == search_state(search), count
        states.append(search_state(search))
    assert states[0]["intervals"] is None and states[-1]["intervals"] and states[-1]["cooks"] == 30
    assert states[2]["ties"] and states[3]["inactive"] and states[3]["active"] and any(states[3]["same_quality_values"])
    assert any(state["turn"] for state in states) and any(any(state["next_index"].values()) for state in states)


def test_the_agent_reads_the_level_of_each_goal_line():
    prompts = [game.build_prompt(game.game_of_seed(150, level)) for level in game.LEVELS]
    assert [read_level(prompt) for prompt in prompts] == ["easy", "medium", "hard", "hardcore", "hardcore compact"]


def dichotomy_to_the_end(field: Field, quality,
                         keep_between: bool = True) -> tuple[Dichotomy, list[int], list[tuple[int, int]]]:
    """The dichotomy of a field from its middle until its interval has one value: the probes, and the interval after
    each probe. A probe gives a better stone when the function gives more than at the best value. With keep_between, a
    probe with the same value of the function keeps the values between the probe and the best value."""
    dichotomy, probes, intervals = Dichotomy(field, field.middle()), [], []
    while (value := dichotomy.probe()) is not None:
        assert len(probes) < field.steps()
        if keep_between and quality(value) == quality(dichotomy.best):
            dichotomy.keep_between(value)
        else:
            dichotomy.update(value, quality(value) > quality(dichotomy.best))
        probes.append(value)
        intervals.append((dichotomy.low, dichotomy.high))
    return dichotomy, probes, intervals


def agent_cooks(prompt: str, quality, count: int = 30) -> tuple[list[list[int]], AlchemyAgentSession]:
    """The values of the first count cooks of the agent. quality(cook, values) gives the quality of each cook in %, for
    the feedback "Stone <cook>: <quality> %"."""
    session = AlchemyAgentSession()
    replies = [session.send(prompt)]
    for cook in range(1, count):
        values = [int(line.split(": ")[1]) for line in replies[-1].text.splitlines()]
        replies.append(session.send(f"Stone {cook}: {quality(cook, values):.1f} %."))
    return [[int(line.split(": ")[1]) for line in reply.text.splitlines()] for reply in replies], session


def changed_fields(cooks: list[list[int]], stone: list[int]) -> list[list[int]]:
    """For each cook, the indexes of its values that are not the values of the stone."""
    return [[index for index, (value, old) in enumerate(zip(cook, stone)) if value != old] for cook in cooks]


def probe_values(cooks: list[list[int]], index: int, quality) -> list[int]:
    """The values of one field in the cooks that change it from the best stone before them. quality(values) gives the
    quality of the values of a cook."""
    best, values = cooks[0], []
    for cook in cooks[1:]:
        if cook[index] != best[index]:
            values.append(cook[index])
        if quality(cook) > quality(best):
            best = cook
    return values


def peak_at_600_degrees(temperature: int) -> float:
    """A quality in % with one peak at 600 °C. 500 °C and 700 °C give the same quality."""
    return 50 - abs(temperature - 600) / 10


def two_peaks_at_200_and_600_degrees(temperature: int) -> float:
    """A quality in % with a peak of 50 % at 200 °C and a peak of 30 % at 600 °C. 500 °C and 700 °C give the same
    quality, 20 %."""
    return max(50 - abs(temperature - 200) / 10, 30 - abs(temperature - 600) / 10)


class Draws:
    """A random generator that gives the given numbers in turn."""

    def __init__(self, numbers: list[int]):
        self.numbers = iter(numbers)

    def randint(self, low: int, high: int) -> int:
        return next(self.numbers)


def test_the_dichotomy_of_a_value_halves_its_interval_toward_the_best_value_and_finds_the_best_value_of_a_function():
    dichotomy, probes, intervals = dichotomy_to_the_end(TEMPERATURE, lambda value: -abs(value - 236))
    assert probes == [700, 200, 250, 280, 210, 230, 240]
    assert intervals == [(100, 500), (100, 300), (200, 300), (200, 250), (230, 250), (230, 240), (240, 240)]
    assert dichotomy.best == 240
    assert dichotomy_to_the_end(WEIGHT, lambda value: value)[0].best == 1000
    assert dichotomy_to_the_end(AMBER, lambda value: -value)[0].best == 0


def test_each_probe_of_a_dichotomy_is_a_step_of_its_interval_and_halves_the_interval_toward_the_best_value():
    for field in (TEMPERATURE, WEIGHT, AMBER, COOL_DOWN):
        for peak in range(field.low, field.high + 1, field.step):
            dichotomy, probes = Dichotomy(field, field.middle()), 0
            while (value := dichotomy.probe()) is not None:
                low, high, best = dichotomy.low, dichotomy.high, dichotomy.best
                assert low <= value <= high and value != best and (value - field.low) % field.step == 0
                better = abs(value - peak) < abs(best - peak)
                dichotomy.update(value, better)
                assert dichotomy.best == (value if better else best)
                assert dichotomy.low <= dichotomy.best <= dichotomy.high
                assert (dichotomy.high - dichotomy.low) // field.step == (high - low) // field.step // 2
                probes += 1
                assert probes <= field.steps().bit_length()
            assert probes == field.steps().bit_length()


def test_after_a_probe_with_the_quality_of_the_best_value_the_dichotomy_keeps_the_values_between_the_2_values():
    dichotomy, probes, intervals = dichotomy_to_the_end(TEMPERATURE, peak_at_600_degrees)
    assert probes == [700, 650, 620, 630, 600, 610]
    assert intervals == [(500, 690), (600, 690), (600, 640), (600, 620), (600, 610), (600, 600)]
    assert dichotomy.best == 600
    assert dichotomy_to_the_end(TEMPERATURE, peak_at_600_degrees, keep_between=False)[0].best == 500
    below = Dichotomy(TEMPERATURE, 500)
    below.keep_between(300)
    assert (below.low, below.high, below.best) == (310, 500, 500)


def test_the_agent_finds_a_best_temperature_between_2_temperatures_of_the_same_quality_in_easy_after_a_check():
    between = dichotomy_to_the_end(TEMPERATURE, peak_at_600_degrees)[1]
    for level, check in (("medium", []), ("easy", [200])):
        prompt = game.build_prompt(game.game_of_seed(0, level))
        index = [field.name for field in read_fields(prompt)].index("Temperature")
        cooks, session = agent_cooks(prompt, lambda cook, values: peak_at_600_degrees(values[index]))
        probes = probe_values(cooks, index, lambda values: peak_at_600_degrees(values[index]))
        assert probes == ([700] + check + between[1:])[:len(probes)] and session.search.best[index] == 600, level
    assert probes == [700, 200, 650, 620, 630, 600, 610] and "Temperature" not in session.search.inactive


def test_in_easy_a_better_probe_on_the_other_side_of_a_tie_moves_the_dichotomy_to_this_side():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    index = [field.name for field in read_fields(prompt)].index("Temperature")
    cooks, session = agent_cooks(prompt, lambda cook, values: two_peaks_at_200_and_600_degrees(values[index]))
    probes = probe_values(cooks, index, lambda values: two_peaks_at_200_and_600_degrees(values[index]))
    assert probes == [700, 200, 250, 120, 160, 180, 190] and session.search.best[index] == 200


def test_in_easy_12_the_probe_of_700_degrees_shows_the_quality_of_500_degrees_and_the_agent_finds_600_degrees():
    state, _, _ = benchmark.play_game(game.game_of_seed(12, "easy"), AlchemyAgentSession())
    stones = [(stone["choice"]["temperature"], game.percent_text(stone["quality"])) for stone in state["cooks"]]
    assert stones[0][0] == 500 and stones[2] == (700, stones[0][1])
    assert game.best_choice(state["recipe"])["temperature"] == 600
    assert max(state["cooks"], key=lambda stone: stone["quality"])["choice"]["temperature"] == 600


def test_the_first_probes_change_the_weight_then_the_temperature_then_the_4_other_controls():
    prompt = game.build_prompt(game.game_of_seed(1, "hard"))
    fields = read_fields(prompt)
    cooks, session = agent_cooks(prompt, lambda cook, values: 50.0, 7)
    assert cooks[0] == [field.middle() for field in fields]
    probed = [[fields[index].control for index in indexes] for indexes in changed_fields(cooks[1:], cooks[0])]
    assert probed == [[control] for control in PROBE_ORDER]
    assert session.search.inactive == set()


def test_the_6_controls_get_probes_in_turn_and_the_mix_gives_its_probes_to_its_liquids_in_turn():
    prompt = game.build_prompt(game.game_of_seed(1, "medium"))
    fields = read_fields(prompt)
    cooks, session = agent_cooks(prompt, lambda cook, values: 50.0)
    changed = changed_fields(cooks[1:], cooks[0])
    assert all(len(indexes) == 1 for indexes in changed)
    probed = [fields[indexes[0]] for indexes in changed]
    assert [field.control for field in probed] == (PROBE_ORDER * 5)[:29]
    liquids = [field.name for field in fields if field.liquid]
    assert len(liquids) == 4 and [field.name for field in probed if field.liquid] == liquids + liquids[:1]
    for index, field in enumerate(fields):
        values = [cook[index] for cook, indexes in zip(cooks[1:], changed) if indexes == [index]]
        assert values == dichotomy_to_the_end(field, lambda value: 0)[1][:len(values)]
    assert session.search.inactive == set()


def test_while_the_best_stone_shows_0_0_percent_each_cook_gives_random_values_that_the_first_message_seeds():
    easy, medium = (game.build_prompt(game.game_of_seed(0, level)) for level in ("easy", "medium"))
    fields = read_fields(easy)
    cooks, session = agent_cooks(easy, lambda cook, values: 0.0)
    assert read_fields(medium) == fields and len({tuple(cook) for cook in cooks}) == 30
    for index, field in enumerate(fields):
        values = [cook[index] for cook in cooks[1:]]
        assert all(field.low <= value <= field.high and (value - field.low) % field.step == 0 for value in values)
        assert len(set(values)) > 1
    assert all(any(value > 0 for field, value in zip(fields, cook) if field.liquid) for cook in cooks)
    assert agent_cooks(easy, lambda cook, values: 0.0)[0] == cooks
    assert agent_cooks(medium, lambda cook, values: 0.0)[0][1:] != cooks[1:]
    assert session.search.inactive == set()


def test_a_random_cook_never_gives_an_empty_pot():
    fields = [AMBER, Field("Cobalt", 0, 10, 1, True), Field("Ruby", 0, 10, 1, True), WEIGHT]
    assert random_cook(fields, Draws([0, 0, 0, 3, 0, 0, 2, 3])) == [0, 0, 2, 40]


def test_the_dichotomy_starts_from_the_first_stone_above_0_0_percent_with_the_whole_range_of_each_value():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    fields = read_fields(prompt)
    cooks, _ = agent_cooks(prompt, lambda cook, values: 12.3 if cook == 5 else 0.0, 6)
    weight = [field.name for field in fields].index("Weight")
    assert changed_fields(cooks[5:], cooks[4]) == [[weight]]
    assert cooks[5][weight] == Dichotomy(fields[weight], cooks[4][weight]).probe()


def test_a_probe_of_a_liquid_changes_the_stone_only_when_another_liquid_has_parts():
    fields = [AMBER, Field("Cobalt", 0, 10, 1, True), Field("Ruby", 0, 10, 1, True), WEIGHT]
    assert [changes_the_stone(fields, [0, 0, 5, 500], index) for index in range(4)] == [True, True, False, True]
    assert [changes_the_stone(fields, [0, 2, 5, 500], index) for index in range(4)] == [True, True, True, True]


def test_a_liquid_gets_no_probe_while_the_other_liquids_have_no_parts():
    prompt = game.build_prompt(game.game_of_seed(7, "medium"))
    first, second, third = [index for index, field in enumerate(read_fields(prompt)) if field.liquid]
    cooks, _ = agent_cooks(prompt, lambda cook, values: 50 - 2 * (values[first] + values[second]), 90)
    assert cooks[-1][first] == cooks[-1][second] == 0 and all(cook[third] > 0 for cook in cooks)
    assert not any(cook[first] == cook[second] == 0 and cook[third] != 5 for cook in cooks)


def test_an_easy_game_marks_a_control_after_2_values_of_one_field_show_the_quality_of_the_best_stone_3_at_most():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    fields = read_fields(prompt)
    cooks, session = agent_cooks(prompt, lambda cook, values: 50.0)
    assert session.search.inactive == {"Weight", "Temperature", "Mix"}
    changed = changed_fields(cooks[1:], cooks[0])
    probed = [[fields[index].control for index in indexes] for indexes in changed]
    weight, temperature, mix, heat_up, cooking, cool_down = ([control] for control in PROBE_ORDER)
    assert probed == ([weight, temperature, mix, heat_up, cooking, cool_down, weight, temperature, mix]
                      + [heat_up, cooking, cool_down] * 5 + [heat_up, cool_down] * 2 + [heat_up])
    liquids = [fields[indexes[0]].name for indexes in changed if fields[indexes[0]].liquid]
    assert liquids == ["Amber", "Amber"]
    for index, field in enumerate(fields):
        first_two = [cook[index] for cook, indexes in zip(cooks[1:], changed) if indexes == [index]][:2]
        assert first_two == dichotomy_to_the_end(field, lambda value: 0, keep_between=False)[1][:len(first_two)]


def test_from_5_percent_a_liquid_with_the_quality_of_the_best_stone_gets_the_next_probe_of_the_mix():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    fields = read_fields(prompt)
    for quality, liquids, marks in ((5.0, ["Amber"] * 2, {"Weight", "Temperature", "Mix"}),
                                    (4.9, ["Amber", "Cobalt", "Ruby"] * 3, {"Weight", "Temperature", "Heat-up time"})):
        cooks, session = agent_cooks(prompt, lambda cook, values: quality)
        changed = changed_fields(cooks[1:], cooks[0])
        assert [fields[indexes[0]].name for indexes in changed if fields[indexes[0]].liquid] == liquids, quality
        assert session.search.inactive == marks, quality


def test_a_probe_of_a_liquid_counts_for_a_mark_only_when_each_other_liquid_has_parts_in_the_best_stone():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    fields = read_fields(prompt)
    cooks, session = agent_cooks(prompt, lambda cook, values: 50.0 if cook >= 3 else 0.0)
    assert [value for field, value in zip(fields, cooks[2]) if field.liquid] == [2, 1, 0]
    liquids = [fields[indexes[0]].name for indexes in changed_fields(cooks[3:], cooks[2]) if fields[indexes[0]].liquid]
    assert liquids[:3] == ["Amber", "Cobalt", "Ruby"]
    assert session.search.inactive == {"Weight", "Temperature", "Heat-up time"}


def test_each_easy_game_marks_its_3_inactive_controls_and_no_active_control_thus_the_mix_of_easy_6_and_easy_48():
    backend, marks = AlchemyAgent(), {}
    for seed in range(0, 90, 3):
        recipe = benchmark.run_item(item("easy", seed), backend)["recipe"]
        marks[seed] = backend.sessions[-1].search.inactive
        others = set(CONTROL_LABELS.values()) - {CONTROL_LABELS[key] for key in recipe["activeControls"]}
        assert marks[seed] == others, seed
    assert "Mix" in marks[6] & marks[48] and "Mix" not in marks[0] and "Temperature" not in marks[12]


def test_the_easy_training_games_1588_1823_1277_and_3820_mark_no_active_control():
    for seed, control in ((1588, "Weight"), (1823, "Temperature"), (1277, "Mix"), (3820, "Mix")):
        session = AlchemyAgentSession()
        state, _, _ = benchmark.play_game(game.training_game(seed, "easy"), session)
        active = {CONTROL_LABELS[key] for key in state["recipe"]["activeControls"]}
        assert control in active and session.search.inactive.isdisjoint(active), seed


def test_an_easy_game_marks_no_control_below_1_percent_and_no_control_with_a_probe_of_another_quality():
    prompt = game.build_prompt(game.game_of_seed(0, "easy"))
    assert agent_cooks(prompt, lambda cook, values: 0.9)[1].search.inactive == set()
    assert agent_cooks(prompt, lambda cook, values: 1.0)[1].search.inactive == {"Weight", "Temperature", "Heat-up time"}
    _, session = agent_cooks(prompt, lambda cook, values: 50.0 if cook in (1, 4, 5, 6, 7) else 51.0)
    assert session.search.inactive == {"Temperature"}
