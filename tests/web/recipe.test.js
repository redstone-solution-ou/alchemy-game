'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Recipe, Game } = require('./page_scripts.js');
const { seededRandom } = require('./seeded_random.js');

const GAMES = 3000;
const HARDCORE_GAMES = 4000;
const HARDCORE_GROUP_SIZE = 3;
const TEMPERATURE_END = 900;
const POT_TYPES = ['maximum', 'rising', 'doubleDescent'];
const STONE_TYPES = ['bestWeight', 'heavier', 'doubleDescent'];
const SCHEDULE_TYPES = ['classic', 'downToZero'];
const COMBINATIONS = POT_TYPES.flatMap((pot) => STONE_TYPES.flatMap((stone) => SCHEDULE_TYPES.map((schedule) => ({ pot, stone, schedule }))));
const QUALITY_CONTROLS = ['mix', 'heatUpMinutes', 'temperature', 'cookMinutes', 'coolDownMinutes', 'stoneGrams'];
const VALUE_KEYS = ['heatUpMinutes', 'temperature', 'cookMinutes', 'coolDownMinutes', 'stoneGrams'];
const END_MINUTES = 360;
const made = new Map();

function recipes(count = GAMES, seed = 1, level = 'medium') {
  const key = `${count} ${seed} ${level}`;
  if (!made.has(key)) {
    const random = seededRandom(seed);
    made.set(key, Array.from({ length: count }, () => Recipe.newRecipe(random, level)));
  }
  return made.get(key);
}

function hardcoreRecipes(count = HARDCORE_GAMES, seed = 40) {
  const key = `hardcore ${count} ${seed}`;
  if (!made.has(key)) {
    const random = seededRandom(seed);
    made.set(key, Array.from({ length: count }, () => Game.newGame(random, 'hardcore').recipe));
  }
  return made.get(key);
}

function ofTemperature(type, all = hardcoreRecipes()) {
  return all.filter((recipe) => recipe.temperature.type === type);
}

function temperatureFactors(recipe) {
  return stepValues(Recipe.CONTROLS.temperature).map((temperature) => Recipe.temperatureLaw(recipe, temperature));
}

function farValue(recipe, key, best) {
  if (key === 'mix') {
    const parts = Recipe.bestChoice(recipe).parts;
    const top = parts.indexOf(Math.max(...parts));
    return recipe.liquids.map((_, index) => (index === top ? 0 : Recipe.CONTROLS.parts.max));
  }
  const control = Recipe.controlOf(recipe, key);
  return best[key] - control.min > control.max - best[key] ? control.min : control.max;
}

function withFar(recipe, keys) {
  const best = Recipe.bestChoice(recipe);
  const far = { ...best };
  for (const key of keys) {
    far[key === 'mix' ? 'parts' : key] = farValue(recipe, key, best);
  }
  return far;
}

function notStoneTime(recipe) {
  return (key) => key !== Recipe.stoneTimeKey(recipe);
}

function hasTypes(recipe, wanted) {
  const types = Recipe.types(recipe);
  return Object.entries(wanted).every(([key, value]) => types[key] === value);
}

function ofTypes(wanted, all = recipes()) {
  return all.filter((recipe) => hasTypes(recipe, wanted));
}

function onSteps(control, value) {
  return Number.isInteger((value - control.min) / control.step) && value >= control.min && value <= control.max;
}

function stepValues(control) {
  return Array.from({ length: Math.round((control.max - control.min) / control.step) + 1 }, (_, index) => control.min + index * control.step);
}

function strictlyDecreasing(values) {
  return values.every((value, index) => index === 0 || value < values[index - 1]);
}

function strictlyIncreasing(values) {
  return values.every((value, index) => index === 0 || value > values[index - 1]);
}

function gains(values) {
  return values.slice(1).map((value, index) => value - values[index]);
}

function steps(from, to, count) {
  return Array.from({ length: count + 1 }, (_, index) => from + ((to - from) * index) / count);
}

function assertSpread(values, [low, high], label) {
  const range = high - low;
  assert.ok(Math.min(...values) < low + 0.15 * range, `${label}: the lowest value is ${Math.min(...values)}`);
  assert.ok(Math.max(...values) > high - 0.15 * range, `${label}: the highest value is ${Math.max(...values)}`);
}

function stoneTimeControl(recipe) {
  return Recipe.controlOf(recipe, Recipe.stoneTimeKey(recipe));
}

function bestAt(recipe, minutes) {
  const best = Recipe.bestChoice(recipe);
  const stoneGrams = Recipe.types(recipe).stone === 'bestWeight' ? Recipe.bestStoneGrams(recipe, minutes) : best.stoneGrams;
  return { ...best, [Recipe.stoneTimeKey(recipe)]: minutes, stoneGrams };
}

function timeQualities(recipe) {
  return stepValues(stoneTimeControl(recipe)).map((minutes) => Recipe.stoneQuality(recipe, bestAt(recipe, minutes)));
}

function weightQualities(recipe) {
  const best = Recipe.bestChoice(recipe);
  return stepValues(Recipe.CONTROLS.stoneGrams).map((stoneGrams) => Recipe.stoneQuality(recipe, { ...best, stoneGrams }));
}

function runs(values) {
  const signs = gains(values).map(Math.sign);
  const found = [];
  signs.forEach((sign, index) => {
    if (found.length > 0 && found.at(-1).sign === sign) {
      found.at(-1).end = index + 1;
    } else {
      found.push({ sign, end: index + 1 });
    }
  });
  return found;
}

function doubleDescentShape(values) {
  const found = runs(values);
  assert.deepEqual(found.map((run) => run.sign), [1, -1, 1], 'the quality does not rise to one peak, fall into one dip and rise again');
  const [peak, dip] = [found[0].end, found[1].end];
  return { peak, dip, peakLevel: values[peak], dipLevel: values[dip], endLevel: values.at(-1) };
}

function assertDoubleDescentLevels(shape, label) {
  const [best, lower] = [Math.max(shape.peakLevel, shape.endLevel), Math.min(shape.peakLevel, shape.endLevel)];
  assert.equal(best, 1, `${label}: the best of the first peak and the end level is ${best}, not 100 %`);
  assert.ok(lower >= 0.65 && lower <= 0.85, `${label}: the lower of the first peak and the end level is ${lower}`);
  assert.ok(shape.dipLevel >= 0.4 && shape.dipLevel <= 0.6, `${label}: the dip is ${shape.dipLevel}`);
}

function variations(recipe, start, key) {
  if (key === 'mix') {
    const count = recipe.liquids.length;
    return [
      Recipe.bestChoice(recipe).parts,
      Array.from({ length: count }, (_, index) => (index === 0 ? 10 : 0)),
      Array.from({ length: count }, (_, index) => (index === count - 1 ? 10 : 0)),
      Array.from({ length: count }, (_, index) => index + 1),
    ].map((parts) => ({ ...start, parts }));
  }
  const control = Recipe.controlOf(recipe, key);
  return [control.min, control.min + control.step, Recipe.middleValue(control), control.max - control.step, control.max].map((value) => ({ ...start, [key]: value }));
}

function changingControls(recipe, start = Recipe.startChoice(recipe)) {
  const quality = Recipe.stoneQuality(recipe, start);
  return QUALITY_CONTROLS.filter((key) => variations(recipe, start, key).some((choice) => Recipe.stoneQuality(recipe, choice) !== quality));
}

function randomChoice(recipe, random) {
  const pick = (control) => control.min + control.step * Math.floor(random() * ((control.max - control.min) / control.step + 1));
  const parts = recipe.liquids.map(() => pick(Recipe.CONTROLS.parts));
  parts[0] = Math.max(parts[0], 1);
  return { parts, ...Object.fromEntries(VALUE_KEYS.map((key) => [key, pick(Recipe.controlOf(recipe, key))])) };
}

test('each game has 3, 4 or 5 liquids, and each count occurs', () => {
  const counts = new Set(recipes().map((recipe) => recipe.liquids.length));
  assert.deepEqual([...counts].sort(), [3, 4, 5]);
});

test('the liquids of a game have different colors and names, picked at random', () => {
  const all = recipes();
  assert.ok(new Set(all.flatMap((recipe) => recipe.liquids.map((liquid) => liquid.color))).size > 5);
  for (const recipe of all) {
    assert.equal(new Set(recipe.liquids.map((liquid) => liquid.color)).size, recipe.liquids.length);
    assert.equal(new Set(recipe.liquids.map((liquid) => liquid.name)).size, recipe.liquids.length);
  }
});

test('each liquid has a hidden score: its whole parts in the best mix, from 0 to 10, and the best mix holds more than one liquid', () => {
  const all = recipes();
  for (const recipe of all) {
    for (const liquid of recipe.liquids) {
      assert.ok(onSteps(Recipe.CONTROLS.parts, liquid.score), `score ${liquid.score}`);
    }
    assert.ok(recipe.liquids.filter((liquid) => liquid.score > 0).length >= 2);
    assert.deepEqual(Recipe.bestChoice(recipe).parts, recipe.liquids.map((liquid) => liquid.score));
  }
  assertSpread(all.flatMap((recipe) => recipe.liquids.map((liquid) => liquid.score)), [0, 10], 'liquid scores');
});

test('some games have a liquid that the best mix does not hold, and a proportion of 0 is the best for it', () => {
  const recipe = recipes().find((item) => item.liquids.some((liquid) => liquid.score === 0));
  assert.ok(recipe);
  const zeroIndex = recipe.liquids.findIndex((liquid) => liquid.score === 0);
  const parts = Recipe.bestChoice(recipe).parts;
  assert.equal(Recipe.mixFactor(recipe, parts), 1);
  const withSome = parts.map((part, index) => (index === zeroIndex ? 0.2 : part));
  assert.ok(Recipe.mixFactor(recipe, withSome) < 1);
});

test('only the best proportions give the best mix, and the amount of each part does not matter', () => {
  const random = seededRandom(3);
  for (const recipe of recipes().slice(0, 200)) {
    const parts = Recipe.bestChoice(recipe).parts;
    assert.equal(Recipe.mixFactor(recipe, parts), 1);
    assert.equal(Recipe.mixFactor(recipe, parts.map((part) => part * 7)), 1);
    const other = parts.map(() => Math.floor(random() * 11));
    if (other.some((part) => part > 0) && Recipe.mixDistance(recipe, other) > 1e-9) {
      assert.ok(Recipe.mixFactor(recipe, other) < 1);
    }
  }
});

test('a mix far from the best mix gives a lower quality', () => {
  const random = seededRandom(4);
  for (const recipe of recipes().slice(0, 200)) {
    const best = Recipe.proportions(Recipe.bestChoice(recipe).parts);
    const far = Recipe.proportions(best.map(() => random() + 0.01));
    const line = steps(0, 1, 10).map((weight) => best.map((share, index) => share + weight * (far[index] - share)));
    assert.ok(strictlyDecreasing(line.map((parts) => Recipe.mixFactor(recipe, parts))));
  }
});

test('an empty pot gives no magic', () => {
  const recipe = recipes()[0];
  assert.equal(Recipe.mixFactor(recipe, recipe.liquids.map(() => 0)), 0);
});

test('each game picks its pot type, its stone type and its schedule type at random: each pot type and each stone type in 1 game of 3, and the down-to-zero schedule in 1 game of 3', () => {
  const all = recipes();
  const share = (key, value) => all.filter((recipe) => Recipe.types(recipe)[key] === value).length / all.length;
  assert.deepEqual(new Set(all.map((recipe) => Recipe.types(recipe).pot)), new Set(POT_TYPES));
  assert.deepEqual(new Set(all.map((recipe) => Recipe.types(recipe).stone)), new Set(STONE_TYPES));
  assert.deepEqual(new Set(all.map((recipe) => Recipe.types(recipe).schedule)), new Set(SCHEDULE_TYPES));
  for (const pot of POT_TYPES) {
    assert.ok(Math.abs(share('pot', pot) - 1 / 3) < 0.03, `pot ${pot}: ${share('pot', pot)}`);
  }
  for (const stone of STONE_TYPES) {
    assert.ok(Math.abs(share('stone', stone) - 1 / 3) < 0.03, `stone ${stone}: ${share('stone', stone)}`);
  }
  assert.ok(Math.abs(share('schedule', 'downToZero') - 1 / 3) < 0.03, `down to zero: ${share('schedule', 'downToZero')}`);
});

test('the 3 types are independent: each of the 18 combinations occurs, approximately as frequently as the product of the 3 chances', () => {
  const all = recipes(9000, 2);
  for (const combination of COMBINATIONS) {
    const expected = all.length * (1 / 9) * (combination.schedule === 'classic' ? 2 / 3 : 1 / 3);
    const count = ofTypes(combination, all).length;
    assert.ok(Math.abs(count - expected) < 0.25 * expected, `${JSON.stringify(combination)}: ${count} games, not approximately ${Math.round(expected)}`);
  }
});

test('the cooking time goes from 5 to 360 min in steps of 5 min, and the cool-down time from 0 to 360 min (6 h) in steps of 1 min', () => {
  assert.deepEqual(Recipe.CONTROLS.cookMinutes, { min: 5, max: END_MINUTES, step: 5 });
  assert.deepEqual(Recipe.CONTROLS.coolDownMinutes, { min: 0, max: END_MINUTES, step: 1 });
});

test('each game makes a hidden best temperature at random, on the steps and inside the control', () => {
  const temperatures = recipes().map((recipe) => Recipe.bestChoice(recipe).temperature);
  const control = Recipe.CONTROLS.temperature;
  for (const temperature of temperatures) {
    assert.ok(onSteps(control, temperature) && temperature > control.min && temperature < control.max, `${temperature} °C`);
  }
  assertSpread(temperatures, [control.min, control.max], 'best temperatures');
  assert.ok(new Set(temperatures).size > 50);
});

test('the classic schedule: the hidden best heat-up time is random, on the steps and inside the control, and the best cool-down time is 0 min or from 6 to 54 min', () => {
  const classic = ofTypes({ schedule: 'classic' });
  const heatUp = Recipe.CONTROLS.heatUpMinutes;
  for (const recipe of classic) {
    const best = Recipe.bestChoice(recipe);
    assert.equal(Recipe.stoneTimeKey(recipe), 'cookMinutes');
    assert.ok(onSteps(heatUp, best.heatUpMinutes) && best.heatUpMinutes > heatUp.min && best.heatUpMinutes < heatUp.max);
    assert.ok(Number.isInteger(best.coolDownMinutes));
    assert.ok(best.coolDownMinutes === 0 || (best.coolDownMinutes >= 6 && best.coolDownMinutes <= 54), `cool-down ${best.coolDownMinutes} min`);
  }
  assertSpread(classic.map((recipe) => Recipe.bestChoice(recipe).heatUpMinutes), [heatUp.min, heatUp.max], 'best heat-up times');
  assertSpread(classic.map((recipe) => Recipe.bestChoice(recipe).coolDownMinutes).filter((minutes) => minutes > 0), [6, 54], 'best cool-down times');
});

test('a cool-down time of 0 min removes the stone at once: 1 classic game of 5 has 0 min as its best cool-down time, and its best stone with 0 min gives 100 %', () => {
  const classic = ofTypes({ schedule: 'classic' });
  const atOnce = classic.filter((recipe) => Recipe.bestChoice(recipe).coolDownMinutes === 0);
  assert.ok(Math.abs(atOnce.length / classic.length - 0.2) < 0.04, `${atOnce.length} of ${classic.length} games`);
  for (const recipe of atOnce) {
    assert.equal(Recipe.stoneQuality(recipe, Recipe.bestChoice(recipe)), 1);
  }
});

test('the classic schedule: the cool-down time has a bell with a width of 21 min, also on the range of 0 to 360 min', () => {
  for (const recipe of ofTypes({ schedule: 'classic' }).slice(0, 300)) {
    const best = Recipe.bestChoice(recipe);
    const at = (coolDownMinutes) => Recipe.stoneQuality(recipe, { ...best, coolDownMinutes });
    assert.ok(Math.abs(at(best.coolDownMinutes + 21) - Math.exp(-0.5)) < 1e-12);
    if (best.coolDownMinutes >= 21) {
      assert.ok(Math.abs(at(best.coolDownMinutes - 21) - Math.exp(-0.5)) < 1e-12);
    }
    assert.ok(at(END_MINUTES) < 1e-9);
  }
});

for (const [key, schedule] of [['heatUpMinutes', null], ['temperature', null], ['coolDownMinutes', 'classic']]) {
  test(`a ${key} far from its best value gives a lower quality, on both sides${schedule ? ` (${schedule} schedule)` : ''}`, () => {
    for (const recipe of (schedule ? ofTypes({ schedule }) : recipes()).slice(0, 300)) {
      const choice = Recipe.bestChoice(recipe);
      const control = Recipe.CONTROLS[key];
      for (const end of [control.min, control.max].filter((value) => value !== choice[key])) {
        const qualities = steps(choice[key], end, 8).map((value) => Recipe.stoneQuality(recipe, { ...choice, [key]: value }));
        assert.ok(strictlyDecreasing(qualities), `${key} from ${choice[key]} to ${end}`);
      }
    }
  });
}

test('the down-to-zero schedule: the best heat-up time is short (15 min or less), the best cooking time is the shortest (5 min), and a longer cooking time gives a lower quality', () => {
  const down = ofTypes({ schedule: 'downToZero' });
  for (const recipe of down) {
    const best = Recipe.bestChoice(recipe);
    assert.ok(onSteps(Recipe.CONTROLS.heatUpMinutes, best.heatUpMinutes) && best.heatUpMinutes >= 1 && best.heatUpMinutes <= 15, `heat-up ${best.heatUpMinutes} min`);
    assert.equal(best.cookMinutes, Recipe.CONTROLS.cookMinutes.min);
    const qualities = stepValues(Recipe.controlOf(recipe, 'cookMinutes')).map((cookMinutes) => Recipe.stoneQuality(recipe, { ...best, cookMinutes }));
    assert.equal(qualities[0], 1);
    assert.ok(strictlyDecreasing(qualities));
  }
  assertSpread(down.map((recipe) => Recipe.bestChoice(recipe).heatUpMinutes), [1, 15], 'best heat-up times');
});

test('the down-to-zero schedule: the stone cooks during the cool-down, thus the cool-down time takes the place of the cooking time in the law of the pot type and in the best weight', () => {
  const weight = Recipe.CONTROLS.stoneGrams;
  for (const recipe of ofTypes({ schedule: 'downToZero' }).slice(0, 150)) {
    assert.equal(Recipe.stoneTimeKey(recipe), 'coolDownMinutes');
    for (const minutes of [0, 1, 45, 120, 200, 359, END_MINUTES]) {
      assert.equal(Recipe.stoneQuality(recipe, bestAt(recipe, minutes)), Recipe.timeLaw(recipe, minutes), `cool-down ${minutes} min`);
    }
  }
  for (const recipe of ofTypes({ schedule: 'downToZero', stone: 'bestWeight' }).slice(0, 40)) {
    for (const coolDownMinutes of [30, 150, 300]) {
      const best = Recipe.bestStoneGrams(recipe, coolDownMinutes);
      for (const cookMinutes of [Recipe.CONTROLS.cookMinutes.min, 60]) {
        const qualities = stepValues(weight).map((stoneGrams) => Recipe.stoneQuality(recipe, { ...bestAt(recipe, coolDownMinutes), cookMinutes, stoneGrams }));
        assert.equal(stepValues(weight)[qualities.indexOf(Math.max(...qualities))], best, `cool-down ${coolDownMinutes} min, cooking ${cookMinutes} min`);
      }
    }
    assert.ok(Recipe.bestStoneGrams(recipe, 300) > Recipe.bestStoneGrams(recipe, 30));
  }
});

test('the pot type maximum: a maximum cooking time of 60 to 180 min in steps of 10 min; the cooking time control stops at the maximum, and the game refuses a longer cook', () => {
  const maximum = ofTypes({ pot: 'maximum' });
  for (const recipe of maximum) {
    const control = Recipe.controlOf(recipe, 'cookMinutes');
    assert.ok(onSteps({ min: 60, max: 180, step: 10 }, control.max), `maximum ${control.max} min`);
    assert.equal(control.min, 5);
    assert.equal(control.step, 5);
    const choice = Recipe.startChoice(recipe);
    assert.doesNotThrow(() => Recipe.checkChoice(recipe, { ...choice, cookMinutes: control.max }));
    assert.throws(() => Recipe.checkChoice(recipe, { ...choice, cookMinutes: control.max + 5 }), RangeError);
  }
  assert.equal(new Set(maximum.map((recipe) => Recipe.controlOf(recipe, 'cookMinutes').max)).size, 13);
});

test('the pot type maximum: the hidden best time is on the steps of its control, a cooking time from 37 to 85 % of the maximum in a classic schedule, or a cool-down time from 120 to 330 min in a down-to-zero schedule; a time far from it gives a lower quality, on both sides', () => {
  for (const schedule of SCHEDULE_TYPES) {
    const found = ofTypes({ pot: 'maximum', schedule });
    const bests = [];
    for (const recipe of found) {
      const control = stoneTimeControl(recipe);
      const best = Recipe.bestChoice(recipe)[Recipe.stoneTimeKey(recipe)];
      bests.push(best);
      assert.ok(onSteps(control, best));
      const [low, high] = schedule === 'classic' ? [0.37 * control.max, 0.85 * control.max] : [120, 330];
      assert.ok(best >= low && best <= high, `${schedule}: best time ${best} min, maximum ${control.max} min`);
      const qualities = timeQualities(recipe);
      const index = stepValues(control).indexOf(best);
      assert.equal(qualities[index], 1);
      assert.ok(strictlyIncreasing(qualities.slice(0, index + 1)) && strictlyDecreasing(qualities.slice(index)));
    }
    if (schedule === 'downToZero') {
      assertSpread(bests, [120, 330], 'best cool-down times');
    }
  }
});

test('the pot types rising and double descent: the cooking time control goes to 360 min, the game refuses a longer cook, and 360 min plays the part of infinity: their law reaches its end level at 360 min', () => {
  for (const pot of ['rising', 'doubleDescent']) {
    for (const recipe of ofTypes({ pot })) {
      const control = Recipe.controlOf(recipe, 'cookMinutes');
      assert.deepEqual(control, { min: 5, max: END_MINUTES, step: 5 });
      const choice = Recipe.startChoice(recipe);
      assert.doesNotThrow(() => Recipe.checkChoice(recipe, { ...choice, cookMinutes: END_MINUTES }));
      assert.throws(() => Recipe.checkChoice(recipe, { ...choice, cookMinutes: END_MINUTES + 5 }), RangeError);
      assert.equal(stoneTimeControl(recipe).max, END_MINUTES);
    }
  }
});

test('the pot type rising: a longer time gives a higher quality, each increase adds less than the increase before it, and 360 min gives the best quality', () => {
  for (const recipe of ofTypes({ pot: 'rising' })) {
    const qualities = timeQualities(recipe);
    assert.ok(strictlyIncreasing(qualities), Recipe.stoneTimeKey(recipe));
    assert.ok(strictlyDecreasing(gains(qualities)));
    assert.equal(qualities.at(-1), 1);
    assert.equal(Recipe.bestChoice(recipe)[Recipe.stoneTimeKey(recipe)], END_MINUTES);
  }
});

test('the pot type double descent: the quality rises to a first peak, falls into a dip, then rises again to its end level at 360 min, with the levels of DOUBLE_DESCENT', () => {
  for (const recipe of ofTypes({ pot: 'doubleDescent' })) {
    const shape = doubleDescentShape(timeQualities(recipe));
    assertDoubleDescentLevels(shape, Recipe.stoneTimeKey(recipe));
    const places = stepValues(stoneTimeControl(recipe));
    const best = Recipe.bestChoice(recipe)[Recipe.stoneTimeKey(recipe)];
    assert.equal(best, shape.endLevel === 1 ? END_MINUTES : places[shape.peak]);
  }
});

test('the stone type double descent: the quality rises to a first peak, falls into a dip, then rises again to its end level at 1000 g, with the levels of DOUBLE_DESCENT', () => {
  const weight = Recipe.CONTROLS.stoneGrams;
  for (const recipe of ofTypes({ stone: 'doubleDescent' })) {
    const shape = doubleDescentShape(weightQualities(recipe));
    assertDoubleDescentLevels(shape, 'weight');
    const best = Recipe.bestChoice(recipe).stoneGrams;
    assert.equal(best, shape.endLevel === 1 ? weight.max : stepValues(weight)[shape.peak]);
  }
});

test('in a double descent, the end level is higher than the first peak in approximately half of the games, and the places of the peak and of the dip are random', () => {
  const cases = [
    ['time', ofTypes({ pot: 'doubleDescent' }), timeQualities, stoneTimeControl],
    ['weight', ofTypes({ stone: 'doubleDescent' }), weightQualities, () => Recipe.CONTROLS.stoneGrams],
  ];
  for (const [label, found, qualitiesOf, controlOf] of cases) {
    const shapes = found.map((recipe) => ({ ...doubleDescentShape(qualitiesOf(recipe)), places: stepValues(controlOf(recipe)) }));
    const higher = shapes.filter((shape) => shape.endLevel === 1).length / shapes.length;
    assert.ok(Math.abs(higher - 0.5) < 0.07, `${label}: the end level is the best in ${higher} of the games`);
    const peaks = shapes.map((shape) => shape.places[shape.peak]);
    const dips = shapes.map((shape) => shape.places[shape.dip]);
    assert.ok(new Set(peaks).size > 20 && new Set(dips).size > 20, `${label}: ${new Set(peaks).size} peak places and ${new Set(dips).size} dip places`);
    for (const levels of [shapes.map((shape) => Math.min(shape.peakLevel, shape.endLevel)), shapes.map((shape) => shape.dipLevel)]) {
      assert.ok(new Set(levels).size > shapes.length * 0.9, `${label}: the levels are not random`);
    }
    assertSpread(shapes.map((shape) => Math.min(shape.peakLevel, shape.endLevel)), [0.65, 0.85], `${label}: lower levels`);
    assertSpread(shapes.map((shape) => shape.dipLevel), [0.4, 0.6], `${label}: dips`);
  }
});

test('the stone type best weight: each time on the steps of its control where the stone cooks has one best weight on the 10 g steps, inside the weight control; of all the weights on these steps it gives the best quality, and a heavier or a smaller stone is worse', () => {
  const weight = Recipe.CONTROLS.stoneGrams;
  const allGrams = stepValues(weight);
  for (const pot of POT_TYPES) {
    for (const recipe of ofTypes({ stone: 'bestWeight', pot }).slice(0, 25)) {
      const time = stoneTimeControl(recipe);
      const cooking = stepValues(time).filter((minutes, index) => (time.step === 5 || index % 5 === 0) && Recipe.timeLaw(recipe, minutes) > 0);
      for (const minutes of cooking) {
        const best = Recipe.bestStoneGrams(recipe, minutes);
        assert.ok(onSteps(weight, best), `${minutes} min: best weight ${best} g`);
        const qualities = allGrams.map((stoneGrams) => Recipe.stoneQuality(recipe, { ...bestAt(recipe, minutes), stoneGrams }));
        const index = allGrams.indexOf(best);
        assert.ok(strictlyIncreasing(qualities.slice(0, index + 1)) && strictlyDecreasing(qualities.slice(index)), `${pot}, ${minutes} min`);
      }
    }
  }
});

test('the stone type best weight: a longer time needs a heavier stone; the best time of the pot type maximum, or a hidden reference time on the steps of the time control for the pot types rising and double descent, gives 10 g for each unit of chemical', () => {
  for (const pot of POT_TYPES) {
    const found = ofTypes({ stone: 'bestWeight', pot });
    const references = [];
    for (const recipe of found) {
      const time = stoneTimeControl(recipe);
      const reference = pot === 'maximum' ? Recipe.bestChoice(recipe)[Recipe.stoneTimeKey(recipe)] : recipe.pot.referenceMinutes;
      references.push(reference / time.max);
      assert.ok(onSteps(time, reference), `${pot}: reference time ${reference} min`);
      assert.equal(Recipe.bestStoneGrams(recipe, reference), 10 * recipe.chemical);
      const grams = stepValues(time).map((minutes) => Recipe.bestStoneGrams(recipe, minutes));
      assert.ok(grams.every((value, index) => index === 0 || value >= grams[index - 1]), `${pot}: the best weight goes down for a longer time`);
      assert.ok(grams.at(-1) > grams[0]);
    }
    if (pot !== 'maximum') {
      assertSpread(references, [0.37, 0.85], `${pot}: reference times`);
    }
  }
});

test('the stone type heavier is better: a heavier stone gives a higher quality, each increase adds less than the increase before it, and 1000 g gives the best quality', () => {
  for (const recipe of ofTypes({ stone: 'heavier' })) {
    const qualities = weightQualities(recipe);
    assert.ok(strictlyIncreasing(qualities));
    assert.ok(strictlyDecreasing(gains(qualities)));
    assert.equal(qualities.at(-1), 1);
    assert.equal(Recipe.bestChoice(recipe).stoneGrams, Recipe.CONTROLS.stoneGrams.max);
  }
});

test('the pot holds a finite quantity of chemical, and the chemical changes the quality, in each stone type', () => {
  for (const stone of STONE_TYPES) {
    for (const recipe of ofTypes({ stone }).slice(0, 60)) {
      assert.ok(Number.isFinite(recipe.chemical) && recipe.chemical > 0);
      const choice = Recipe.startChoice(recipe);
      const more = { ...recipe, chemical: recipe.chemical * 1.5 };
      assert.notEqual(Recipe.stoneQuality(more, choice), Recipe.stoneQuality(recipe, choice), stone);
    }
  }
});

test('each new recipe gets a quantity of chemical at random, in whole units inside its range', () => {
  const [lowest, highest] = Recipe.CHEMICAL_RANGE;
  const chemicals = recipes().map((recipe) => recipe.chemical);
  for (const chemical of chemicals) {
    assert.ok(Number.isInteger(chemical) && chemical >= lowest && chemical <= highest);
  }
  assert.ok(new Set(chemicals).size > 0.9 * (highest - lowest + 1));
  assertSpread(chemicals, [lowest, highest], 'chemical');
});

test('the cooking time and the weight of the stone change the quality, in each combination of types', () => {
  for (const combination of COMBINATIONS) {
    const recipe = ofTypes(combination)[0];
    const choice = Recipe.startChoice(recipe);
    const quality = Recipe.stoneQuality(recipe, choice);
    assert.notEqual(Recipe.stoneQuality(recipe, { ...choice, cookMinutes: choice.cookMinutes + 20 }), quality, JSON.stringify(combination));
    assert.notEqual(Recipe.stoneQuality(recipe, { ...choice, stoneGrams: choice.stoneGrams + 100 }), quality, JSON.stringify(combination));
  }
});

test('in each combination of types, the controls can make the best possible stone: each best value is on the steps of its control, and its quality is 100 %', () => {
  const all = recipes(9000, 2);
  for (const combination of COMBINATIONS) {
    const found = ofTypes(combination, all);
    assert.ok(found.length > 200);
    for (const recipe of found) {
      const best = Recipe.bestChoice(recipe);
      best.parts.forEach((part) => assert.ok(onSteps(Recipe.CONTROLS.parts, part), `part ${part}`));
      for (const key of VALUE_KEYS) {
        assert.ok(onSteps(Recipe.controlOf(recipe, key), best[key]), `${JSON.stringify(combination)}: ${key} ${best[key]}`);
      }
      assert.doesNotThrow(() => Recipe.checkChoice(recipe, best));
      assert.equal(Recipe.stoneQuality(recipe, best), 1, JSON.stringify(combination));
    }
  }
});

test('in each combination of types, the best possible stone is the best: one step of a control away from it gives a lower quality', () => {
  for (const combination of COMBINATIONS) {
    for (const recipe of ofTypes(combination).slice(0, 30)) {
      const best = Recipe.bestChoice(recipe);
      for (const key of VALUE_KEYS) {
        const control = Recipe.controlOf(recipe, key);
        for (const value of [best[key] - control.step, best[key] + control.step].filter((item) => item >= control.min && item <= control.max)) {
          assert.ok(Recipe.stoneQuality(recipe, { ...best, [key]: value }) < 1, `${JSON.stringify(combination)}: ${key} ${value}`);
        }
      }
      best.parts.forEach((part, index) => {
        for (const value of [part - 1, part + 1].filter((item) => item >= 0 && item <= 10)) {
          const parts = best.parts.map((other, liquid) => (liquid === index ? value : other));
          assert.ok(Recipe.stoneQuality(recipe, { ...best, parts }) < 1, `${JSON.stringify(combination)}: parts ${parts.join(' ')}`);
        }
      });
    }
  }
});

test('each quality is between 0 and 100 %, in each level', () => {
  const random = seededRandom(5);
  for (const level of ['easy', 'medium', 'hard']) {
    for (const recipe of recipes(1000, 6, level)) {
      const quality = Recipe.stoneQuality(recipe, randomChoice(recipe, random));
      assert.ok(quality >= 0 && quality <= 1, `${level}: ${quality}`);
    }
  }
});

test('in medium and in hard, each of the 6 controls changes the quality', () => {
  const random = seededRandom(7);
  for (const level of ['medium', 'hard']) {
    for (const recipe of recipes(300, 8, level)) {
      assert.deepEqual(changingControls(recipe), QUALITY_CONTROLS);
      assert.deepEqual(changingControls(recipe, randomChoice(recipe, random)), QUALITY_CONTROLS);
    }
  }
});

test('in easy, exactly 3 of the 6 controls change the quality: the game picks them at random, each set of 3 occurs, and the other 3 change nothing, also far from their best values', () => {
  const random = seededRandom(9);
  const easy = recipes(3000, 10, 'easy');
  const sets = new Map();
  for (const recipe of easy) {
    const changing = changingControls(recipe);
    assert.equal(changing.length, 3, `the controls ${changing.join(', ')} change the quality`);
    assert.deepEqual(changingControls(recipe, randomChoice(recipe, random)), changing);
    const name = changing.join(' ');
    sets.set(name, (sets.get(name) || 0) + 1);
  }
  assert.equal(sets.size, 20);
  for (const [name, count] of sets) {
    assert.ok(Math.abs(count - easy.length / 20) < 0.4 * (easy.length / 20), `${name}: ${count} games`);
  }
});

test('in easy, the best possible stone gives 100 %, also with the 3 controls that change nothing far from their best values', () => {
  for (const recipe of recipes(600, 11, 'easy')) {
    const best = Recipe.bestChoice(recipe);
    assert.equal(Recipe.stoneQuality(recipe, best), 1);
    const changing = changingControls(recipe);
    const far = { ...best };
    for (const key of QUALITY_CONTROLS.filter((item) => !changing.includes(item))) {
      if (key === 'mix') {
        far.parts = recipe.liquids.map((_, index) => (index === 0 ? 10 : 0));
      } else {
        const control = Recipe.controlOf(recipe, key);
        far[key] = best[key] - control.min > control.max - best[key] ? control.min : control.max;
      }
    }
    assert.equal(Recipe.stoneQuality(recipe, far), 1, `with ${changing.join(', ')} at the best values`);
  }
});

test('the level changes only the controls that change the quality: the same random numbers give the same hidden recipe in each level', () => {
  for (const seed of [1, 2, 3]) {
    const [easy, medium, hard] = ['easy', 'medium', 'hard'].map((level) => recipes(60, seed, level));
    assert.deepEqual(hard, medium);
    easy.forEach((recipe, index) => {
      assert.deepEqual({ ...recipe, activeControls: null }, { ...medium[index], activeControls: null });
    });
  }
});

test('a game starts with the middle value of each control and a cool-down time of 30 min, a valid cook with the 4 values of the schedule and no check box', () => {
  for (const recipe of recipes().slice(0, 300)) {
    const choice = Recipe.startChoice(recipe);
    assert.doesNotThrow(() => Recipe.checkChoice(recipe, choice));
    assert.deepEqual(Object.keys(choice).sort(), ['cookMinutes', 'coolDownMinutes', 'heatUpMinutes', 'parts', 'stoneGrams', 'temperature']);
    assert.deepEqual(choice.parts, recipe.liquids.map(() => 5));
    assert.equal(choice.heatUpMinutes, 30);
    assert.equal(choice.temperature, 500);
    assert.equal(choice.cookMinutes, Recipe.middleValue(Recipe.controlOf(recipe, 'cookMinutes')));
    assert.equal(choice.coolDownMinutes, 30);
    assert.equal(choice.stoneGrams, 500);
  }
});

test('most first cooks with the start values give a quality clearly above 0 %, in easy and in medium', () => {
  const limits = { easy: { 0.05: 0.97, median: 0.4 }, medium: { 0.02: 0.95, 0.05: 0.88, median: 0.15 } };
  for (const [level, limit] of Object.entries(limits)) {
    const qualities = recipes(GAMES, 1, level).map((recipe) => Recipe.stoneQuality(recipe, Recipe.startChoice(recipe)));
    const share = (lowest) => qualities.filter((quality) => quality >= lowest).length / qualities.length;
    for (const [lowest, least] of Object.entries(limit).filter(([name]) => name !== 'median')) {
      assert.ok(share(Number(lowest)) >= least, `${level}: share at ${100 * lowest} % or more: ${share(Number(lowest))}`);
    }
    const sorted = [...qualities].sort((a, b) => a - b);
    assert.ok(sorted[Math.floor(sorted.length / 2)] >= limit.median, `${level}: median ${sorted[Math.floor(sorted.length / 2)]}`);
  }
});

test('the game refuses a cook with no liquid, a negative part, or a value outside a control', () => {
  const recipe = recipes()[0];
  const choice = Recipe.startChoice(recipe);
  assert.throws(() => Recipe.checkChoice(recipe, { ...choice, parts: choice.parts.map(() => 0) }), RangeError);
  assert.throws(() => Recipe.checkChoice(recipe, { ...choice, parts: [-1, ...choice.parts.slice(1)] }), RangeError);
  assert.throws(() => Recipe.checkChoice(recipe, { ...choice, parts: choice.parts.slice(1) }), RangeError);
  assert.throws(() => Recipe.checkChoice(recipe, { ...choice, temperature: 950 }), RangeError);
  assert.throws(() => Recipe.checkChoice(recipe, { ...choice, stoneGrams: Number.NaN }), RangeError);
  for (const coolDownMinutes of [-1, END_MINUTES + 1, Number.NaN, undefined]) {
    assert.throws(() => Recipe.checkChoice(recipe, { ...choice, coolDownMinutes }), RangeError);
  }
  for (const cookMinutes of [0, END_MINUTES + 5, Infinity, Number.NaN]) {
    assert.throws(() => Recipe.checkChoice(recipe, { ...choice, cookMinutes }), RangeError);
  }
});

test('a new recipe is different from the last one', () => {
  const random = seededRandom(9);
  const first = Recipe.newRecipe(random);
  const second = Recipe.newRecipe(random);
  assert.notDeepEqual(first, second);
});

test('hardcore: the temperature is a bell or a double descent, each in approximately 1 game of 2; a recipe of the 3 other levels has no law of the temperature and no group', () => {
  const all = hardcoreRecipes();
  const share = ofTemperature('doubleDescent').length / all.length;
  assert.ok(Math.abs(share - 0.5) < 0.03, `double descent in ${share} of the games`);
  assert.equal(ofTemperature('bell').length + ofTemperature('doubleDescent').length, all.length);
  for (const recipe of ofTemperature('bell')) {
    assert.deepEqual(recipe.temperature, { type: 'bell' });
  }
  const random = seededRandom(41);
  for (const level of ['easy', 'medium', 'hard']) {
    const { recipe } = Game.newGame(random, level);
    assert.deepEqual(Object.keys(recipe), ['liquids', 'schedule', 'chemical', 'pot', 'stone', 'activeControls'], level);
  }
  assert.deepEqual(Object.keys(all[0]), ['liquids', 'schedule', 'chemical', 'pot', 'stone', 'activeControls', 'temperature', 'minControls']);
  assert.deepEqual(all[0].activeControls, QUALITY_CONTROLS);
});

test('hardcore: the bell of the temperature is the law of the temperature of the 3 other levels', () => {
  for (const recipe of ofTemperature('bell').slice(0, 200)) {
    const { temperature, minControls, ...medium } = recipe;
    assert.deepEqual(temperatureFactors(recipe), temperatureFactors(medium));
    assert.equal(Recipe.bestChoice(recipe).temperature, recipe.schedule.temperature);
  }
});

test('hardcore: a double descent of the temperature rises to a first peak at the hidden best temperature of the schedule, falls into a dip, then rises again to its end level at 900 °C, with the levels of the other double descents', () => {
  const places = stepValues(Recipe.CONTROLS.temperature);
  const found = ofTemperature('doubleDescent');
  for (const recipe of found) {
    const shape = doubleDescentShape(temperatureFactors(recipe));
    assertDoubleDescentLevels(shape, 'temperature');
    assert.equal(places[shape.peak], recipe.schedule.temperature);
    const best = Recipe.bestChoice(recipe).temperature;
    assert.equal(best, recipe.temperature.shape.endHigher ? TEMPERATURE_END : recipe.schedule.temperature);
    assert.equal(best, shape.endLevel === 1 ? TEMPERATURE_END : places[shape.peak]);
    assert.equal(Recipe.temperatureLaw(recipe, best), 1);
  }
  const higher = found.filter((recipe) => recipe.temperature.shape.endHigher).length / found.length;
  assert.ok(Math.abs(higher - 0.5) < 0.04, `the end level is the best in ${higher} of the games`);
  const shapes = found.map((recipe) => doubleDescentShape(temperatureFactors(recipe)));
  assert.ok(new Set(shapes.map((shape) => places[shape.dip])).size > 20, 'the dips are not at random places');
  assertSpread(shapes.map((shape) => Math.min(shape.peakLevel, shape.endLevel)), [0.65, 0.85], 'temperature: lower levels');
  assertSpread(shapes.map((shape) => shape.dipLevel), [0.4, 0.6], 'temperature: dips');
  assertSpread(found.map((recipe) => recipe.schedule.temperature), [180, 820], 'temperature: first peaks');
});

test('hardcore: a hidden group of 3 different controls of the 6, picked at random: each set of 3 occurs, approximately as frequently as each other set', () => {
  const all = hardcoreRecipes();
  const sets = new Map();
  for (const recipe of all) {
    assert.equal(new Set(recipe.minControls).size, HARDCORE_GROUP_SIZE);
    assert.ok(recipe.minControls.every((key) => QUALITY_CONTROLS.includes(key)), recipe.minControls.join(', '));
    const name = [...recipe.minControls].sort().join(' ');
    sets.set(name, (sets.get(name) || 0) + 1);
  }
  assert.equal(sets.size, 20);
  for (const [name, count] of sets) {
    assert.ok(Math.abs(count - all.length / 20) < 0.3 * (all.length / 20), `${name}: ${count} games`);
  }
});

test('hardcore: the quality is the min of the 3 factors of the group, times the product of the 3 other factors', () => {
  const random = seededRandom(42);
  for (const recipe of hardcoreRecipes().slice(0, 1000)) {
    for (const choice of [randomChoice(recipe, random), Recipe.startChoice(recipe), withFar(recipe, recipe.minControls)]) {
      const factors = Recipe.factors(recipe, choice);
      const others = QUALITY_CONTROLS.filter((key) => !recipe.minControls.includes(key));
      const expected = Math.min(...recipe.minControls.map((key) => factors[key])) * others.reduce((product, key) => product * factors[key], 1);
      const quality = Recipe.stoneQuality(recipe, choice);
      assert.ok(Math.abs(quality - expected) <= 1e-15, `${quality}, not ${expected}`);
      assert.ok(quality >= 0 && quality <= 1, `quality ${quality}`);
    }
  }
});

test('hardcore: in each combination of types and laws of the temperature, the best values are on the steps of their controls and give 100 %', () => {
  const all = hardcoreRecipes();
  for (const temperature of ['bell', 'doubleDescent']) {
    for (const combination of COMBINATIONS) {
      const found = ofTypes(combination, ofTemperature(temperature, all));
      assert.ok(found.length > 20, `${temperature} ${JSON.stringify(combination)}: ${found.length} games`);
      for (const recipe of found) {
        const best = Recipe.bestChoice(recipe);
        for (const key of VALUE_KEYS) {
          assert.ok(onSteps(Recipe.controlOf(recipe, key), best[key]), `${key} ${best[key]}`);
        }
        assert.doesNotThrow(() => Recipe.checkChoice(recipe, best));
        assert.equal(Recipe.stoneQuality(recipe, best), 1);
      }
    }
  }
});

test('hardcore: in the group, only the worst control counts: with 2 or 3 controls of the group far from their best values, the quality is the quality with only the worst of them far', () => {
  let allFar = 0;
  for (const recipe of hardcoreRecipes().slice(0, 1000)) {
    const group = recipe.minControls.filter(notStoneTime(recipe));
    const alone = group.map((key) => Recipe.stoneQuality(recipe, withFar(recipe, [key])));
    alone.forEach((quality, index) => assert.ok(quality > 0 && quality < 1, `${group[index]} far from its best value: ${quality}`));
    const two = Recipe.stoneQuality(recipe, withFar(recipe, group.slice(0, 2)));
    assert.equal(two, Math.min(alone[0], alone[1]), `${group.slice(0, 2).join(' and ')} far from their best values`);
    assert.ok(two > alone[0] * alone[1], `${two}: the product of the 2 factors`);
    if (group.length === HARDCORE_GROUP_SIZE) {
      assert.equal(Recipe.stoneQuality(recipe, withFar(recipe, group)), Math.min(...alone));
      allFar += 1;
    }
  }
  assert.ok(allFar > 300, `${allFar} games with the 3 controls of the group far from their best values`);
});

test('hardcore: one step away from the best value of each control, in the group or out of it, gives a lower quality', () => {
  for (const recipe of hardcoreRecipes().slice(0, 600)) {
    const best = Recipe.bestChoice(recipe);
    for (const key of VALUE_KEYS) {
      const control = Recipe.controlOf(recipe, key);
      for (const value of [best[key] - control.step, best[key] + control.step].filter((item) => item >= control.min && item <= control.max)) {
        assert.ok(Recipe.stoneQuality(recipe, { ...best, [key]: value }) < 1, `${key} ${value}`);
      }
    }
    const top = best.parts.indexOf(Math.max(...best.parts));
    const parts = best.parts.map((part, index) => (index === top ? part - 1 : part));
    assert.ok(Recipe.stoneQuality(recipe, { ...best, parts }) < 1, `parts ${parts.join(' ')}`);
  }
});
