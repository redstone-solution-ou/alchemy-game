'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Recipe, Game, View } = require('./page_scripts.js');
const { seededRandom } = require('./seeded_random.js');

function recipeOfPot(pot) {
  const random = seededRandom(21);
  return Array.from({ length: 60 }, () => Recipe.newRecipe(random)).find((recipe) => Recipe.types(recipe).pot === pot);
}

function gameOf(qualities, level = 'medium') {
  const choice = { parts: [5, 5, 5], heatUpMinutes: 30, temperature: 500, cookMinutes: 90, coolDownMinutes: 30, stoneGrams: 500 };
  return { level, recipe: null, noise: null, cooks: qualities.map((quality) => ({ quality, choice })) };
}

test('the − and + buttons change a value by one step, and stop at the ends of the control, where they are disabled', () => {
  const heatUp = Recipe.CONTROLS.heatUpMinutes;
  assert.equal(View.stepped(heatUp, 30, 1), 31);
  assert.equal(View.stepped(heatUp, 30, -1), 29);
  assert.equal(View.stepped(heatUp, heatUp.min, -1), heatUp.min);
  assert.equal(View.stepped(heatUp, heatUp.max, 1), heatUp.max);
  assert.equal(View.stepped(Recipe.CONTROLS.temperature, 500, 1), 510);
  assert.equal(View.stepped(Recipe.CONTROLS.parts, 0, -1), 0);
  assert.deepEqual(View.activeButtons(heatUp, 30), { less: true, more: true });
  assert.deepEqual(View.activeButtons(heatUp, heatUp.min), { less: false, more: true });
  assert.deepEqual(View.activeButtons(heatUp, heatUp.max), { less: true, more: false });
  assert.deepEqual(View.activeButtons(Recipe.CONTROLS.parts, 0), { less: false, more: true });
  assert.deepEqual(View.activeButtons(Recipe.CONTROLS.coolDownMinutes, 360), { less: true, more: false });
});

test('in each pot type, the cooking time goes from 5 min to the maximum of the pot in steps of 5 min, and its hint gives the maximum in one form', () => {
  const maximum = recipeOfPot('maximum');
  const control = Recipe.controlOf(maximum, 'cookMinutes');
  assert.equal(control.max, maximum.pot.maxCookMinutes);
  assert.equal(View.cookHint(control), `max ${maximum.pot.maxCookMinutes} min`);
  assert.equal(View.stepped(control, control.max, 1), control.max);
  assert.deepEqual(View.activeButtons(control, control.max), { less: true, more: false });
  for (const pot of ['rising', 'doubleDescent']) {
    const other = Recipe.controlOf(recipeOfPot(pot), 'cookMinutes');
    assert.deepEqual(other, { min: 5, max: 360, step: 5 });
    assert.equal(View.cookHint(other), 'max 360 min');
    assert.deepEqual(View.activeButtons(other, 360), { less: true, more: false });
  }
  assert.equal(Recipe.controlOf(maximum, 'temperature'), Recipe.CONTROLS.temperature);
});

test('the track fill goes from 0 % at the start of a control to 100 % at its end', () => {
  const coolDown = Recipe.CONTROLS.coolDownMinutes;
  assert.equal(View.trackFill(coolDown, 0), 0);
  assert.equal(View.trackFill(coolDown, 90), 25);
  assert.equal(View.trackFill(coolDown, 360), 100);
});

test('each value shows its unit, a cool-down of 0 min removes the stone at once, and from 60 min the cooking time and the cool-down time also show the hours', () => {
  assert.equal(View.valueText('heatUpMinutes', 30), '30 min');
  assert.equal(View.valueText('heatUpMinutes', 60), '60 min');
  assert.equal(View.valueText('temperature', 500), '500 °C');
  assert.equal(View.valueText('stoneGrams', 500), '500 g');
  assert.equal(View.valueText('cookMinutes', 55), '55 min');
  assert.equal(View.valueText('cookMinutes', 60), '60 min · 1 h');
  assert.equal(View.valueText('cookMinutes', 135), '135 min · 2 h 15 min');
  assert.equal(View.valueText('cookMinutes', 360), '360 min · 6 h');
  assert.equal(View.valueText('coolDownMinutes', 0), '0 min · stone out at once');
  assert.equal(View.valueText('coolDownMinutes', 59), '59 min');
  assert.equal(View.valueText('coolDownMinutes', 61), '61 min · 1 h 1 min');
  assert.equal(View.valueText('coolDownMinutes', 359), '359 min · 5 h 59 min');
  assert.deepEqual(View.valueParts('coolDownMinutes', 0), { text: '0 min', note: '· stone out at once' });
  assert.deepEqual(View.valueParts('cookMinutes', 135), { text: '135 min', note: '· 2 h 15 min' });
  assert.deepEqual(View.valueParts('stoneGrams', 1000), { text: '1000 g', note: '' });
});

test('each liquid shows its parts and its share of the mix', () => {
  assert.equal(View.partsText(5, 0.25), '5 parts · 25 %');
  assert.equal(View.partsText(1, 1 / 3), '1 part · 33 %');
  assert.equal(View.partsText(0, 0), '0 parts · 0 %');
});

test('in the schedule picture, the width of each part is its time divided by the sum of the 3 times', () => {
  assert.deepEqual(
    View.schedulePicture({ heatUpMinutes: 60, temperature: 900, cookMinutes: 30, coolDownMinutes: 30 }),
    { heatUp: 50, cooking: 25, coolDown: 25, height: 1 },
  );
  assert.deepEqual(
    View.schedulePicture({ heatUpMinutes: 0, temperature: 450, cookMinutes: 5, coolDownMinutes: 0 }),
    { heatUp: 0, cooking: 100, coolDown: 0, height: 0.5 },
  );
  assert.deepEqual(
    View.schedulePicture({ heatUpMinutes: 10, temperature: 450, cookMinutes: 5, coolDownMinutes: 185 }),
    { heatUp: 5, cooking: 2.5, coolDown: 92.5, height: 0.5 },
  );
});

test('the stone is gray before a cook, and its color goes from gray to yellow with the quality', () => {
  assert.equal(View.stoneColor(null), '#b9b4c7');
  assert.equal(View.stoneColor(0), '#b9b4c7');
  assert.equal(View.stoneColor(0.5), '#dcbd7c');
  assert.equal(View.stoneColor(1), '#ffc531');
});

test('the Cook button gives the number of the next stone of 30, asks for a liquid when the pot is empty, and after 30 cooks starts a new game in the next level', () => {
  let game = Game.newGame(seededRandom(31));
  const choice = Recipe.startChoice(game.recipe);
  assert.equal(View.cookButtonText(game, true, 'medium'), 'Cook stone 1 of 30');
  assert.equal(View.cookButtonText(game, false, 'medium'), 'Add a liquid to cook');
  game = Game.cook(Game.cook(game, choice), choice);
  assert.equal(View.cookButtonText(game, true, 'hard'), 'Cook stone 3 of 30');
  for (let index = 2; index < 30; index += 1) {
    game = Game.cook(game, choice);
  }
  assert.equal(View.cookButtonText(game, true, 'medium'), 'New game · Medium');
  assert.equal(View.cookButtonText(game, false, 'hard'), 'New game · Hard');
  assert.equal(View.newGameText('easy'), 'New game · Easy');
  assert.equal(View.cookButtonText(game, true, 'hardcore'), 'New game · Hardcore');
});

test('the goal line gives the level of the game, and the hint of the level choice gives the rule of the level', () => {
  assert.equal(View.goalText(gameOf([], 'medium')), 'Medium game. Find the hidden recipe in 30 cooks.');
  assert.equal(View.goalText(gameOf([0.5], 'easy')), 'Easy game. Find the hidden recipe in 30 cooks.');
  assert.equal(View.levelHint(gameOf([], 'easy'), 'easy'), '3 of the 6 controls change the quality.');
  assert.equal(View.levelHint(gameOf([], 'medium'), 'medium'), 'All the controls change the quality.');
  assert.equal(View.levelHint(gameOf([], 'hard'), 'hard'), 'As medium, and each quality has a noise of ±10 %.');
  assert.equal(View.goalText(gameOf([], 'hardcore')), 'Hardcore game. Find the hidden recipe in 30 cooks.');
  assert.equal(View.levelHint(gameOf([], 'hardcore'), 'hardcore'), 'In a hidden group of 3 controls, only the worst one counts. Each quality has a noise of up to ±15 %, smaller near 100 %.');
});

test('after the first cook, a new level is for the next game, and the hint says so', () => {
  assert.equal(View.levelHint(gameOf([0.5], 'medium'), 'hard'), 'Hard starts with the next game.');
  assert.equal(View.levelHint(gameOf([0.5, 0.6], 'hard'), 'easy'), 'Easy starts with the next game.');
  assert.equal(View.levelHint(gameOf([0.5], 'medium'), 'medium'), 'All the controls change the quality.');
  assert.equal(View.levelHint(gameOf([0.5], 'hard'), 'hardcore'), 'Hardcore starts with the next game.');
});

test('after a cook, the result line compares the stone with the best stone before it, and after 30 cooks it gives the points', () => {
  const qualities = [0.075, 0.097, 0.089, 0.097, ...Array(26).fill(0.02)];
  const line = (count) => View.resultLine(gameOf(qualities.slice(0, count)));
  assert.deepEqual(line(0), { tone: '', arrow: '', text: 'Cook your first stone.' });
  assert.deepEqual(line(1), { tone: 'better', arrow: '▲', text: 'New best' });
  assert.deepEqual(line(2), { tone: 'better', arrow: '▲', text: 'New best, +2.2' });
  assert.deepEqual(line(3), { tone: 'worse', arrow: '▼', text: '0.8 below your best' });
  assert.deepEqual(line(4), { tone: '', arrow: '', text: 'Same as your best' });
  assert.deepEqual(line(5), { tone: 'worse', arrow: '▼', text: '7.7 below your best' });
  assert.deepEqual(line(29), { tone: 'worse', arrow: '▼', text: '7.7 below your best' });
  assert.deepEqual(line(30), { tone: '', arrow: '', text: 'Game over. Points: 9.7' });
});

test('each stone card compares the stone with the stone before it', () => {
  const { cooks } = gameOf([0.075, 0.097, 0.089, 0.089]);
  assert.deepEqual(View.stoneChange(cooks, 0), { tone: '', arrow: '', text: 'First stone' });
  assert.deepEqual(View.stoneChange(cooks, 1), { tone: 'better', arrow: '▲', text: '+2.2 from stone 1' });
  assert.deepEqual(View.stoneChange(cooks, 2), { tone: 'worse', arrow: '▼', text: '0.8 below stone 2' });
  assert.deepEqual(View.stoneChange(cooks, 3), { tone: '', arrow: '', text: 'Same as stone 3' });
});

test('when 2 stones are less than 0.1 points apart, the result line and the stone card say "<0.1" in both directions, also when the 2 stones show the same quality', () => {
  const qualities = [0.4231, 0.4237, 0.4232, 0.4241, 0.4239];
  const line = (count) => View.resultLine(gameOf(qualities.slice(0, count)));
  assert.deepEqual(line(2), { tone: 'better', arrow: '▲', text: 'New best, +<0.1' });
  assert.deepEqual(line(3), { tone: 'worse', arrow: '▼', text: '<0.1 below your best' });
  assert.deepEqual(line(4), { tone: 'better', arrow: '▲', text: 'New best, +<0.1' });
  const { cooks } = gameOf(qualities);
  assert.deepEqual(View.stoneChange(cooks, 1), { tone: 'better', arrow: '▲', text: '+<0.1 from stone 1' });
  assert.deepEqual(View.stoneChange(cooks, 2), { tone: 'worse', arrow: '▼', text: '<0.1 below stone 2' });
  assert.deepEqual(View.stoneChange(cooks, 3), { tone: 'better', arrow: '▲', text: '+<0.1 from stone 3' });
  assert.deepEqual(View.stoneChange(cooks, 4), { tone: 'worse', arrow: '▼', text: '<0.1 below stone 4' });
  assert.equal(View.stoneChange(gameOf([0.12401, 0.125]).cooks, 1).text, '+<0.1 from stone 1');
  assert.equal(View.stoneChange(gameOf([0.124, 0.125]).cooks, 1).text, '+0.1 from stone 1');
  assert.equal(View.stoneChange(gameOf([0.4212, 0.4199]).cooks, 1).text, '0.2 below stone 1');
});

test('the row of each stone shows "★ Best", or its short difference from the stone before it', () => {
  const game = gameOf([0.075, 0.097, 0.089, 0.089, 0.0891, 0.0, 1]);
  const { cooks } = game;
  const mark = (index, best = Game.bestStone({ ...game, cooks: cooks.slice(0, 6) })) => View.stoneMark(cooks, index, best);
  assert.deepEqual(mark(0), { tone: '', arrow: '', text: '' });
  assert.deepEqual(mark(1), { tone: 'best', arrow: '★', text: 'Best' });
  assert.deepEqual(mark(2), { tone: 'worse', arrow: '▼', text: '0.8' });
  assert.deepEqual(mark(3), { tone: '', arrow: '', text: 'Same' });
  assert.deepEqual(mark(4), { tone: 'better', arrow: '▲', text: '<0.1' });
  assert.deepEqual(mark(5), { tone: 'worse', arrow: '▼', text: '8.9' });
  assert.deepEqual(mark(6, cooks[6]), { tone: 'best', arrow: '★', text: 'Best' });
  assert.deepEqual(mark(0, cooks[0]), { tone: 'best', arrow: '★', text: 'Best' });
  assert.deepEqual(View.stoneMark(gameOf([0, 1, 0]).cooks, 2, gameOf([0, 1, 0]).cooks[1]), { tone: 'worse', arrow: '▼', text: '100.0' });
});

test('the history shows the best stone first, then the other stones, the newest first', () => {
  const { cooks } = gameOf([0.2, 0.5, 0.3, 0.1]);
  assert.deepEqual(View.stoneOrder(cooks, cooks[1]), [1, 3, 2, 0]);
  assert.deepEqual(View.stoneOrder(cooks, cooks[3]), [3, 2, 1, 0]);
  assert.deepEqual(View.stoneOrder(cooks, cooks[0]), [0, 3, 2, 1]);
  assert.deepEqual(View.stoneOrder([], null), []);
});

test('the chart has a bar for each of the 30 cooks, with a hidden text, and the label "★ points" above the bar of the best stone', () => {
  const game = gameOf([0.2, 0.338, 0.1]);
  const best = Game.bestStone(game);
  assert.equal(View.slotText(game.cooks[1], 1, best), 'Stone 2: 33.8 %, best');
  assert.equal(View.slotText(game.cooks[0], 0, best), 'Stone 1: 20.0 %');
  assert.equal(View.slotText(undefined, 29, best), 'Stone 30: not cooked yet');
  assert.deepEqual(View.bestLabel(game.cooks, best), { text: '★ 33.8', center: 1.5 / 30 });
  assert.deepEqual(View.bestLabel([], null), null);
  const full = gameOf([...Array(29).fill(0.1), 1]);
  assert.deepEqual(View.bestLabel(full.cooks, Game.bestStone(full)), { text: '★ 100.0', center: 29.5 / 30 });
});

test('each stone card marks the values and the parts that changed from the stone before', () => {
  const before = { parts: [5, 5, 5], heatUpMinutes: 30, temperature: 500, cookMinutes: 90, coolDownMinutes: 30, stoneGrams: 500 };
  const after = { ...before, parts: [8, 5, 1], coolDownMinutes: 0, stoneGrams: 250 };
  assert.deepEqual(View.changes(after, before), { values: ['coolDownMinutes', 'stoneGrams'], parts: [true, false, true] });
  assert.deepEqual(View.changes(before, null), { values: [], parts: [false, false, false] });
});

test('the stone in the pot has the color of the newest stone cooked with the same values, else it is gray', () => {
  const game = gameOf([0.5]);
  const same = { ...game.cooks[0].choice, parts: [...game.cooks[0].choice.parts] };
  assert.equal(View.potStoneColor(game.cooks, same), View.stoneColor(0.5));
  assert.equal(View.potStoneColor(gameOf([0.5, 0.7], 'hard').cooks, same), View.stoneColor(0.7));
  assert.equal(View.potStoneColor(game.cooks, { ...same, stoneGrams: 510 }), View.stoneColor(null));
  assert.equal(View.potStoneColor(game.cooks, { ...same, parts: [5, 5, 4] }), View.stoneColor(null));
  assert.equal(View.potStoneColor([], same), View.stoneColor(null));
});
