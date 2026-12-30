"""Tests of the rules of the alchemy game: the parity of its rules with the page, its generator, its test set, its
prompt and the check of a reply."""
import copy
import json
import math
import random
import re
import shutil
import subprocess
import sys
from functools import reduce
from itertools import combinations
from pathlib import Path

import pytest
from conftest import ROOT, item, play, replying

from alchemy_game import game

GAME_TESTS = ROOT / "tests" / "web"
PAGE_HELPER = Path(__file__).resolve().parent / "alchemy_page.js"
NODE = shutil.which("node")
PARITY_SEEDS = range(400)
DRAW_SEEDS = [0, 1, 89, 90, 12345, 2 ** 31, 2 ** 32 - 1, 2 ** 32 + 5, -1]
NUMPY_SEEDS = [("int16", 1000), ("uint16", 1000), ("int32", 1000), ("uint32", 1000), ("int64", 1000),
               ("uint64", 1000), ("uint32", 2 ** 32 - 1), ("int64", 2 ** 32 - 1), ("uint64", 2 ** 32 - 1)]
ROUND_VALUES = [0.5, 1.5, 2.5, 46.5, -0.5, -2.5, 0.49999999999999994, 4.4, 4.6, -4.6, 1e15 + 0.5]
PERCENT_VALUES = [0, 1, 0.29, 0.99999, 0.0004, 0.4127, 0.5, 0.0999999999, 0.9995]
COMBINATIONS = {(pot, stone, schedule) for pot in ("maximum", "rising", "doubleDescent")
                for stone in ("bestWeight", "heavier", "doubleDescent") for schedule in ("classic", "downToZero")}
HARDCORE_KEYS = ("temperature", "minControls")
HARDCORE_HINT = ("In a hidden group of 3 controls, only the worst one counts. Each quality has a noise of up to ±15 %, "
                 "smaller near 100 %.")
DRAW_STEP = 0x6D2B79F5
SHIFTS = [shift for shift in range(-59, 60) if shift]
TWIN_OF_SEED_0 = 1199730143
LIQUIDS_OF_SEED_12 = 21336
EASY_0_PROMPT = """The Magic Stone

Easy game. Find the hidden recipe in 30 cooks.
3 of the 6 controls change the quality.

You mix potion liquids, pick a cooking schedule and a stone, then cook the stone in the potion. \
A hidden recipe gives the magic quality of the stone, from 0 % to 100 %. \
After each cook, you get the quality of the stone. The best stone of the 30 cooks gives your points.

The 6 controls:
- Mix: 0 to 10 parts of each liquid, step 1. The liquids are Amber, Cobalt and Ruby. \
The pot must have 1 part or more.
- Heat-up time: 0 to 60 min, step 1
- Temperature: 100 to 900 °C, step 10
- Cooking time: 5 to 90 min, step 5
- Cool-down time: 0 to 360 min, step 1 (0 = stone out at once)
- Weight: 10 to 1000 g, step 10

Cooks left: 30

Reply with one line for each liquid and one line for each of the other 5 controls, \
in the form "<name>: <value>", with a whole number and no unit. For example:
Amber: 5
Cobalt: 5
Ruby: 5
Heat-up time: 30
Temperature: 500
Cooking time: 45
Cool-down time: 30
Weight: 500
A reply without a valid value for each line uses its cook, and its quality is 0 %."""
COMPACT_91_PROMPT = f"""The Magic Stone

Hardcore compact game. Find the hidden recipe in 30 cooks.
{HARDCORE_HINT}

You mix potion liquids, pick a cooking schedule and a stone, then cook the stone in the potion. \
A hidden recipe gives the magic quality of the stone, from 0 % to 100 %. \
After each cook, you get the quality of the stone. The best stone of the 30 cooks gives your points.

You play this game in sessions, one session for each cook. Each session starts with this message, which ends with \
your memory. You reply with one cook. The harness then gives the quality of the stone, and says that the conversation \
will be compacted. Your next reply is your memory: the next session gets it at the end of this message. Only your \
memory goes to the next session, thus write in it all that you want to keep. Your memory has at most 1000 characters. \
The harness cuts a longer memory. At the start of the game, your memory is empty.

The 6 controls:
- Mix: 0 to 10 parts of each liquid, step 1. The liquids are Gold, Teal, Ruby and Amber. \
The pot must have 1 part or more.
- Heat-up time: 0 to 60 min, step 1
- Temperature: 100 to 900 °C, step 10
- Cooking time: 5 to 360 min, step 5
- Cool-down time: 0 to 360 min, step 1 (0 = stone out at once)
- Weight: 10 to 1000 g, step 10

Reply with one line for each liquid and one line for each of the other 5 controls, \
in the form "<name>: <value>", with a whole number and no unit. For example:
Gold: 5
Teal: 5
Ruby: 5
Amber: 5
Heat-up time: 30
Temperature: 500
Cooking time: 180
Cool-down time: 30
Weight: 500
A reply without a valid value for each line uses its cook, and its quality is 0 %."""
ALL_MISSING = [f'No line "{name}: <value>".' for name in
               ["Amber", "Cobalt", "Ruby", "Heat-up time", "Temperature", "Cooking time", "Cool-down time", "Weight"]]
PYTHON_DIGIT_LIMIT = 4300
OVER_DIGIT_LIMIT = "9" * (PYTHON_DIGIT_LIMIT + 1)
LONG_ZEROS = "0" * (PYTHON_DIGIT_LIMIT + 700)


def base_recipe(recipe: dict) -> dict:
    """The recipe without the keys that only the level sets: the controls of easy, and the law of the temperature and
    the group of hardcore."""
    return {key: value for key, value in recipe.items() if key not in ("activeControls", *HARDCORE_KEYS)}


def shifted_seeds(seed: int) -> list[int]:
    """The seeds seed + k * 0x6D2B79F5 modulo 2 ** 32, for k from -59 to 59 and not 0. Random number i of each of these
    seeds is random number i + k of the seed."""
    return [(seed + shift * DRAW_STEP) % 2 ** 32 for shift in SHIFTS]


def edge_choices(recipe: dict, best: dict) -> list[dict]:
    """The best values with one value at an end of its range, or the mix at a corner."""
    count = len(recipe["liquids"])
    mixes = [[10] + [0] * (count - 1), [0] * (count - 1) + [10], [10] * count]
    ends = [{**best, key: game.control_of(recipe, key)[end]} for key in game.VALUE_KEYS for end in ("min", "max")]
    return ends + [{**best, "parts": parts} for parts in mixes]


def tie_choices(recipe: dict, best: dict) -> list[dict]:
    """2 stone times where the best weight is a half step: JavaScript rounds it up, Python round() to the even step."""
    if recipe["stone"]["type"] != "bestWeight":
        return []
    key = game.stone_time_key(recipe)
    control, peak, reference = game.control_of(recipe, key), game.weight_peak_grams(recipe), game.reference_minutes(
        recipe)
    times = [minutes for minutes in range(control["min"], control["max"] + 1, control["step"])
             if peak * math.sqrt(minutes / reference) / 10 % 1 == 0.5]
    return [{**best, key: minutes, "stoneGrams": game.best_grams_at(recipe, minutes)} for minutes in times[:2]]


def random_choice(recipe: dict, rng: random.Random) -> dict:
    def pick(control: dict) -> int:
        return control["min"] + control["step"] * rng.randint(0, (control["max"] - control["min"]) // control["step"])
    parts = [pick(game.CONTROLS["parts"]) for _ in recipe["liquids"]]
    parts[0] = max(parts[0], 1)
    return {"parts": parts, **{key: pick(game.control_of(recipe, key)) for key in game.VALUE_KEYS}}


def page_choices(recipe: dict, rng: random.Random) -> list[dict]:
    """30 cooks: the best values, the start values, the ends, the half steps, then random values."""
    best = game.best_choice(recipe)
    choices = [best, game.start_choice(recipe), *edge_choices(recipe, best), *tie_choices(recipe, best)]
    return (choices + [random_choice(recipe, rng) for _ in range(game.MAX_COOKS)])[:game.MAX_COOKS]


@pytest.fixture(scope="module")
def page():
    """The games, the qualities and the texts of the page, from its own scripts in Node."""
    if NODE is None:
        pytest.skip("the parity tests need Node 20 or a newer version")
    rng = random.Random(16)
    games = [{"seed": seed, "level": level, "choices": page_choices(game.game_of_seed(seed, level)["recipe"], rng)}
             for level in game.PAGE_LEVELS for seed in PARITY_SEEDS]
    request = {"draws": [{"seed": seed, "count": 1000} for seed in DRAW_SEEDS], "rounds": ROUND_VALUES,
               "percents": PERCENT_VALUES, "games": games}
    done = subprocess.run([NODE, str(PAGE_HELPER), str(GAME_TESTS)], input=json.dumps(request), capture_output=True,
                          text=True, timeout=300)
    assert done.returncode == 0, done.stderr
    return request, json.loads(done.stdout)


def test_the_generator_gives_the_numbers_of_seeded_random_js(page):
    request, shown = page
    for case, numbers in zip(request["draws"], shown["draws"]):
        draw = game.seeded_random(case["seed"])
        assert [draw() for _ in range(case["count"])] == numbers, case["seed"]


def test_js_round_rounds_a_half_up_as_math_round_of_javascript(page):
    request, shown = page
    assert [game.js_round(value) for value in request["rounds"]] == shown["rounds"]
    assert any(round(value) != rounded for value, rounded in zip(request["rounds"], shown["rounds"]))


def test_each_game_has_the_recipe_the_noise_and_the_best_values_of_the_page(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        state = game.game_of_seed(case["seed"], case["level"])
        assert json.dumps(state) == json.dumps(result["game"]), (case["level"], case["seed"])
        assert json.dumps(game.best_choice(state["recipe"])) == json.dumps(result["best"])
        assert json.dumps(game.start_choice(state["recipe"])) == json.dumps(result["start"])


def test_each_cook_has_the_quality_of_the_page(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        state = reduce(game.cook, case["choices"], game.game_of_seed(case["seed"], case["level"]))
        qualities = [stone["quality"] for stone in state["cooks"]]
        assert qualities == pytest.approx(result["qualities"], rel=0, abs=1e-12), (case["level"], case["seed"])


def test_the_games_have_the_18_combinations_of_the_3_types_and_half_steps_in_each_level(page):
    request, _ = page
    assert game.PAGE_LEVELS == ["easy", "medium", "hard", "hardcore"]
    for level in game.PAGE_LEVELS:
        recipes = [game.game_of_seed(case["seed"], level)["recipe"] for case in request["games"]
                   if case["level"] == level]
        assert {tuple(game.types(recipe).values()) for recipe in recipes} == COMBINATIONS
        assert sum(len(tie_choices(recipe, game.best_choice(recipe))) for recipe in recipes) >= 10


def test_the_best_values_give_100_percent_on_the_page_and_in_the_harness_also_with_the_noise_of_hardcore(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        state = game.cook(game.game_of_seed(case["seed"], case["level"]), case["choices"][0])
        expected = min(1, state["noise"][0]) if case["level"] == "hard" else 1
        assert result["qualities"][0] == expected and state["cooks"][0]["quality"] == expected


def test_hard_and_hardcore_have_the_noise_of_the_page_and_the_other_levels_none(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        noise = result["game"]["noise"]
        if case["level"] == "hard":
            assert len(noise) == game.MAX_COOKS and all(0.9 <= factor <= 1.1 for factor in noise)
        elif case["level"] == "hardcore":
            assert len(noise) == game.MAX_COOKS and all(-1 <= share < 1 for share in noise)
        else:
            assert noise is None
    shares = [share for case, result in zip(request["games"], shown["games"]) if case["level"] == "hardcore"
              for share in result["game"]["noise"]]
    assert min(shares) < -0.99 and max(shares) > 0.99


def test_a_hardcore_game_of_the_page_has_its_law_of_the_temperature_and_its_group_and_the_other_levels_none(page):
    request, shown = page
    laws = set()
    for case, result in zip(request["games"], shown["games"]):
        recipe = result["game"]["recipe"]
        if case["level"] == "hardcore":
            assert list(recipe)[-2:] == list(HARDCORE_KEYS) and len(set(recipe["minControls"])) == 3
            laws.add((recipe["temperature"]["type"], recipe["temperature"].get("shape", {}).get("endHigher")))
        else:
            assert not set(HARDCORE_KEYS) & set(recipe)
    assert laws == {("bell", None), ("doubleDescent", True), ("doubleDescent", False)}


def test_a_hardcore_compact_game_is_the_hardcore_game_of_the_page_of_the_same_seed(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        if case["level"] == "hardcore":
            state = game.game_of_seed(case["seed"], "hardcore_compact")
            assert json.dumps({**state, "level": "hardcore"}) == json.dumps(result["game"])
            played = reduce(game.cook, case["choices"], state)
            qualities = [stone["quality"] for stone in played["cooks"]]
            assert qualities == pytest.approx(result["qualities"], rel=0, abs=1e-12), case["seed"]


def test_the_prompt_and_the_feedback_use_the_texts_of_the_page(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        prompt = game.build_prompt(game.game_of_seed(case["seed"], case["level"])).splitlines()
        assert prompt[2:4] == [result["goal"], result["hint"]]
        assert f"- Cooking time: 5 to {result['cookHint'].removeprefix('max ')}, step 5" in prompt
        assert [game.percent_text(quality) for quality in result["qualities"]] == result["percents"]
    assert [game.percent_text(quality) for quality in request["percents"]] == shown["percents"]


def test_the_full_harness_gives_the_qualities_the_feedback_texts_and_the_points_of_the_page(page):
    request, shown = page
    for case, result in zip(request["games"], shown["games"]):
        recipe = game.game_of_seed(case["seed"], case["level"])["recipe"]
        backend = replying([game.reply_text(recipe, choice) for choice in case["choices"]] + ["Thank you."])
        record = play(backend, case["level"], case["seed"])
        feedback = [f"Stone {n}: {percent}. Cooks left: {game.MAX_COOKS - n}."
                    for n, percent in enumerate(result["percents"], 1)]
        feedback[-1] += f" {result['gameOver']}."
        assert backend.prompts[1:] == feedback, (case["level"], case["seed"])
        assert record["choices"] == case["choices"] and record["game_over_reply"] == "Thank you."
        assert record["qualities"] == pytest.approx(result["qualities"], rel=0, abs=1e-12)
        assert record["points"] == pytest.approx(result["points"], rel=0, abs=1e-10)


def test_the_best_values_of_each_game_give_100_percent():
    for level in game.LEVELS:
        for seed in range(300):
            recipe = game.game_of_seed(seed, level)["recipe"]
            assert game.stone_quality(recipe, game.best_choice(recipe)) == 1.0, (level, seed)


def test_a_seed_gives_the_same_recipe_in_each_level_hardcore_adds_its_temperature_and_group_and_has_its_noise():
    assert game.LEVELS == ["easy", "medium", "hard", "hardcore", "hardcore_compact"]
    for seed in range(200):
        easy, medium, hard, hardcore, compact = (game.game_of_seed(seed, level) for level in game.LEVELS)
        assert {**easy["recipe"], "activeControls": None} == {**medium["recipe"], "activeControls": None}
        assert hard["recipe"] == medium["recipe"] and medium["recipe"]["activeControls"] == game.QUALITY_CONTROLS
        assert {key: value for key, value in hardcore["recipe"].items() if key not in HARDCORE_KEYS} == medium["recipe"]
        assert compact == {**hardcore, "level": "hardcore_compact"}
        assert len(easy["recipe"]["activeControls"]) == 3
        assert easy["noise"] is None and medium["noise"] is None and len(hard["noise"]) == game.MAX_COOKS
        assert len(hardcore["noise"]) == game.MAX_COOKS


def test_the_150_games_of_the_test_set_have_150_different_recipes():
    recipes = [base_recipe(game.game_of_seed(seed, level)["recipe"]) for level, seed in game.TEST_GAMES]
    assert len(recipes) == 150 and all(first != second for first, second in combinations(recipes, 2))


def test_a_training_game_is_never_a_game_of_the_test_set():
    assert game.game_of_seed(2 ** 32 + 5, "hard") == game.game_of_seed(5, "hard")
    liquids = [game.game_of_seed(seed, "easy")["recipe"]["liquids"] for seed in (12, LIQUIDS_OF_SEED_12)]
    assert liquids[0] == liquids[1]
    for level in game.LEVELS:
        assert game.game_of_seed(TWIN_OF_SEED_0, level) == game.game_of_seed(0, level)
        for seed in [*range(150), -1, 2 ** 32, 2 ** 32 + 5, TWIN_OF_SEED_0]:
            with pytest.raises(ValueError):
                game.training_game(seed, level)
        assert game.training_game(150, level) == game.game_of_seed(150, level)
        assert game.training_game(2 ** 32 - 1, level) == game.game_of_seed(2 ** 32 - 1, level)
        assert game.training_game(LIQUIDS_OF_SEED_12, level) == game.game_of_seed(LIQUIDS_OF_SEED_12, level)
    with pytest.raises(ValueError):
        game.training_game(90, "expert")


def test_the_recipe_check_alone_refuses_each_game_of_the_test_set_in_each_level(monkeypatch):
    monkeypatch.setattr(game, "TEST_SEEDS", range(0))
    for _, seed in game.TEST_GAMES:
        for level in game.LEVELS:
            with pytest.raises(ValueError, match=f"The seed {seed} gives the recipe of a game of the test set"):
                game.training_game(seed, level)


def test_training_game_refuses_each_twin_seed_of_a_test_game_in_each_level_and_accepts_the_other_shifted_seeds():
    """A twin seed is a seed of `shifted_seeds` that gives the game of a seed of the test set. When the best mix has
    fewer than 2 liquids, `liquid_scores` makes a new try. The 2 seeds can start this new try at the same random
    number."""
    twins = {}
    for level, seed in game.TEST_GAMES:
        target = game.game_of_seed(seed, level)
        for shifted in shifted_seeds(seed):
            state = game.game_of_seed(shifted, level)
            if state == target:
                twins.setdefault((level, seed), []).append(shifted)
            else:
                assert game.training_game(shifted, level) == state
    assert len(twins) == 19 and twins[("easy", 0)] == [2463401483, TWIN_OF_SEED_0]
    assert twins[("medium", 7)] == [1263671347] and twins[("hard", 8)] == [3095237161]
    assert twins[("hardcore", 94)] == [1263671434] and twins[("hardcore_compact", 131)] == [1263671471, 3031296087]
    for twin in [twin for seeds in twins.values() for twin in seeds]:
        for level in game.LEVELS:
            with pytest.raises(ValueError, match=f"The seed {twin} gives the recipe of a game of the test set"):
                game.training_game(twin, level)


@pytest.mark.filterwarnings("error")
@pytest.mark.parametrize("kind, value", NUMPY_SEEDS)
def test_a_numpy_seed_gives_the_game_of_the_int_seed_with_python_values(kind, value):
    """The repr of a NumPy value gives its type, thus the same repr is the same game with the same types. NumPy is
    not a dependency of the package, thus this test skips without NumPy."""
    seed = getattr(pytest.importorskip("numpy"), kind)(value)
    for level in game.LEVELS:
        state, expected = game.training_game(seed, level), game.training_game(int(seed), level)
        assert repr(state) == repr(expected) and json.dumps(state) == json.dumps(expected), level


def test_the_game_file_runs_with_the_standard_library_only():
    code = (f"import sys; sys.path.insert(0, {str(Path(game.__file__).parent)!r}); import game; "
            "print(game.training_game(150, 'hard')['level'])")
    done = subprocess.run([sys.executable, "-I", "-S", "-c", code], capture_output=True, text=True)
    assert (done.returncode, done.stdout) == (0, "hard\n"), done.stderr


def test_the_prompt_gives_what_the_page_shows_and_the_reply_format():
    assert game.build_prompt(game.game_of_seed(0, "easy")) == EASY_0_PROMPT


def test_the_hardcore_prompt_gives_the_hint_of_hardcore_and_the_cooks_left():
    lines = game.build_prompt(game.game_of_seed(90, "hardcore")).splitlines()
    assert lines[2:4] == ["Hardcore game. Find the hidden recipe in 30 cooks.", HARDCORE_HINT]
    assert "Cooks left: 30" in lines


def test_the_first_message_of_a_compact_session_is_the_prompt_with_the_sessions_rule_then_the_memory_and_no_state():
    state = game.game_of_seed(91, "hardcore_compact")
    assert game.build_prompt(state) == COMPACT_91_PROMPT
    assert game.session_prompt(state, "") == COMPACT_91_PROMPT + "\n\nYour memory:\n"
    assert game.session_prompt(state, "cook 4: 41.2 %") == COMPACT_91_PROMPT + "\n\nYour memory:\ncook 4: 41.2 %"
    played = reduce(game.cook, [game.start_choice(state["recipe"])] * 7, state)
    assert game.build_prompt(played) == COMPACT_91_PROMPT and "Cooks left" not in COMPACT_91_PROMPT


def test_a_memory_has_at_most_1000_characters():
    assert game.MEMORY_MAX_CHARACTERS == 1000
    assert game.cut_memory("a" * 999 + "bc") == "a" * 999 + "b"
    assert game.cut_memory("é" * 1000) == "é" * 1000 and game.cut_memory("") == ""


def hidden_change(state: dict) -> dict:
    """The same game with another hidden recipe: the same liquids, the same range of the cooking time."""
    recipe = copy.deepcopy(state["recipe"])
    for liquid in recipe["liquids"]:
        liquid["score"] = 11 - max(liquid["score"], 1)
    classic = recipe["schedule"]["type"] == "classic"
    recipe["schedule"] = ({"type": "downToZero", "heatUpMinutes": 1, "temperature": 100} if classic else
                          {"type": "classic", "heatUpMinutes": 60, "temperature": 900, "coolDownMinutes": 0})
    recipe["chemical"] = 90 - recipe["chemical"]
    pot = recipe["pot"]
    recipe["pot"] = ({**pot, "bestMinutes": 5} if pot["type"] == "maximum" else
                     {"type": "rising", "referenceMinutes": 300, "scaleMinutes": 40.5})
    recipe["stone"] = {"type": "bestWeight" if recipe["stone"]["type"] == "heavier" else "heavier"}
    recipe["activeControls"] = recipe["activeControls"][::-1]
    if "temperature" in recipe:
        recipe["temperature"] = ({"type": "bell"} if recipe["temperature"]["type"] == "doubleDescent" else
                                 {"type": "doubleDescent", "shape": {"endHigher": True, "lowerLevel": 0.7,
                                                                     "dipLevel": 0.5, "dipShare": 0.5}})
        recipe["minControls"] = [key for key in game.QUALITY_CONTROLS if key not in recipe["minControls"]]
    return {**state, "recipe": recipe}


def test_the_prompt_shows_the_maximum_of_a_pot_of_the_type_maximum_and_not_its_best_time_or_the_other_types():
    """For the pot types Rising and Double descent, the range of the cooking time is 5 to 360 min. For a pot of the
    type Maximum, the range is 5 min to the maximum of the pot. A different hidden recipe with the same liquids and
    the same range gives the same prompt. The prompt has no name of a type or of a hidden value."""
    for level in game.LEVELS:
        for seed in range(300):
            state = game.game_of_seed(seed, level)
            prompt = game.build_prompt(state)
            pot = state["recipe"]["pot"]
            maximum = pot["maxCookMinutes"] if pot["type"] == "maximum" else 360
            assert f"- Cooking time: 5 to {maximum} min, step 5" in prompt.splitlines(), (level, seed)
            assert game.build_prompt(hidden_change(state)) == prompt, (level, seed)
            assert not re.search(r"maximum|rising|descent|heavier|best weight|classic|down to zero|score|chemical|bell",
                                 prompt.lower())


def test_a_valid_reply_cooks_its_values_and_the_feedback_gives_the_quality_as_the_page_and_the_cooks_left():
    state = game.game_of_seed(1, "medium")
    start = game.start_choice(state["recipe"])
    after, feedback = game.play_cook(state, game.reply_text(state["recipe"], start))
    quality = game.stone_quality(state["recipe"], start)
    assert after["cooks"] == [{"choice": start, "quality": quality, "problems": []}] and state["cooks"] == []
    assert feedback == f"Stone 1: {game.percent_text(quality)}. Cooks left: 29."
    assert re.fullmatch(r"\d+\.\d %", game.percent_text(quality))


def test_a_reply_can_hold_other_lines_and_give_its_names_in_any_order_and_case():
    recipe = game.game_of_seed(0, "easy")["recipe"]
    start = game.start_choice(recipe)
    lines = game.reply_text(recipe, start).upper().splitlines()
    text = "My next cook:\n```\n" + "\n".join(reversed(lines)) + "\n```\nNote: the weight is 500 g."
    assert game.parse_reply(recipe, text) == (start, [])


def changed_reply(lines: list[str], drop: tuple = (), add: tuple = ()) -> str:
    names = {line.split(":")[0] for line in add}
    kept = [line for line in lines if line.split(":")[0] not in set(drop) | names]
    return "\n".join(kept + list(add))


@pytest.mark.parametrize("drop, add, problems", [
    ((), (), []),
    (("Cobalt",), (), ['No line "Cobalt: <value>".']),
    ((), ("Temperature: 500", "Temperature: 600"), ["Temperature has 2 values."]),
    ((), ("Weight: 500 g",), ["The value of Weight must be a whole number with no unit."]),
    ((), ("Weight: 12.5",), ["The value of Weight must be a whole number with no unit."]),
    ((), ("Temperature: 950",), ["Temperature must be from 100 to 900 °C, not 950."]),
    ((), ("Cooking time: 95",), ["Cooking time must be from 5 to 90 min, not 95."]),
    ((), ("Cooking time: 47",), ["Cooking time must be a multiple of 5 min, not 47."]),
    ((), ("Weight: 505",), ["Weight must be a multiple of 10 g, not 505."]),
    ((), ("Ruby: -1",), ["Ruby must be from 0 to 10 parts, not -1."]),
    ((), ("Amber: 0", "Cobalt: 0", "Ruby: 0"), ["The pot is empty. Give 1 part or more of a liquid."]),
    (("Amber",), ("Temperature: 950",), ['No line "Amber: <value>".', "Temperature must be from 100 to 900 °C, not 950."]),
    ((), (f"Temperature: {OVER_DIGIT_LIMIT}",), [f"Temperature must be from 100 to 900 °C, not {OVER_DIGIT_LIMIT}."]),
    ((), (f"Ruby: -{OVER_DIGIT_LIMIT}",), [f"Ruby must be from 0 to 10 parts, not -{OVER_DIGIT_LIMIT}."]),
    ((), (f"Weight: {LONG_ZEROS}{OVER_DIGIT_LIMIT}",), [f"Weight must be from 10 to 1000 g, not {OVER_DIGIT_LIMIT}."]),
])
def test_a_reply_without_a_valid_value_for_each_line_uses_its_cook_with_quality_0_and_the_feedback_tells_why(
        drop, add, problems):
    state = game.game_of_seed(0, "easy")
    lines = game.reply_text(state["recipe"], game.start_choice(state["recipe"])).splitlines()
    after, feedback = game.play_cook(state, changed_reply(lines, drop, add))
    (stone,) = after["cooks"]
    assert stone["problems"] == problems and game.cooks_left(after) == 29
    if problems:
        assert stone["choice"] is None and stone["quality"] == 0
        assert feedback == f"Stone 1: 0.0 %. The reply is rejected. {' '.join(problems)} Cooks left: 29."


def test_the_leading_zeros_of_a_value_do_not_count_also_past_the_digit_limit_of_python():
    recipe = game.game_of_seed(0, "easy")["recipe"]
    start = game.start_choice(recipe)
    padded = game.reply_text(recipe, start).replace(": ", f": {LONG_ZEROS}")
    assert game.parse_reply(recipe, padded) == (start, [])


def test_an_empty_reply_gives_each_missing_line():
    after, feedback = game.play_cook(game.game_of_seed(0, "easy"), "")
    assert after["cooks"] == [{"choice": None, "quality": 0, "problems": ALL_MISSING}]
    assert feedback == f"Stone 1: 0.0 %. The reply is rejected. {' '.join(ALL_MISSING)} Cooks left: 29."


def test_cook_refuses_the_values_that_the_page_cannot_cook_and_a_cook_after_the_last():
    state = game.game_of_seed(0, "easy")
    start = game.start_choice(state["recipe"])
    for bad in ({**start, "parts": [0, 0, 0]}, {**start, "parts": [5, 5]}, {**start, "cookMinutes": 95},
                {**start, "cookMinutes": 47}, {**start, "temperature": 905}, {**start, "stoneGrams": 500.5}):
        with pytest.raises(ValueError):
            game.cook(state, bad)
    played = reduce(game.cook, [start] * game.MAX_COOKS, state)
    assert game.is_over(played) and game.cooks_left(played) == 0
    with pytest.raises(ValueError, match="at most 30 cooks"):
        game.cook(played, start)
    with pytest.raises(ValueError, match="at most 30 cooks"):
        game.play_cook(played, "")


def test_hard_a_rejected_reply_uses_its_cook_and_its_noise():
    state = game.game_of_seed(2, "hard")
    best = game.reply_text(state["recipe"], game.best_choice(state["recipe"]))
    state, _ = game.play_cook(state, "no values")
    state, feedback = game.play_cook(state, best)
    assert [stone["quality"] for stone in state["cooks"]] == [0, min(1, state["noise"][1])]
    assert feedback == f"Stone 2: {game.percent_text(min(1, state['noise'][1]))}. Cooks left: 28."


def test_the_feedback_of_cook_30_says_that_the_game_is_over_with_the_points_of_the_best_stone():
    state = game.game_of_seed(0, "easy")
    start, best = game.start_choice(state["recipe"]), game.best_choice(state["recipe"])
    after, feedback = game.play_cook(reduce(game.cook, [start, best] + [start] * 27, state), "")
    qualities = [stone["quality"] for stone in after["cooks"]]
    assert qualities[0] < qualities[1] == 1 and qualities[-1] == 0 and game.is_over(after)
    assert feedback == (f"Stone 30: 0.0 %. The reply is rejected. {' '.join(ALL_MISSING)} Cooks left: 0. "
                        "Game over. Points: 100.0.")
