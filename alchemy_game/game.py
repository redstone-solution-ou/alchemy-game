"""The rules of the alchemy game of web/index.html, its game generator, its test set and the texts of its harness.

This file is a port of the recipe script and of the game script of the page, with the generator of
tests/web/seeded_random.js. Thus a seed gives the same game here and in Node: newGame(seededRandom(seed), level).
The recipe, the values of a cook and the constants keep the names of the page. This file uses only the standard
library and imports no other module of the package, thus a training loop can use this file alone.
"""
import functools
import math
import numbers
import re

UINT32 = 0xFFFFFFFF
LIQUIDS = [
    {"name": "Cobalt", "color": "#338ced"},
    {"name": "Amber", "color": "#e76624"},
    {"name": "Teal", "color": "#00a888"},
    {"name": "Gold", "color": "#d28e05"},
    {"name": "Rose", "color": "#e24d8b"},
    {"name": "Jade", "color": "#0aac23"},
    {"name": "Violet", "color": "#9887ef"},
    {"name": "Ruby", "color": "#eb6263"},
]
CONTROLS = {
    "parts": {"min": 0, "max": 10, "step": 1},
    "heatUpMinutes": {"min": 0, "max": 60, "step": 1},
    "temperature": {"min": 100, "max": 900, "step": 10},
    "cookMinutes": {"min": 5, "max": 360, "step": 5},
    "coolDownMinutes": {"min": 0, "max": 360, "step": 1},
    "stoneGrams": {"min": 10, "max": 1000, "step": 10},
}
QUALITY_CONTROLS = ["mix", "heatUpMinutes", "temperature", "cookMinutes", "coolDownMinutes", "stoneGrams"]
EASY_CONTROL_COUNT = 3
POT_TYPES = ["maximum", "rising", "doubleDescent"]
STONE_TYPES = ["bestWeight", "heavier", "doubleDescent"]
TEMPERATURE_TYPES = ["bell", "doubleDescent"]
MIN_CONTROL_COUNT = 3
DOWN_TO_ZERO_CHANCE = 1 / 3
WIDTHS = {"mix": 0.45, "heatUpMinutes": 0.35, "temperature": 0.35, "stoneTime": 0.35, "stoneGrams": 0.8,
          "shortCook": 1}
COOL_DOWN_WIDTH_MINUTES = 21
LIQUID_COUNTS = [3, 4, 5]
ABSENT_LIQUID_CHANCE = 0.25
LIQUID_SCORE_RANGE = (1, 10)
BEST_VALUE_MARGIN = 0.1
AT_ONCE_CHANCE = 0.2
CLASSIC_COOL_DOWN_MINUTES = (6, 54)
SHORT_HEAT_UP_MINUTES = (1, 15)
DOWN_TO_ZERO_BEST_COOL_DOWN = (120, 330)
CHEMICAL_RANGE = (30, 60)
STONE_GRAMS_PER_CHEMICAL = 10
MAXIMUM_COOK_MINUTES = {"lowest": 60, "highest": 180, "step": 10}
BEST_SHARE_RANGE = (0.37, 0.85)
SCALE_MINUTES_RANGE = (40, 120)
DOUBLE_DESCENT = {"peakShare": (0.1, 0.4), "dipShare": (0.35, 0.65), "dipLevel": (0.4, 0.6),
                  "lowerLevel": (0.65, 0.85), "startShare": 0.4}
START_COOL_DOWN_MINUTES = 30

MAX_COOKS = 30
PAGE_LEVELS = ["easy", "medium", "hard", "hardcore"]
COMPACT_LEVEL = "hardcore_compact"
LEVELS = [*PAGE_LEVELS, COMPACT_LEVEL]
START_LEVEL = "medium"
NOISE_RANGE = (0.9, 1.1)
HARDCORE_NOISE = 0.15

LEVEL_NAMES = {"easy": "Easy", "medium": "Medium", "hard": "Hard", "hardcore": "Hardcore",
               COMPACT_LEVEL: "Hardcore compact"}
HARDCORE_HINT = ("In a hidden group of 3 controls, only the worst one counts. Each quality has a noise of up to ±15 %, "
                 "smaller near 100 %.")
LEVEL_HINTS = {
    "easy": "3 of the 6 controls change the quality.",
    "medium": "All the controls change the quality.",
    "hard": "As medium, and each quality has a noise of ±10 %.",
    "hardcore": HARDCORE_HINT,
    COMPACT_LEVEL: HARDCORE_HINT,
}
UNITS = {"heatUpMinutes": "min", "temperature": "°C", "cookMinutes": "min", "coolDownMinutes": "min",
         "stoneGrams": "g"}
VALUE_KEYS = list(UNITS)
VALUE_LABELS = {"heatUpMinutes": "Heat-up time", "temperature": "Temperature", "cookMinutes": "Cooking time",
                "coolDownMinutes": "Cool-down time", "stoneGrams": "Weight"}
COOL_DOWN_HINT = "0 = stone out at once"

TEST_GAMES_PER_LEVEL = 30
FIRST_TEST_LEVELS, NEW_TEST_LEVELS = LEVELS[:3], LEVELS[3:]
FIRST_TEST_SEEDS = range(len(FIRST_TEST_LEVELS) * TEST_GAMES_PER_LEVEL)
TEST_SEEDS = range(len(LEVELS) * TEST_GAMES_PER_LEVEL)
NEW_TEST_SEEDS = TEST_SEEDS[len(FIRST_TEST_SEEDS):]
TEST_GAMES = (tuple((FIRST_TEST_LEVELS[seed % len(FIRST_TEST_LEVELS)], seed) for seed in FIRST_TEST_SEEDS)
              + tuple((NEW_TEST_LEVELS[seed % len(NEW_TEST_LEVELS)], seed) for seed in NEW_TEST_SEEDS))

TITLE = "The Magic Stone"
INTRO = ("You mix potion liquids, pick a cooking schedule and a stone, then cook the stone in the potion. "
         "A hidden recipe gives the magic quality of the stone, from 0 % to 100 %. "
         f"After each cook, you get the quality of the stone. The best stone of the {MAX_COOKS} cooks gives "
         "your points.")
REPLY_FORMAT = (f"Reply with one line for each liquid and one line for each of the other {len(VALUE_KEYS)} "
                'controls, in the form "<name>: <value>", with a whole number and no unit. For example:')
REJECTION_RULE = "A reply without a valid value for each line uses its cook, and its quality is 0 %."
MEMORY_MAX_CHARACTERS = 1000
SESSIONS_RULE = ("You play this game in sessions, one session for each cook. Each session starts with this message, "
                 "which ends with your memory. You reply with one cook. The harness then gives the quality of the "
                 "stone, and says that the conversation will be compacted. Your next reply is your memory: the next "
                 "session gets it at the end of this message. Only your memory goes to the next session, thus write in "
                 f"it all that you want to keep. Your memory has at most {MEMORY_MAX_CHARACTERS} characters. The "
                 "harness cuts a longer memory. At the start of the game, your memory is empty.")
COMPACTION_NOTICE = ("This conversation will now be compacted. Your next reply is your memory for the next session, "
                     f"at most {MEMORY_MAX_CHARACTERS} characters.")
MEMORY_HEADING = "Your memory:"
EMPTY_POT = "The pot is empty. Give 1 part or more of a liquid."
REPLY_LINE = re.compile(r"(?P<name>[^:]+?)\s*:\s*(?P<value>.*)")
WHOLE_NUMBER = re.compile(r"(?P<sign>-?)(?P<digits>[0-9]+)")


def seeded_random(seed: int):
    """The generator of tests/web/seeded_random.js (Mulberry32): each call gives the next number from 0 to 1.

    `seededRandom` computes on 32 bits. Thus it uses the seed modulo 2 ** 32 (`seed >>> 0`), and so does this function.
    """
    state = seed & UINT32

    def draw() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & UINT32
        mixed = ((state ^ (state >> 15)) * (1 | state)) & UINT32
        mixed = ((mixed + (((mixed ^ (mixed >> 7)) * (61 | mixed)) & UINT32)) & UINT32) ^ mixed
        return (mixed ^ (mixed >> 14)) / 2 ** 32

    return draw


def js_round(value: float) -> int:
    """Math.round of JavaScript: a half rounds up. The round() of Python rounds a half to the even number."""
    lower = math.floor(value)
    return lower + 1 if value - lower >= 0.5 else lower


def between(random, bounds) -> float:
    low, high = bounds
    return low + (high - low) * random()


def whole_between(random, bounds) -> int:
    low, high = bounds
    return low + math.floor(random() * (high - low + 1))


def step_between(random, control: dict, bounds) -> int:
    low, high = bounds
    first = math.ceil((low - control["min"]) / control["step"])
    last = math.floor((high - control["min"]) / control["step"])
    return control["min"] + control["step"] * whole_between(random, (first, last))


def pick_one(random, items: list):
    return items[math.floor(random() * len(items))]


def shuffled(random, items: list) -> list:
    pool = list(items)
    return [pool.pop(math.floor(random() * len(pool))) for _ in items]


def middle_value(control: dict) -> int:
    return control["min"] + math.floor((control["max"] - control["min"]) / 2 / control["step"]) * control["step"]


def inside_control(random, control: dict) -> int:
    margin = BEST_VALUE_MARGIN * (control["max"] - control["min"])
    return step_between(random, control, (control["min"] + margin, control["max"] - margin))


def liquid_scores(random, count: int) -> list[int]:
    """The best parts of each liquid. An absent liquid has 0 parts, and 2 liquids or more are present."""
    while True:
        scores = [0 if random() < ABSENT_LIQUID_CHANCE else whole_between(random, LIQUID_SCORE_RANGE)
                  for _ in range(count)]
        if sum(score > 0 for score in scores) >= 2:
            return scores


def new_liquids(random) -> list[dict]:
    pool = list(LIQUIDS)
    count = pick_one(random, LIQUID_COUNTS)
    scores = liquid_scores(random, count)
    return [{**pool.pop(math.floor(random() * len(pool))), "score": score} for score in scores]


def new_schedule(random) -> dict:
    if random() < DOWN_TO_ZERO_CHANCE:
        return {"type": "downToZero",
                "heatUpMinutes": step_between(random, CONTROLS["heatUpMinutes"], SHORT_HEAT_UP_MINUTES),
                "temperature": inside_control(random, CONTROLS["temperature"])}
    heat_up = inside_control(random, CONTROLS["heatUpMinutes"])
    temperature = inside_control(random, CONTROLS["temperature"])
    cool_down = (0 if random() < AT_ONCE_CHANCE else
                 step_between(random, CONTROLS["coolDownMinutes"], CLASSIC_COOL_DOWN_MINUTES))
    return {"type": "classic", "heatUpMinutes": heat_up, "temperature": temperature, "coolDownMinutes": cool_down}


def stone_time_key_of(schedule_type: str) -> str:
    return "cookMinutes" if schedule_type == "classic" else "coolDownMinutes"


def new_shape(random) -> dict:
    return {"endHigher": random() < 0.5, "lowerLevel": between(random, DOUBLE_DESCENT["lowerLevel"]),
            "dipLevel": between(random, DOUBLE_DESCENT["dipLevel"]),
            "dipShare": between(random, DOUBLE_DESCENT["dipShare"])}


def new_maximum_pot(random, schedule_type: str) -> dict:
    lowest, highest, step = (MAXIMUM_COOK_MINUTES[key] for key in ("lowest", "highest", "step"))
    max_cook_minutes = lowest + step * math.floor(random() * ((highest - lowest) / step + 1))
    if schedule_type == "classic":
        best_minutes = step_between(random, CONTROLS["cookMinutes"],
                                    [max_cook_minutes * share for share in BEST_SHARE_RANGE])
    else:
        best_minutes = step_between(random, CONTROLS["coolDownMinutes"], DOWN_TO_ZERO_BEST_COOL_DOWN)
    return {"type": "maximum", "maxCookMinutes": max_cook_minutes, "bestMinutes": best_minutes}


def new_pot(random, schedule_type: str) -> dict:
    time = CONTROLS[stone_time_key_of(schedule_type)]
    pot_type = pick_one(random, POT_TYPES)
    if pot_type == "maximum":
        return new_maximum_pot(random, schedule_type)
    reference = step_between(random, time, [time["max"] * share for share in BEST_SHARE_RANGE])
    if pot_type == "rising":
        return {"type": pot_type, "referenceMinutes": reference, "scaleMinutes": between(random, SCALE_MINUTES_RANGE)}
    span = time["max"] - time["min"]
    peak = step_between(random, time, [time["min"] + share * span for share in DOUBLE_DESCENT["peakShare"]])
    return {"type": pot_type, "referenceMinutes": reference, "peakMinutes": peak, "shape": new_shape(random)}


def new_stone(random) -> dict:
    stone_type = pick_one(random, STONE_TYPES)
    return {"type": stone_type, "shape": new_shape(random)} if stone_type == "doubleDescent" else {"type": stone_type}


def new_recipe(random, level: str = START_LEVEL) -> dict:
    """A new hidden recipe: the liquids, the schedule, the chemical, the pot, the stone, and the controls that change
    the quality. The level changes only these controls, thus each level uses the same random numbers."""
    liquids = new_liquids(random)
    schedule = new_schedule(random)
    chemical = whole_between(random, CHEMICAL_RANGE)
    pot = new_pot(random, schedule["type"])
    stone = new_stone(random)
    easy_controls = shuffled(random, QUALITY_CONTROLS)[:EASY_CONTROL_COUNT]
    return {"liquids": liquids, "schedule": schedule, "chemical": chemical, "pot": pot, "stone": stone,
            "activeControls": easy_controls if level == "easy" else list(QUALITY_CONTROLS)}


def new_temperature(random) -> dict:
    temperature_type = pick_one(random, TEMPERATURE_TYPES)
    if temperature_type == "doubleDescent":
        return {"type": temperature_type, "shape": new_shape(random)}
    return {"type": temperature_type}


def new_hardcore_values(random) -> dict:
    """The hidden values that only Hardcore uses: the law of the temperature, and the group of 3 controls of the min."""
    temperature = new_temperature(random)
    min_controls = shuffled(random, QUALITY_CONTROLS)[:MIN_CONTROL_COUNT]
    return {"temperature": temperature, "minControls": min_controls}


def types(recipe: dict) -> dict:
    """The 3 hidden types of a recipe."""
    return {"pot": recipe["pot"]["type"], "stone": recipe["stone"]["type"], "schedule": recipe["schedule"]["type"]}


def control_of(recipe: dict, key: str) -> dict:
    """The range and the step of a control in this game. The cooking time of a pot of the type Maximum stops at
    the maximum of the pot."""
    if key == "cookMinutes" and recipe["pot"]["type"] == "maximum":
        return {**CONTROLS["cookMinutes"], "max": recipe["pot"]["maxCookMinutes"]}
    return CONTROLS[key]


def stone_time_key(recipe: dict) -> str:
    """The time that the laws of the pot and of the weight use: the cooking time, or the cool-down time of a
    schedule of the type down to zero."""
    return stone_time_key_of(recipe["schedule"]["type"])


def stone_time_control(recipe: dict) -> dict:
    return control_of(recipe, stone_time_key(recipe))


def bell(distance: float) -> float:
    return math.exp(-0.5 * distance * distance)


def diminishing_return(amount: float) -> float:
    return 1 - 1 / (1 + amount) ** 2


def curve(points: list, x: float) -> float:
    """The value at x of a smooth line through the points: a cosine between 2 points, flat out of the points."""
    index = next((i for i, (place, _) in enumerate(points) if place >= x), -1)
    if index <= 0:
        return points[index][1]
    (x0, v0), (x1, v1) = points[index - 1], points[index]
    t = (1 - math.cos(math.pi * (x - x0) / (x1 - x0))) / 2
    return v0 * (1 - t) + v1 * t


def shape_points(shape: dict, control: dict, peak_at: float) -> list:
    peak_level = shape["lowerLevel"] if shape["endHigher"] else 1
    end_level = 1 if shape["endHigher"] else shape["lowerLevel"]
    dip_steps = js_round((peak_at + shape["dipShare"] * (control["max"] - peak_at) - control["min"]) / control["step"])
    dip_at = control["min"] + control["step"] * dip_steps
    return [(control["min"], DOUBLE_DESCENT["startShare"] * peak_level), (peak_at, peak_level),
            (dip_at, shape["dipLevel"]), (control["max"], end_level)]


def weight_peak_grams(recipe: dict) -> int:
    return STONE_GRAMS_PER_CHEMICAL * recipe["chemical"]


def has_double_descent_temperature(recipe: dict) -> bool:
    return "temperature" in recipe and recipe["temperature"]["type"] == "doubleDescent"


def temperature_law(recipe: dict, temperature: float) -> float:
    """The factor of the temperature: a bell around the best temperature of the schedule, or in Hardcore a double
    descent with its first peak at this temperature."""
    if has_double_descent_temperature(recipe):
        best = recipe["schedule"]["temperature"]
        return curve(shape_points(recipe["temperature"]["shape"], CONTROLS["temperature"], best), temperature)
    return closeness(temperature, recipe["schedule"]["temperature"], "temperature")


def best_temperature(recipe: dict) -> int:
    if has_double_descent_temperature(recipe) and recipe["temperature"]["shape"]["endHigher"]:
        return CONTROLS["temperature"]["max"]
    return recipe["schedule"]["temperature"]


def time_law(recipe: dict, minutes: float) -> float:
    pot, control = recipe["pot"], stone_time_control(recipe)
    if pot["type"] == "maximum":
        return bell((minutes - pot["bestMinutes"]) / (control["max"] - control["min"]) / WIDTHS["stoneTime"])
    if pot["type"] == "rising":
        return diminishing_return(minutes / pot["scaleMinutes"]) / diminishing_return(
            control["max"] / pot["scaleMinutes"])
    return curve(shape_points(pot["shape"], control, pot["peakMinutes"]), minutes)


def reference_minutes(recipe: dict) -> int:
    pot = recipe["pot"]
    return pot["bestMinutes"] if pot["type"] == "maximum" else pot["referenceMinutes"]


def best_stone_grams(recipe: dict, minutes: float) -> int:
    """The best weight of a stone of the type Best weight for a time, on the steps of the weight."""
    control = CONTROLS["stoneGrams"]
    steps = js_round(weight_peak_grams(recipe) * math.sqrt(minutes / reference_minutes(recipe)) / control["step"])
    return min(max(control["step"] * steps, control["min"]), control["max"])


def weight_return(recipe: dict, grams: float) -> float:
    return diminishing_return(grams / weight_peak_grams(recipe))


def weight_law(recipe: dict, grams: float, minutes: float) -> float:
    stone = recipe["stone"]
    if stone["type"] == "bestWeight":
        return bell(math.log(grams / best_stone_grams(recipe, minutes)) / WIDTHS["stoneGrams"])
    if stone["type"] == "heavier":
        return weight_return(recipe, grams) / weight_return(recipe, CONTROLS["stoneGrams"]["max"])
    return curve(shape_points(stone["shape"], CONTROLS["stoneGrams"], weight_peak_grams(recipe)), grams)


def short_cook_law(recipe: dict, minutes: float) -> float:
    control = control_of(recipe, "cookMinutes")
    return bell((minutes - control["min"]) / (control["max"] - control["min"]) / WIDTHS["shortCook"])


def proportions(parts: list) -> list:
    total = sum(parts)
    return [part / total if total > 0 else 0 for part in parts]


def mix_distance(recipe: dict, parts: list) -> float:
    best = proportions([liquid["score"] for liquid in recipe["liquids"]])
    distance = 0
    for share, best_share in zip(proportions(parts), best):
        distance += abs(share - best_share)
    return distance / 2


def mix_factor(recipe: dict, parts: list) -> float:
    return bell(mix_distance(recipe, parts) / WIDTHS["mix"]) if any(part > 0 for part in parts) else 0


def closeness(value: float, best: float, key: str) -> float:
    control = CONTROLS[key]
    return bell((value - best) / (control["max"] - control["min"]) / WIDTHS[key])


def best_stone_minutes(recipe: dict) -> int:
    pot = recipe["pot"]
    if pot["type"] == "maximum":
        return pot["bestMinutes"]
    if pot["type"] == "doubleDescent" and not pot["shape"]["endHigher"]:
        return pot["peakMinutes"]
    return stone_time_control(recipe)["max"]


def best_grams_at(recipe: dict, minutes: float) -> int:
    """The best weight for a time."""
    stone = recipe["stone"]
    if stone["type"] == "bestWeight":
        return best_stone_grams(recipe, minutes)
    if stone["type"] == "doubleDescent" and not stone["shape"]["endHigher"]:
        return weight_peak_grams(recipe)
    return CONTROLS["stoneGrams"]["max"]


def best_choice(recipe: dict) -> dict:
    """The values of the best possible stone: its quality is 100 %."""
    schedule, stone_minutes = recipe["schedule"], best_stone_minutes(recipe)
    classic = schedule["type"] == "classic"
    return {"parts": [liquid["score"] for liquid in recipe["liquids"]], "heatUpMinutes": schedule["heatUpMinutes"],
            "temperature": best_temperature(recipe),
            "cookMinutes": stone_minutes if classic else CONTROLS["cookMinutes"]["min"],
            "coolDownMinutes": schedule["coolDownMinutes"] if classic else stone_minutes,
            "stoneGrams": best_grams_at(recipe, stone_minutes)}


def start_choice(recipe: dict) -> dict:
    """The values at the start of the page: the middle value of each control, and a cool-down time of 30 min."""
    return {"parts": [middle_value(CONTROLS["parts"]) for _ in recipe["liquids"]],
            "heatUpMinutes": middle_value(CONTROLS["heatUpMinutes"]),
            "temperature": middle_value(CONTROLS["temperature"]),
            "cookMinutes": middle_value(control_of(recipe, "cookMinutes")),
            "coolDownMinutes": START_COOL_DOWN_MINUTES, "stoneGrams": middle_value(CONTROLS["stoneGrams"])}


def pinned_choice(recipe: dict, choice: dict) -> dict:
    """In an easy game, each control that does not change the quality gets its best value."""
    active, best, pinned = recipe["activeControls"], best_choice(recipe), {**choice}
    if "mix" not in active:
        pinned["parts"] = best["parts"]
    for key in ("heatUpMinutes", "temperature", "cookMinutes", "coolDownMinutes"):
        if key not in active:
            pinned[key] = best[key]
    if "stoneGrams" not in active:
        pinned["stoneGrams"] = best_grams_at(recipe, pinned[stone_time_key(recipe)])
    return pinned


def factors(recipe: dict, choice: dict) -> dict:
    schedule = recipe["schedule"]
    classic = schedule["type"] == "classic"
    cool_down = choice["coolDownMinutes"]
    return {
        "mix": mix_factor(recipe, choice["parts"]),
        "heatUpMinutes": closeness(choice["heatUpMinutes"], schedule["heatUpMinutes"], "heatUpMinutes"),
        "temperature": temperature_law(recipe, choice["temperature"]),
        "cookMinutes": (time_law if classic else short_cook_law)(recipe, choice["cookMinutes"]),
        "coolDownMinutes": (bell((cool_down - schedule["coolDownMinutes"]) / COOL_DOWN_WIDTH_MINUTES) if classic
                            else time_law(recipe, cool_down)),
        "stoneGrams": weight_law(recipe, choice["stoneGrams"], choice[stone_time_key(recipe)]),
    }


def stone_quality(recipe: dict, choice: dict) -> float:
    """The magic quality of a stone, from 0 to 1, with no noise: the product of the factors of the 6 controls. In
    Hardcore, the min of the factors of the group of 3 controls, times the product of the 3 other factors."""
    values = factors(recipe, pinned_choice(recipe, choice))
    group = recipe.get("minControls", [])
    quality = min(values[key] for key in group) if group else 1
    for key in QUALITY_CONTROLS:
        if key not in group:
            quality *= values[key]
    return quality


def page_level(level: str) -> str:
    """The level of the page with the rules of a level: Hardcore compact has the rules of Hardcore."""
    return "hardcore" if level == COMPACT_LEVEL else level


def noise_of(level: str, draws: list[float]) -> list[float] | None:
    """The noise of each cook: in hard a factor from 0.9 to 1.1, in Hardcore a share from -1 to 1 (see noisy_quality),
    else None."""
    if level == "hard":
        return [NOISE_RANGE[0] + (NOISE_RANGE[1] - NOISE_RANGE[0]) * draw for draw in draws]
    return [2 * draw - 1 for draw in draws] if level == "hardcore" else None


def new_game(random, level: str = START_LEVEL) -> dict:
    """A new game: a hidden recipe and the noise of each cook. Each level uses the same random numbers. The law of the
    temperature and the group of Hardcore come after the random numbers of the other levels. Only a Hardcore game keeps
    them, and only a hard or Hardcore game keeps its noise."""
    if level not in LEVELS:
        raise ValueError(f"The level must be {', '.join(LEVELS)}, not {level}.")
    rules = page_level(level)
    recipe = new_recipe(random, rules)
    draws = [random() for _ in range(MAX_COOKS)]
    hardcore = new_hardcore_values(random)
    return {"level": level, "recipe": {**recipe, **hardcore} if rules == "hardcore" else recipe,
            "noise": noise_of(rules, draws), "cooks": []}


def noisy_quality(state: dict, exact: float) -> float:
    """The quality of the next cook with its noise. In hard, the noise multiplies the quality, to at most 1. In
    Hardcore, the factor is 1 + a * share, with a the smaller of 0.15 and 1 - the exact quality: thus only the exact
    best values give 1."""
    if state["noise"] is None:
        return exact
    noise = state["noise"][len(state["cooks"])]
    if page_level(state["level"]) == "hardcore":
        return exact * (1 + min(HARDCORE_NOISE, 1 - exact) * noise)
    return min(1, exact * noise)


def game_of_seed(seed: int, level: str) -> dict:
    """The game of a seed in a level: newGame(seededRandom(seed), level) of the page."""
    return new_game(seeded_random(seed), level)


def base_recipe(recipe: dict) -> dict:
    """The recipe without the keys that only the level sets: `activeControls`, and the law of the temperature and the
    group of Hardcore. A seed gives it in each level."""
    return {key: value for key, value in recipe.items() if key not in ("activeControls", "temperature", "minControls")}


@functools.cache
def recipes_of_test_set() -> tuple[dict, ...]:
    """The base recipes of the games of the test set."""
    return tuple(base_recipe(game_of_seed(seed, level)["recipe"]) for level, seed in TEST_GAMES)


def training_game(seed: int, level: str) -> dict:
    """The game of a seed in a level, for the RL training.

    A seed gives the same recipe in each level. Thus this function refuses each seed of the test set, in each
    level. `seeded_random` uses the seed modulo 2 ** 32, thus a seed must also be from 0 to 2 ** 32 - 1. 2 seeds can
    give the same game (README.md). Thus the function also refuses each seed with the recipe of a game of
    the test set.
    """
    if not isinstance(seed, numbers.Integral) or not 0 <= seed <= UINT32 or seed in TEST_SEEDS:
        raise ValueError(f"A training game needs a seed from 0 to {UINT32} that is not a seed of the test set "
                         f"({TEST_SEEDS.start} to {TEST_SEEDS.stop - 1}), not {seed}.")
    state = game_of_seed(int(seed), level)
    if base_recipe(state["recipe"]) in recipes_of_test_set():
        raise ValueError(f"The seed {seed} gives the recipe of a game of the test set.")
    return state


def cooks_left(state: dict) -> int:
    return MAX_COOKS - len(state["cooks"])


def is_over(state: dict) -> bool:
    return cooks_left(state) <= 0


def reply_fields(recipe: dict) -> list[tuple[str, str, dict]]:
    """The name, the unit and the control of each line of a reply: each liquid, then the 5 other controls."""
    liquids = [(liquid["name"], "parts", CONTROLS["parts"]) for liquid in recipe["liquids"]]
    return liquids + [(VALUE_LABELS[key], UNITS[key], control_of(recipe, key)) for key in VALUE_KEYS]


def reply_text(recipe: dict, choice: dict) -> str:
    """The values of a cook in the reply format: one line "<name>: <value>" for each line of a reply."""
    values = [*choice["parts"], *(choice[key] for key in VALUE_KEYS)]
    return "\n".join(f"{name}: {value}" for (name, _, _), value in zip(reply_fields(recipe), values))


def is_whole(value) -> bool:
    return isinstance(value, numbers.Integral) and not isinstance(value, bool)


def range_problem(field: tuple, value) -> str:
    name, unit, control = field
    return f"{name} must be from {control['min']} to {control['max']} {unit}, not {value}."


def value_problem(field: tuple, value) -> str | None:
    """The problem of a value: not a whole number, out of the range of its control, or off its steps."""
    name, unit, control = field
    if not is_whole(value):
        return f"The value of {name} must be a whole number with no unit."
    if not control["min"] <= value <= control["max"]:
        return range_problem(field, value)
    if (value - control["min"]) % control["step"]:
        return f"{name} must be a multiple of {control['step']} {unit}, not {value}."
    return None


def pot_problems(parts: list) -> list[str]:
    """An empty pot, when each part is a whole number."""
    return [EMPTY_POT] if all(is_whole(part) for part in parts) and not any(part > 0 for part in parts) else []


def choice_problems(recipe: dict, choice: dict) -> list[str]:
    """The problems of the values of a cook. The page cannot cook a value off its steps, nor an empty pot."""
    if len(choice["parts"]) != len(recipe["liquids"]):
        return [f"The mix needs {len(recipe['liquids'])} parts."]
    values = [*choice["parts"], *(choice[key] for key in VALUE_KEYS)]
    problems = [value_problem(field, value) for field, value in zip(reply_fields(recipe), values)]
    return [problem for problem in problems if problem] + pot_problems(choice["parts"])


def reply_lines(text: str) -> dict[str, list[str]]:
    """The value texts of each name of the lines "<name>: <value>" of a reply. The keys are the names in lower case."""
    found = {}
    for line in text.splitlines():
        match = REPLY_LINE.fullmatch(line.strip())
        if match:
            found.setdefault(match["name"].casefold(), []).append(match["value"])
    return found


def read_value(field: tuple, texts: list[str]) -> tuple[int | None, str | None]:
    """The value of the lines of one field, or the problem of these lines. The leading zeros do not count. A value
    with more digits than the limit of int() (4300 by default) is out of the range of its control."""
    name = field[0]
    if len(texts) != 1:
        return None, (f"{name} has {len(texts)} values." if texts else f'No line "{name}: <value>".')
    number = WHOLE_NUMBER.fullmatch(texts[0])
    if not number:
        return None, f"The value of {name} must be a whole number with no unit."
    significant = number["sign"] + (number["digits"].lstrip("0") or "0")
    try:
        return int(significant), None
    except ValueError:
        return None, range_problem(field, significant)


def parse_reply(recipe: dict, text: str) -> tuple[dict | None, list[str]]:
    """The values of a cook from the lines "<name>: <value>" of a reply. The other lines do not count.

    return: (the values, []) for a valid reply, else (None, the problems of the reply)
    """
    found, fields, count = reply_lines(text), reply_fields(recipe), len(recipe["liquids"])
    read = [read_value(field, found.get(field[0].casefold(), [])) for field in fields]
    values = [value for value, _ in read]
    problems = [problem or value_problem(field, value) for field, (value, problem) in zip(fields, read)]
    problems = [problem for problem in problems if problem] + pot_problems(values[:count])
    if problems:
        return None, problems
    return {"parts": values[:count], **dict(zip(VALUE_KEYS, values[count:]))}, []


def check_not_over(state: dict) -> None:
    if is_over(state):
        raise ValueError(f"A game has at most {MAX_COOKS} cooks.")


def cook(state: dict, choice: dict) -> dict:
    """The game after a cook of the values of a choice, with the noise of the cook (noisy_quality). A value off its
    steps or an empty pot raises ValueError, as a cook after the last."""
    check_not_over(state)
    problems = choice_problems(state["recipe"], choice)
    if problems:
        raise ValueError(" ".join(problems))
    quality = noisy_quality(state, stone_quality(state["recipe"], choice))
    stone = {"choice": {**choice, "parts": list(choice["parts"])}, "quality": quality, "problems": []}
    return {**state, "cooks": [*state["cooks"], stone]}


def rejected_cook(state: dict, problems: list[str]) -> dict:
    """The game after a rejected reply: the reply uses its cook, and its quality is 0."""
    check_not_over(state)
    stone = {"choice": None, "quality": 0.0, "problems": problems}
    return {**state, "cooks": [*state["cooks"], stone]}


def points_text(quality: float) -> str:
    """The points of a quality as the page shows them: rounded down to a step of 0.1."""
    return f"{math.floor(quality * 1000 + 1e-9) / 10:.1f}"


def percent_text(quality: float) -> str:
    """The quality as the page shows it, for example "41.2 %"."""
    return f"{points_text(quality)} %"


def goal_text(state: dict) -> str:
    """The goal line of the page."""
    return f"{LEVEL_NAMES[state['level']]} game. Find the hidden recipe in {MAX_COOKS} cooks."


def control_lines(recipe: dict) -> list[str]:
    """One line for each of the 6 controls, with its unit, its range and its step in this game."""
    parts, names = CONTROLS["parts"], [liquid["name"] for liquid in recipe["liquids"]]
    mix = (f"- Mix: {parts['min']} to {parts['max']} parts of each liquid, step {parts['step']}. "
           f"The liquids are {', '.join(names[:-1])} and {names[-1]}. The pot must have 1 part or more.")
    return [mix] + [value_line(recipe, key) for key in VALUE_KEYS]


def value_line(recipe: dict, key: str) -> str:
    control = control_of(recipe, key)
    note = f" ({COOL_DOWN_HINT})" if key == "coolDownMinutes" else ""
    return f"- {VALUE_LABELS[key]}: {control['min']} to {control['max']} {UNITS[key]}, step {control['step']}{note}"


def build_prompt(state: dict) -> str:
    """The first message: what the page shows, the cooks left and the reply format. It does not give the recipe,
    its types or their laws. The example of the reply format gives the start values of the page. In Hardcore compact,
    the rule of the sessions takes the place of the cooks left: this prompt gives no state of the game."""
    recipe, compact = state["recipe"], state["level"] == COMPACT_LEVEL
    sessions = [SESSIONS_RULE, ""] if compact else []
    cooks = [] if compact else [f"Cooks left: {cooks_left(state)}", ""]
    return "\n".join([TITLE, "", goal_text(state), LEVEL_HINTS[state["level"]], "", INTRO, "", *sessions,
                      f"The {len(QUALITY_CONTROLS)} controls:", *control_lines(recipe), "", *cooks,
                      REPLY_FORMAT, reply_text(recipe, start_choice(recipe)), REJECTION_RULE])


def session_prompt(state: dict, memory: str) -> str:
    """The first message of a session of Hardcore compact: the prompt, then the memory of the last session."""
    return "\n".join([build_prompt(state), "", MEMORY_HEADING, memory])


def cut_memory(text: str) -> str:
    """The memory for the next session: the memory reply, cut at 1000 characters."""
    return text[:MEMORY_MAX_CHARACTERS]


def game_over_text(state: dict) -> str:
    """The result line of the page after the last cook: the points of the best stone."""
    return f"Game over. Points: {points_text(max(stone['quality'] for stone in state['cooks']))}"


def feedback_text(state: dict) -> str:
    """The message after a cook: the quality as the page shows it, the problems of a rejected reply, and the cooks
    left. After the last cook, it also gives the result line of the page. Before the last cook of Hardcore compact, it
    also says that the conversation will be compacted."""
    stone = state["cooks"][-1]
    rejection = f" The reply is rejected. {' '.join(stone['problems'])}" if stone["problems"] else ""
    return (f"Stone {len(state['cooks'])}: {percent_text(stone['quality'])}.{rejection} "
            f"Cooks left: {cooks_left(state)}.{next_step_text(state)}")


def next_step_text(state: dict) -> str:
    """The end of the message after a cook: the result line after the last cook, else in Hardcore compact the
    compaction notice."""
    if is_over(state):
        return f" {game_over_text(state)}."
    return f" {COMPACTION_NOTICE}" if state["level"] == COMPACT_LEVEL else ""


def play_cook(state: dict, text: str) -> tuple[dict, str]:
    """The game after the cook of one reply, and the feedback text. A rejected reply uses its cook."""
    choice, problems = parse_reply(state["recipe"], text)
    state = cook(state, choice) if choice is not None else rejected_cook(state, problems)
    return state, feedback_text(state)
