'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Recipe, Game } = require('./page_scripts.js');
const { seededRandom } = require('./seeded_random.js');

function newGame(seed = 11, level = 'medium') {
  return Game.newGame(seededRandom(seed), level);
}

function choices(game, count = Game.MAX_COOKS) {
  const start = Recipe.startChoice(game.recipe);
  const weight = Recipe.CONTROLS.stoneGrams;
  return Array.from({ length: count }, (_, index) => ({
    ...start,
    temperature: 200 + 20 * index,
    stoneGrams: weight.min + weight.step * index,
    parts: start.parts.map((part, liquid) => (liquid === 0 ? index % 11 : part)),
  }));
}

function playAll(game) {
  return choices(game).reduce((current, choice) => Game.cook(current, choice), game);
}

test('a game has at most 30 cooks', () => {
  const played = playAll(newGame());
  assert.equal(Game.MAX_COOKS, 30);
  assert.equal(played.cooks.length, 30);
  assert.equal(Game.cooksLeft(played), 0);
  assert.equal(Game.isOver(played), true);
  assert.equal(Game.isOver(Game.cook(newGame(), Recipe.startChoice(newGame().recipe))), false);
  assert.throws(() => Game.cook(played, Recipe.startChoice(played.recipe)), RangeError);
});

test('after each cook, the game gives the quality of the stone', () => {
  let game = newGame();
  for (const choice of choices(game)) {
    game = Game.cook(game, choice);
    const stone = game.cooks.at(-1);
    assert.equal(stone.quality, Recipe.stoneQuality(game.recipe, choice));
    assert.ok(stone.quality >= 0 && stone.quality <= 1);
  }
});

test('all the cooks of a game use the same hidden recipe', () => {
  const game = newGame();
  const before = structuredClone(game.recipe);
  const choice = Recipe.startChoice(game.recipe);
  const twice = Game.cook(Game.cook(game, choice), choice);
  assert.equal(twice.cooks[0].quality, twice.cooks[1].quality);
  assert.deepEqual(twice.recipe, before);
});

test('before each cook, the player can change each value', () => {
  const played = playAll(newGame());
  assert.ok(new Set(played.cooks.map((stone) => stone.quality)).size > 25);
  played.cooks.forEach((stone, index) => assert.deepEqual(stone.choice, choices(played)[index]));
});

test('a later change of a choice does not change a past cook', () => {
  const game = newGame();
  const choice = Recipe.startChoice(game.recipe);
  const cooked = Game.cook(game, choice);
  choice.parts[0] = 0;
  choice.temperature = 100;
  assert.deepEqual(cooked.cooks[0].choice, Recipe.startChoice(game.recipe));
  assert.equal(game.cooks.length, 0);
});

test('the game refuses a cook that the rules do not allow', () => {
  const game = newGame();
  const start = Recipe.startChoice(game.recipe);
  assert.throws(() => Game.cook(game, { ...start, parts: start.parts.map(() => 0) }), RangeError);
  assert.equal(game.cooks.length, 0);
});

test('the game keeps the best stone of the cooks, and its quality gives the points', () => {
  const played = playAll(newGame());
  const best = Math.max(...played.cooks.map((stone) => stone.quality));
  assert.equal(Game.bestStone(played).quality, best);
  assert.equal(Game.points(played), 100 * best);
  assert.equal(Game.bestStone(newGame()), null);
  assert.equal(Game.points(newGame()), 0);
});

test('a new game makes a new hidden recipe at random, with no cook, in the level that the player picks; the page starts in medium', () => {
  const random = seededRandom(12);
  const first = Game.newGame(random);
  const second = Game.newGame(random, 'hard');
  assert.notDeepEqual(first.recipe, second.recipe);
  assert.equal(second.cooks.length, 0);
  assert.equal(Game.cooksLeft(second), 30);
  assert.equal(first.level, 'medium');
  assert.equal(Game.START_LEVEL, 'medium');
  assert.equal(second.level, 'hard');
  assert.deepEqual(Game.LEVELS, ['easy', 'medium', 'hard', 'hardcore']);
  assert.throws(() => Game.newGame(random, 'expert'), RangeError);
});

test('hard: each cook multiplies the quality by a random factor from 0.9 to 1.1, and the quality stays at most 100 %', () => {
  const random = seededRandom(14);
  const factors = [];
  for (let index = 0; index < 300; index += 1) {
    let game = Game.newGame(random, 'hard');
    const best = Recipe.bestChoice(game.recipe);
    const start = Recipe.startChoice(game.recipe);
    for (const choice of [start, start, best, best]) {
      game = Game.cook(game, choice);
      const exact = Recipe.stoneQuality(game.recipe, choice);
      const { quality } = game.cooks.at(-1);
      assert.ok(quality <= 1, `quality ${quality}`);
      if (exact === 1) {
        assert.ok(quality >= 0.9 && quality <= 1, `best stone ${quality}`);
      } else {
        const factor = quality / exact;
        assert.ok(factor >= 0.9 - 1e-12 && factor <= 1.1 + 1e-12, `factor ${factor}`);
        factors.push(factor);
      }
    }
    assert.notEqual(game.cooks[0].quality, game.cooks[1].quality, 'the same values give the same quality twice');
  }
  assert.ok(Math.min(...factors) < 0.91 && Math.max(...factors) > 1.09, `factors from ${Math.min(...factors)} to ${Math.max(...factors)}`);
  const above = factors.filter((factor) => factor > 1).length / factors.length;
  assert.ok(above > 0.4 && above < 0.6, `${above} of the factors are above 1`);
});

test('hard: a best possible stone with a factor above 1 gives 100 %, not more', () => {
  const random = seededRandom(15);
  let capped = 0;
  for (let index = 0; index < 100; index += 1) {
    let game = Game.newGame(random, 'hard');
    const best = Recipe.bestChoice(game.recipe);
    for (let cook = 0; cook < Game.MAX_COOKS; cook += 1) {
      game = Game.cook(game, best);
    }
    capped += game.cooks.filter((stone) => stone.quality === 1).length;
    assert.ok(game.cooks.every((stone) => stone.quality <= 1));
  }
  assert.ok(capped > 1000, `${capped} best stones give 100 %`);
});

test('easy and medium have no noise: the same values give the same quality at each cook', () => {
  for (const level of ['easy', 'medium']) {
    let game = newGame(16, level);
    const start = Recipe.startChoice(game.recipe);
    for (let cook = 0; cook < Game.MAX_COOKS; cook += 1) {
      game = Game.cook(game, start);
    }
    assert.equal(new Set(game.cooks.map((stone) => stone.quality)).size, 1, level);
    assert.equal(game.cooks[0].quality, Recipe.stoneQuality(game.recipe, start));
  }
});

test('each new game uses the same random numbers in each level, thus a test can make the games of the page again with the same seed', () => {
  const sequences = Game.LEVELS.map((level) => {
    const random = seededRandom(17);
    return Array.from({ length: 20 }, () => Game.newGame(random, level));
  });
  const [easy, medium, hard, hardcore] = sequences;
  medium.forEach((game, index) => {
    assert.deepEqual(hard[index].recipe, game.recipe);
    assert.deepEqual({ ...easy[index].recipe, activeControls: null }, { ...game.recipe, activeControls: null });
    const { temperature, minControls, ...rest } = hardcore[index].recipe;
    assert.deepEqual(rest, game.recipe);
    hard[index].noise.forEach((factor, cook) => {
      assert.ok(Math.abs(hardcore[index].noise[cook] - (2 * (factor - 0.9)) / 0.2 + 1) < 1e-12, 'the noise of hardcore does not come from the random numbers of the noise of hard');
    });
  });
  assert.ok(hard.every((game) => game.noise.length === Game.MAX_COOKS));
});

test('hardcore: the temperature law and the group come after the other random numbers of a game, thus the other levels keep their games and their noise', () => {
  for (const seed of [18, 19, 20]) {
    for (const level of ['easy', 'medium', 'hard']) {
      const random = seededRandom(seed);
      const game = Game.newGame(random, level);
      const again = seededRandom(seed);
      const recipe = Recipe.newRecipe(again, level);
      const draws = Array.from({ length: Game.MAX_COOKS }, () => again());
      assert.deepEqual(game.recipe, recipe);
      assert.deepEqual(game.noise, level === 'hard' ? draws.map((draw) => 0.9 + (1.1 - 0.9) * draw) : null);
      const hardcore = Recipe.newHardcoreValues(again);
      assert.equal(random(), again(), `${level}: a game does not use the random numbers of the law of the temperature and of the group`);
      const twin = Game.newGame(seededRandom(seed), 'hardcore');
      assert.deepEqual(twin.recipe, { ...recipe, activeControls: twin.recipe.activeControls, ...hardcore });
      assert.deepEqual(twin.noise, draws.map((draw) => 2 * draw - 1));
    }
  }
});

test('hardcore: each cook multiplies the quality by a factor from 1 - a to 1 + a, with a the smaller of 0.15 and 1 - q; thus only the best values show 100 %', () => {
  const random = seededRandom(22);
  const factors = [];
  const amplitudes = [];
  let best = 0;
  for (let index = 0; index < 300; index += 1) {
    let game = Game.newGame(random, 'hardcore');
    const start = Recipe.startChoice(game.recipe);
    const bestValues = Recipe.bestChoice(game.recipe);
    const nearBest = { ...bestValues, heatUpMinutes: bestValues.heatUpMinutes + 1 };
    for (const choice of [bestValues, start, start, ...choices(game, 26), nearBest]) {
      game = Game.cook(game, choice);
      const exact = Recipe.stoneQuality(game.recipe, choice);
      const { quality } = game.cooks.at(-1);
      const amplitude = Math.min(0.15, 1 - exact);
      if (exact === 1) {
        assert.equal(quality, 1, 'the best values do not give 100 %');
        best += 1;
      } else {
        assert.ok(quality >= exact * (1 - amplitude) - 1e-15 && quality <= exact * (1 + amplitude) + 1e-15, `${quality} for ${exact}`);
        assert.ok(quality < 1 && Game.percentText(quality) !== '100.0 %', `${exact} shows ${Game.percentText(quality)}`);
        if (exact > 0) {
          factors.push((quality / exact - 1) / amplitude);
          amplitudes.push(amplitude);
        }
      }
    }
    assert.notEqual(game.cooks[1].quality, game.cooks[2].quality, 'the same values give the same quality twice');
  }
  assert.ok(best >= 300, `${best} best stones`);
  assert.ok(Math.min(...factors) < -0.98 && Math.max(...factors) > 0.98, `noise shares from ${Math.min(...factors)} to ${Math.max(...factors)}`);
  assert.ok(Math.max(...amplitudes) === 0.15 && Math.min(...amplitudes) < 0.15, 'the amplitude of the noise does not go from 0.15 down near 100 %');
});

test('hardcore: the closest stone to the best values, 9, 10, 10, 10 and 10 parts for a best mix of 8, 9, 9, 9 and 9 parts, shows 99.9 % with each noise, with the mix in the hidden group or out of it; the best values show 100 %', () => {
  const random = seededRandom(23);
  for (const mixInGroup of [true, false]) {
    let game = Game.newGame(random, 'hardcore');
    while (game.recipe.liquids.length < 5 || game.recipe.minControls.includes('mix') !== mixInGroup) {
      game = Game.newGame(random, 'hardcore');
    }
    const recipe = { ...game.recipe, liquids: game.recipe.liquids.map((liquid, index) => ({ ...liquid, score: index === 0 ? 8 : 9 })) };
    const best = Recipe.bestChoice(recipe);
    const closest = { ...best, parts: [9, 10, 10, 10, 10] };
    const exact = Recipe.stoneQuality(recipe, closest);
    assert.ok(exact < 1 && exact > 1 - 1e-5, `mix in the group: ${mixInGroup}, quality ${exact}`);
    for (const share of [-1, -0.5, 0, 0.5, 1 - 2 ** -31]) {
      const noisy = { ...game, recipe, noise: Array(Game.MAX_COOKS).fill(share) };
      assert.equal(Game.cook(noisy, best).cooks[0].quality, 1);
      const { quality } = Game.cook(noisy, closest).cooks[0];
      assert.equal(Game.percentText(quality), '99.9 %', `mix in the group: ${mixInGroup}, share ${share}: ${quality}`);
    }
  }
});

test('the quality text rounds down, thus a stone below 100 % never shows 100 %', () => {
  assert.equal(Game.percentText(1), '100.0 %');
  assert.equal(Game.percentText(0.99999), '99.9 %');
  assert.equal(Game.percentText(0.29), '29.0 %');
  assert.equal(Game.percentText(0.0004), '0.0 %');
  assert.equal(Game.pointsText(0.4127), '41.2');
});
