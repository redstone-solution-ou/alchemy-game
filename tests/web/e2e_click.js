'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { Recipe, Game, View } = require('./page_scripts.js');
const { seededRandom } = require('./seeded_random.js');

const GAME_DIR = path.resolve(__dirname, '..', '..', 'web');
const SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';
const CONTENT_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const LOGIN_COOKIE = 'login';
const LOGIN_TOKEN = 'e2e-login';
const SEED = 2026;
const MAX_COOKS = Game.MAX_COOKS;
const NEW_GAMES_FOR_TYPES = 400;
const COOK_MILLISECONDS = 600;
const DOUBLE_TAP_MILLISECONDS = 500;
const HOLD = { delay: 400, every: 125 };
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const NARROW_DESKTOP = { width: 900, height: 900 };
const NARROW_PHONES = [360, 375];
const SMALLEST_SCREEN = 320;
const SMALL_PHONE_BELOW = 360;
const SMALLEST_TARGET = 48;
const SMALLEST_FONT = 16;
const LARGEST_POT_PANEL = 150;
const DESKTOP_LEFT_COLUMN = 380;
const THUMB = 48;
const COOKING_TEXT = 'Cooking…';
const MOST_LIQUIDS = 5;
const SMALLEST_TRACK = 120;
const LAYOUT_STEP = 10;
const SCROLL_STEP = 20;
const SIDE_COLUMN_GAP = 16;
const MOST_TAB_STOPS = 300;
const COOK_BUTTONS = '#side-cook, #cook';
const TWO_COLUMNS_FROM = 1120;
const KEYBOARD_WIDTHS = [SMALLEST_SCREEN, PHONE.width, NARROW_DESKTOP.width - 1, NARROW_DESKTOP.width, TWO_COLUMNS_FROM - 1, TWO_COLUMNS_FROM, DESKTOP.width];
const CARD_NAMES = { top: 'header', 'side-cook': 'left column', 'cook-bar': 'Cook bar', bottom: 'end of the page' };
const NAMED_WIDTHS = [SMALLEST_SCREEN, ...NARROW_PHONES, PHONE.width, 900, 1000, 1100, 1280];
const CHART = { phone: { height: 40, room: 18 }, desktop: { height: 64, room: 42 } };
const SUMMARY_HEIGHT = 56;
const LEVEL_HEIGHT = 48;
const LEVEL_FONT = 18;
const LEVEL_SPACE = 8;
const LEVEL_ROW_GAP = 8;
const NO_TAP_HIGHLIGHT = 'rgba(0, 0, 0, 0)';
const ICON_SIZES = { flask: [24, 28], smallPhone: { pot: [56, 56] }, phone: { pot: [88, 88] }, desktop: { pot: [260, 260] } };
const LAYOUT_RULES = {
  smallestTrack: SMALLEST_TRACK, desktopFrom: NARROW_DESKTOP.width, phoneFrom: SMALL_PHONE_BELOW, icons: ICON_SIZES, chart: CHART, summaryHeight: SUMMARY_HEIGHT,
  level: { space: LEVEL_SPACE, font: LEVEL_FONT, rowGap: LEVEL_ROW_GAP },
};
const TALL_SCREEN = 1400;
const POT_CHANGES = ['stoneGrams', 'temperature', 'part-0'];
const CLOCK_PAUSE_MILLISECONDS = 1000;
const VALUE_KEYS = ['heatUpMinutes', 'temperature', 'cookMinutes', 'coolDownMinutes', 'stoneGrams'];
const QUALITY_CONTROLS = ['mix', ...VALUE_KEYS];
const LEVELS = ['easy', 'medium', 'hard', 'hardcore'];
const LEVEL_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', hardcore: 'Hardcore' };
const LEVEL_HINTS = {
  easy: '3 of the 6 controls change the quality.',
  medium: 'All the controls change the quality.',
  hard: 'As medium, and each quality has a noise of ±10 %.',
  hardcore: 'In a hidden group of 3 controls, only the worst one counts. Each quality has a noise of up to ±15 %, smaller near 100 %.',
};
const LEVEL_ROWS = [['easy', 'medium'], ['hard', 'hardcore']];
const HARDCORE_NOISE = 0.15;
const FILLER_PRESSES = [['stoneGrams', 'more'], ['heatUpMinutes', 'less'], ['temperature', 'more'], ['coolDownMinutes', 'more'], ['part-0', 'more'], ['cookMinutes', 'less']];
const OPEN_ROWS = { before: 6, numbers: [1, 4] };
const MAIN_GAMES = {
  desktop: { pot: 'maximum', stone: 'bestWeight', schedule: 'classic' },
  phone: { pot: 'doubleDescent', stone: 'doubleDescent', schedule: 'downToZero' },
};
const NEAR_BEST = { pot: 'maximum', stone: 'bestWeight' };
const EARLIER_BEST = {
  gramChanges: [-10, 10, -10, 0, ...Array(26).fill(-10)],
  results: ['▲ New best', '▲ New best, +<0.1', '▼ <0.1 below your best', '▲ New best, +<0.1', ...Array(25).fill('▼ <0.1 below your best'), 'Game over. Points: 100.0'],
  changes: ['First stone', '▲ +<0.1 from stone 1', '▼ <0.1 below stone 2', '▲ +<0.1 from stone 3', '▼ <0.1 below stone 4', ...Array.from({ length: 25 }, (_, index) => `Same as stone ${index + 5}`)],
  bestStones: [1, 2, 2, ...Array(27).fill(4)],
};
const TIE_GAME = {
  stones: ['best', 'best', 'lightest', 'best', ...Array(25).fill('lightest'), 'best'],
  results: ['▲ New best', 'Same as your best', '▼ 100.0 below your best', 'Same as your best', ...Array(25).fill('▼ 100.0 below your best'), 'Game over. Points: 100.0'],
  changes: ['First stone', 'Same as stone 1', '▼ 100.0 below stone 2', '▲ +100.0 from stone 3', '▼ 100.0 below stone 4', ...Array.from({ length: 24 }, (_, index) => `Same as stone ${index + 5}`), '▲ +100.0 from stone 29'],
  marks: ['★ Best', 'Same', '▼ 100.0', '▲ 100.0', '▼ 100.0', ...Array(24).fill('Same'), '▲ 100.0'],
};

function servedFile(root, url) {
  const name = path.normalize(decodeURIComponent(new URL(url, 'http://localhost').pathname));
  const file = path.join(root, name);
  const type = CONTENT_TYPES[path.extname(file)];
  return file.startsWith(root + path.sep) && type && fs.existsSync(file) ? { file, type } : null;
}

function loggedIn(request) {
  return (request.headers.cookie || '').split(/;\s*/).includes(`${LOGIN_COOKIE}=${LOGIN_TOKEN}`);
}

function startSandboxServer(root, answers) {
  const server = http.createServer((request, response) => {
    const found = servedFile(root, request.url);
    const status = !loggedIn(request) ? 401 : found ? 200 : 404;
    answers.push(`${request.url} ${status}`);
    if (status !== 200) {
      response.writeHead(status).end();
      return;
    }
    response.writeHead(200, { 'content-type': found.type, 'content-security-policy': SANDBOX, 'x-content-type-options': 'nosniff' });
    fs.createReadStream(found.file).pipe(response);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function watchErrors(page) {
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('requestfailed', (request) => errors.push(`failed request ${request.url()}`));
  return errors;
}

function watchRequests(page) {
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  return requests;
}

function checkOnlyThePage(requests, url, when) {
  assert.deepEqual(requests, [url], `${when}, the requests are not only the page itself: ${requests.join(', ')}`);
}

async function sandboxState(page) {
  return page.evaluate(() => {
    let storage = 'open';
    try {
      window.localStorage.getItem('x');
    } catch (error) {
      storage = `blocked (${error.name})`;
    }
    return { origin: window.origin, storage };
  });
}

function percent(text) {
  return Number.parseFloat(text);
}

function control(page, key) {
  return page.locator(`.control[data-key="${key}"]`);
}

function track(page, key) {
  return control(page, key).locator('input[type=range]');
}

function valueOf(page, key) {
  return control(page, key).locator('.value').textContent();
}

function stoneRow(page, number) {
  return page.locator('#stones > li').filter({ has: page.locator('.stone-name', { hasText: new RegExp(`^Stone ${number}$`) }) });
}

function cookButton(page) {
  return page.locator(COOK_BUTTONS).filter({ visible: true });
}

function levelLabel(page, level) {
  return page.locator('.level-option').filter({ has: page.locator(`input[value="${level}"]`) });
}

async function cookState(page) {
  const buttons = await page.locator(COOK_BUTTONS).evaluateAll((items) => items.map((item) => ({
    id: item.id, text: item.textContent, disabled: item.disabled, shown: item.getClientRects().length > 0,
  })));
  const shown = buttons.filter((button) => button.shown);
  assert.equal(shown.length, 1, `the page shows ${shown.length} Cook buttons`);
  const { text, disabled } = shown[0];
  for (const button of buttons) {
    assert.deepEqual({ text: button.text, disabled: button.disabled }, { text, disabled }, `#${button.id} does not show the state of the Cook button #${shown[0].id}`);
  }
  return { text, disabled };
}

async function press(player, locator) {
  await (player.touch ? locator.tap() : locator.click());
}

async function pressTimes(player, locator, times) {
  for (let index = 0; index < times; index += 1) {
    await press(player, locator);
  }
}

async function pressTwice(player, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (player.touch) {
    await player.page.touchscreen.tap(x, y);
    await player.page.touchscreen.tap(x, y);
  } else {
    await player.page.mouse.dblclick(x, y);
  }
}

async function touchLine(client, from, to, steps = 10) {
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let index = 1; index <= steps; index += 1) {
    const point = { x: from.x + ((to.x - from.x) * index) / steps, y: from.y + ((to.y - from.y) * index) / steps };
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function waitForScrollEnd(page) {
  let last = await page.evaluate(() => window.scrollY);
  for (let same = 0; same < 3;) {
    await page.waitForTimeout(100);
    const now = await page.evaluate(() => window.scrollY);
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

async function centredTrack(page, input) {
  await input.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(100);
  const box = await input.boundingBox();
  const share = await input.evaluate((element) => (element.valueAsNumber - Number(element.min)) / (Number(element.max) - Number(element.min)));
  return { box, share, y: box.y + box.height / 2, thumbX: box.x + THUMB / 2 + (box.width - THUMB) * share };
}

async function moveTrack(player, key, share) {
  const input = track(player.page, key);
  const place = await centredTrack(player.page, input);
  const target = place.box.x + THUMB / 2 + (place.box.width - THUMB) * share;
  if (player.touch) {
    await touchLine(player.client, { x: place.thumbX, y: place.y }, { x: target, y: place.y });
  } else {
    await player.page.mouse.click(target, place.y);
  }
  return valueOf(player.page, key);
}

async function pauseClock(page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + CLOCK_PAUSE_MILLISECONDS);
}

async function hold(player, locator, milliseconds) {
  const { page } = player;
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const box = await locator.boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await pauseClock(page);
  if (player.touch) {
    await player.client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  } else {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
  }
  await page.clock.runFor(milliseconds);
  if (player.touch) {
    await player.client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.up();
  }
  await page.clock.runFor(1000);
  await page.clock.resume();
}

function holdSteps(milliseconds) {
  return milliseconds < HOLD.delay ? 0 : 1 + Math.floor((milliseconds - HOLD.delay) / HOLD.every);
}

async function filledSlots(page) {
  return page.locator('#slots .slot.filled').count();
}

async function waitForCook(page, count) {
  await page.waitForFunction(([expected, cookingText, buttons]) => document.querySelectorAll('#slots .slot.filled').length >= expected
    && [...document.querySelectorAll(buttons)].every((button) => button.textContent !== cookingText), [count, COOKING_TEXT, COOK_BUTTONS]);
}

async function pageChoice(page) {
  return page.evaluate((keys) => {
    const value = (root) => root.querySelector('input[type=range]').valueAsNumber;
    const parts = [...document.querySelectorAll('#liquids .control')].map(value);
    return { parts, ...Object.fromEntries(keys.map((key) => [key, value(document.querySelector(`.control[data-key="${key}"]`))])) };
  }, VALUE_KEYS);
}

function expectedResultLine(player, quality, qualities) {
  const literal = View.resultLine(player.node);
  const text = `${literal.arrow ? `${literal.arrow} ` : ''}${literal.text}`;
  if (qualities.length === MAX_COOKS - 1) {
    assert.equal(text, `Game over. Points: ${Math.max(quality, ...qualities).toFixed(1)}`);
  } else if (qualities.length === 0) {
    assert.equal(text, '▲ New best');
  } else {
    const best = Math.max(...qualities);
    const gap = Math.abs(quality - best).toFixed(1);
    if (Number(gap) >= 0.2) {
      assert.equal(text, quality > best ? `▲ New best, +${gap}` : `▼ ${gap} below your best`);
    }
  }
  return text;
}

function resultLineInPage() {
  const line = document.getElementById('result-line');
  const style = getComputedStyle(line);
  return {
    text: line.textContent,
    lines: Math.round(line.getBoundingClientRect().height / Number.parseFloat(style.lineHeight)),
    font: Number.parseFloat(style.fontSize),
    panel: document.querySelector('.pot-panel').getBoundingClientRect().height,
  };
}

async function checkResultLineAt(page, width) {
  const line = await page.evaluate(resultLineInPage);
  assert.equal(line.lines, 1, `at ${width} px, the result line "${line.text}" is on ${line.lines} lines`);
  assert.ok(line.font >= SMALLEST_FONT, `at ${width} px, the result line "${line.text}" has a font of ${line.font} px`);
  assert.ok(width >= NARROW_DESKTOP.width || line.panel <= LARGEST_POT_PANEL, `at ${width} px, with the result line "${line.text}", the pot panel is ${line.panel} px high`);
  return line;
}

async function checkResultLineFits(player) {
  if (!player.touch) {
    return;
  }
  const { page } = player;
  const text = await page.locator('#result-line').textContent();
  const form = text.replace(/\d/g, '0');
  if (player.resultForms.has(form)) {
    player.resultLines.push({ text, checked: false });
    return;
  }
  const { widths } = await layoutWidths(page);
  const scrollY = await page.evaluate(() => window.scrollY);
  const lines = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: PHONE.height });
    lines.push({ ...(await checkResultLineAt(page, width)), width });
  }
  await page.setViewportSize(PHONE);
  await page.evaluate((top) => window.scrollTo(0, top), scrollY);
  assert.equal(new Set(lines.map((line) => line.text)).size, 1, 'the result line changed during the check');
  const panels = lines.filter((line) => line.width < NARROW_DESKTOP.width).map((line) => line.panel);
  player.resultForms.add(form);
  player.resultLines.push({ text, checked: true, height: Math.max(...panels), widths: widths.length });
}

async function rowStates(page) {
  return page.locator('#stones > li').evaluateAll((rows) => rows.map((row) => {
    const details = row.querySelector('details');
    const mark = details.querySelector('.stone-mark');
    return {
      name: details.querySelector('.stone-name').textContent,
      quality: details.querySelector('.stone-quality').textContent,
      mark: mark ? mark.textContent : '',
      open: details.open,
      best: details.classList.contains('best'),
    };
  }));
}

function expectedRows(game) {
  const { cooks } = game;
  const best = Game.bestStone(game);
  return View.stoneOrder(cooks, best).map((index) => {
    const mark = View.stoneMark(cooks, index, best);
    return { name: `Stone ${index + 1}`, quality: Game.percentText(cooks[index].quality), mark: `${mark.arrow ? `${mark.arrow} ` : ''}${mark.text}`, best: cooks[index] === best };
  });
}

async function checkRows(player, when) {
  const rows = await rowStates(player.page);
  assert.deepEqual(rows.map(({ open, ...row }) => row), expectedRows(player.node), `${when}: the rows of the stones`);
  return rows;
}

async function chartState(page) {
  return page.evaluate(() => {
    const label = document.getElementById('best-label');
    return {
      slots: [...document.querySelectorAll('#slots .slot')].map((slot) => ({
        text: slot.textContent,
        filled: slot.classList.contains('filled'),
        best: slot.classList.contains('best'),
        visibleText: [...slot.childNodes].filter((node) => !(node.classList && node.classList.contains('sr-only'))).map((node) => node.textContent).join(''),
        buttons: slot.querySelectorAll('button, a, input').length,
      })),
      label: label.hidden ? null : label.textContent,
    };
  });
}

async function checkChart(player, when) {
  const { cooks } = player.node;
  const best = Game.bestStone(player.node);
  const chart = await chartState(player.page);
  assert.deepEqual(chart.slots.map((slot) => slot.text), Array.from({ length: MAX_COOKS }, (_, index) => View.slotText(cooks[index], index, best)), `${when}: the hidden texts of the bars`);
  assert.deepEqual(chart.slots.map((slot) => [slot.filled, slot.best]), Array.from({ length: MAX_COOKS }, (_, index) => [index < cooks.length, cooks[index] === best && best !== null]));
  assert.ok(chart.slots.every((slot) => slot.visibleText === '' && slot.buttons === 0), `${when}: a bar has a text or a button`);
  assert.equal(chart.label, best === null ? null : `★ ${Game.pointsText(best.quality)}`, `${when}: the label of the best bar`);
}

async function cook(player, label, log, { twice = false, afterPress = null, result = null } = {}) {
  const { page } = player;
  const count = player.node.cooks.length;
  const qualities = player.node.cooks.map((stone) => Number(Game.pointsText(stone.quality)));
  assert.equal(await filledSlots(page), count);
  assert.deepEqual(await cookState(page), { text: `Cook stone ${count + 1} of ${MAX_COOKS}`, disabled: false });
  const choice = await pageChoice(page);
  player.node = Game.cook(player.node, choice);
  const expected = Game.percentText(player.node.cooks.at(-1).quality);
  const button = cookButton(page);
  await pauseClock(page);
  await (twice ? pressTwice(player, button) : press(player, button));
  assert.deepEqual(await cookState(page), { text: COOKING_TEXT, disabled: true }, 'a press on the Cook button does not start a cook');
  await checkResultLineFits(player);
  if (afterPress) {
    await afterPress();
  }
  await page.clock.runFor(COOK_MILLISECONDS - 1);
  assert.equal((await cookState(page)).text, COOKING_TEXT, `cook ${count + 1} ends before ${COOK_MILLISECONDS} ms`);
  await page.clock.runFor(1);
  assert.notEqual((await cookState(page)).text, COOKING_TEXT, `cook ${count + 1} does not end after ${COOK_MILLISECONDS} ms`);
  await page.clock.resume();
  await waitForCook(page, count + 1);
  assert.equal(await filledSlots(page), count + 1, twice ? 'a double tap gives one cook' : 'a press gives one cook');
  const shown = await page.locator('#last-quality').textContent();
  assert.equal(shown, expected, `cook ${count + 1}: the page shows ${shown}, and Node gives ${expected}`);
  const row = stoneRow(page, count + 1);
  assert.equal(await row.locator('.stone-quality').textContent(), shown);
  assert.equal(await row.locator('details').evaluate((details) => details.open), false, `the row of stone ${count + 1} does not start closed`);
  const text = await page.locator('#result-line').textContent();
  assert.equal(text, result || expectedResultLine(player, percent(shown), qualities), `cook ${count + 1}: the result line`);
  await checkChart(player, `after cook ${count + 1}`);
  assert.deepEqual((await page.evaluate(layoutInPage, LAYOUT_RULES)).faults, [], `after cook ${count + 1}, the layout`);
  await checkResultLineFits(player);
  log.push(`  cook ${count + 1} (${label}): ${shown}`);
  return percent(shown);
}

function newGameButton(player) {
  return Game.isOver(player.node) ? cookButton(player.page) : player.page.locator('#new-game');
}

async function startNewGame(player, button, { twice = false } = {}) {
  const afterGameOver = Game.isOver(player.node);
  await (twice ? pressTwice(player, button) : press(player, button));
  player.games += 1;
  player.node = Game.newGame(player.random, player.nextLevel);
  await checkNewGameMirror(player);
  if (afterGameOver) {
    await player.page.waitForTimeout(DOUBLE_TAP_MILLISECONDS);
  }
}

async function checkNewGameMirror(player) {
  const { page } = player;
  assert.deepEqual(await page.locator('#liquids .liquid-name').allTextContents(), player.node.recipe.liquids.map((liquid) => liquid.name), `game ${player.games}: the liquids of the page are not the liquids of Node`);
  assert.equal(await track(page, 'cookMinutes').getAttribute('max'), String(Recipe.controlOf(player.node.recipe, 'cookMinutes').max));
  assert.equal(await page.locator('#goal').textContent(), `${LEVEL_NAMES[player.node.level]} game. Find the hidden recipe in ${MAX_COOKS} cooks.`);
}

function typesText(recipe) {
  const { pot, stone, schedule } = Recipe.types(recipe);
  return `pot ${pot}, stone ${stone}, schedule ${schedule}`;
}

async function findGame(player, wanted, liquids = null) {
  for (let tries = 0; tries < NEW_GAMES_FOR_TYPES; tries += 1) {
    const types = Recipe.types(player.node.recipe);
    const count = player.node.recipe.liquids.length;
    if (Object.entries(wanted).every(([key, value]) => types[key] === value) && (liquids === null || count === liquids)) {
      return player.node.recipe;
    }
    await startNewGame(player, player.page.locator('#new-game'));
  }
  throw new Error(`no game with ${JSON.stringify(wanted)}${liquids === null ? '' : ` and ${liquids} liquids`} in ${NEW_GAMES_FOR_TYPES} new games`);
}

async function setTrack(page, key, value) {
  const input = track(page, key);
  await input.fill(String(value));
  assert.equal(Number(await input.inputValue()), value, `the ${key} track cannot take the value ${value}`);
}

async function setChoice(page, choice) {
  for (const [index, part] of choice.parts.entries()) {
    await setTrack(page, `part-${index}`, part);
  }
  for (const key of VALUE_KEYS) {
    await setTrack(page, key, choice[key]);
  }
}

function choiceText(choice) {
  return `parts ${choice.parts.join(' ')}, heat-up ${choice.heatUpMinutes} min, ${choice.temperature} °C, cooking ${choice.cookMinutes} min,`
    + ` cool-down ${choice.coolDownMinutes} min, ${choice.stoneGrams} g`;
}

async function checkBestWeights(page, recipe, log) {
  const cook = Recipe.controlOf(recipe, 'cookMinutes');
  const weights = [];
  for (let minutes = cook.min; minutes <= cook.max; minutes += cook.step) {
    await setTrack(page, 'cookMinutes', minutes);
    weights.push(Recipe.bestStoneGrams(recipe, minutes));
    await setTrack(page, 'stoneGrams', weights.at(-1));
  }
  log.push(`  each cooking time from ${cook.min} to ${cook.max} min, on the ${cook.step} min steps: the weight track takes its best weight`
    + ` (${Math.min(...weights)} to ${Math.max(...weights)} g)`);
}

async function setBestStone(player, log) {
  const { page } = player;
  const { recipe } = player.node;
  if (Recipe.types(recipe).stone === 'bestWeight') {
    await checkBestWeights(page, recipe, log);
  }
  const best = Recipe.bestChoice(recipe);
  await setChoice(page, best);
  return `the hidden best values, set with the controls: ${choiceText(best)}`;
}

async function potState(page) {
  return page.evaluate(([cookingText, buttons]) => {
    const stone = document.getElementById('stone');
    return {
      cooking: [...document.querySelectorAll(buttons)].every((button) => button.textContent === cookingText),
      potion: document.getElementById('potion').style.fill,
      size: stone.getAttribute('transform'),
      flames: document.getElementById('flames').style.getPropertyValue('--flame'),
      color: stone.style.getPropertyValue('--stone'),
      animation: getComputedStyle(document.querySelector('.stone-dip')).animationDuration,
    };
  }, [COOKING_TEXT, COOK_BUTTONS]);
}

async function cookAndChangeValues(player, names, log) {
  const { page } = player;
  const controls = POT_CHANGES.map((key) => control(page, key));
  const before = await potState(page);
  let during = null;
  await cook(player, 'start values', log, {
    afterPress: async () => {
      for (const item of controls) {
        await press(player, item.locator('button.more'));
      }
      during = await potState(page);
    },
  });
  const cooked = View.stoneColor(player.node.cooks[0].quality);
  const after = await potState(page);
  assert.equal(during.cooking, true, 'the cook ended before the check of the pot');
  assert.deepEqual(during, { ...before, cooking: true, color: cooked, animation: `${COOK_MILLISECONDS / 1000}s` }, 'a change of a control during the cook changes the pot or the stone');
  for (const part of ['potion', 'size', 'flames']) {
    assert.notEqual(after[part], before[part], `after the cook, the pot does not show the new values (${part})`);
  }
  assert.equal(after.color, View.stoneColor(null), 'after the cook, the stone of the new values is not gray');
  for (const item of controls) {
    await press(player, item.locator('button.less'));
  }
  assert.deepEqual(await potState(page), { ...before, color: cooked });
  log.push(`  during cook 1, + on the weight, the temperature and ${names[0]}: the potion, the stone and the flames keep the values of cook 1,`
    + ` and the stone gets the color of its quality. The animation is ${COOK_MILLISECONDS / 1000} s, and the cook ends after ${COOK_MILLISECONDS} ms.`
    + ' After the cook, the pot shows the new values. Then − on each control.');
}

async function checkSchedulePicture(page, log) {
  const choice = await pageChoice(page);
  const picture = View.schedulePicture(choice);
  const xs = await page.locator('#heat-line').evaluate((line) => line.getAttribute('points').split(' ').map((point) => Number(point.split(',')[0])));
  const expected = [0, picture.heatUp, 100 - picture.coolDown, 100];
  xs.forEach((x, index) => assert.ok(Math.abs(x - expected[index]) < 0.01, `the schedule picture: ${xs.join(', ')}, not ${expected.join(', ')}`));
  log.push(`  schedule picture of heat-up ${choice.heatUpMinutes} min, cooking ${choice.cookMinutes} min and cool-down ${choice.coolDownMinutes} min:`
    + ` the 3 parts are ${picture.heatUp.toFixed(1)} %, ${picture.cooking.toFixed(1)} % and ${picture.coolDown.toFixed(1)} % of the width`);
}

async function checkHold(player, log) {
  const { page } = player;
  const weight = control(page, 'stoneGrams');
  const more = weight.locator('button.more');
  await setTrack(page, 'stoneGrams', 500);
  await hold(player, more, 1000);
  assert.equal(await valueOf(page, 'stoneGrams'), `${500 + 10 * holdSteps(1000)} g`, 'a hold of 1 s on + of the weight');
  await setTrack(page, 'stoneGrams', 960);
  await hold(player, more, 2000);
  assert.equal(await valueOf(page, 'stoneGrams'), '1000 g', 'a hold on + stops at the end of the range');
  assert.equal(await more.isDisabled(), true);
  await press(player, weight.locator('button.less'));
  assert.equal(await valueOf(page, 'stoneGrams'), '990 g', 'a tap on − after a hold');
  await setTrack(page, 'stoneGrams', 500);
  log.push(`  hold on + of the weight: ${holdSteps(1000)} steps in 1 s (the first after ${HOLD.delay} ms, then 1 each ${HOLD.every} ms), and no step at the release`
    + ` or after it. A hold from 960 g stops at 1000 g, where + is disabled. Then a tap on − gives 1 step.`);
}

async function fillerCook(player, number, log) {
  const { page } = player;
  const [key, direction] = FILLER_PRESSES[number % FILLER_PRESSES.length];
  const first = control(page, key).locator(`button.${direction}`);
  const other = control(page, key).locator(`button.${direction === 'more' ? 'less' : 'more'}`);
  const button = (await first.isDisabled()) ? other : first;
  await press(player, button);
  return cook(player, `${(await button.getAttribute('aria-label')).toLowerCase()}`, log);
}

async function openRow(player, number) {
  const row = stoneRow(player.page, number);
  if (!(await row.locator('details').evaluate((details) => details.open))) {
    await press(player, row.locator('summary'));
  }
  assert.equal(await row.locator('details').evaluate((details) => details.open), true, `a tap on the row of stone ${number} does not open it`);
}

async function playMainGame(player, log) {
  const { page } = player;
  const liquids = page.locator('#liquids .control');
  const count = await liquids.count();
  const names = await liquids.locator('.liquid-name').allTextContents();
  assert.deepEqual(await liquids.locator('.value').allTextContents(), Array(count).fill(`5 parts · ${Math.round(100 / count)} %`));
  assert.equal(await valueOf(page, 'coolDownMinutes'), '30 min');
  log.push(`  liquids: ${names.join(', ')}. Cooking time: ${await control(page, 'cookMinutes').locator('.hint').textContent()}. Hidden types: ${typesText(player.node.recipe)}`);
  const middle = Array(count).fill(5);
  const lastAtZero = [8, ...middle.slice(1, -1), 0];
  const lastAtTwo = [8, ...middle.slice(1, -1), 2];
  const cookedParts = [middle, lastAtZero, lastAtZero, lastAtTwo];
  const colors = player.node.recipe.liquids.map((liquid) => liquid.color);
  await cookAndChangeValues(player, names, log);
  await pressTimes(player, liquids.first().locator('button.more'), 3);
  await pressTimes(player, liquids.last().locator('button.less'), 5);
  assert.equal(await liquids.last().locator('button.less').isDisabled(), true);
  await cook(player, `3 more ${names[0]}, ${names.at(-1)} from 5 to 0, ${player.touch ? 'double tap' : 'double click'} on Cook`, log, { twice: true });
  const temperature = await moveTrack(player, 'temperature', 0.2);
  await cook(player, `${player.touch ? 'drag' : 'click'} on the temperature track: ${temperature}`, log);
  const coolDownLess = control(page, 'coolDownMinutes').locator('button.less');
  await hold(player, coolDownLess, 5000);
  assert.equal(await valueOf(page, 'coolDownMinutes'), '0 min · stone out at once', 'a hold of 5 s on − of the cool-down time from 30 min');
  assert.equal(await coolDownLess.isDisabled(), true);
  await pressTimes(player, liquids.last().locator('button.more'), 2);
  await checkSchedulePicture(page, log);
  await cook(player, `hold on − of the cool-down time: 30 min to 0 min · stone out at once, ${names.at(-1)} from 0 to 2`, log);
  await checkHold(player, log);
  await checkKeyboardOrder(player, 'before cook 5', log);
  for (let number = 5; number < MAX_COOKS; number += 1) {
    if (number === OPEN_ROWS.before) {
      for (const row of OPEN_ROWS.numbers) {
        await openRow(player, row);
      }
    }
    await fillerCook(player, number, log);
    if (number === OPEN_ROWS.before) {
      const open = (await rowStates(page)).filter((row) => row.open).map((row) => row.name);
      assert.deepEqual(open.sort(), OPEN_ROWS.numbers.map((row) => `Stone ${row}`).sort(), 'a cook does not keep the open rows open');
      log.push(`  before cook ${number}, a tap opens the rows of stones ${OPEN_ROWS.numbers.join(' and ')}. After the cook, these rows stay open, and the new row is closed.`);
    }
  }
  const quality = await cook(player, await setBestStone(player, log), log);
  assert.equal(quality, 100, 'the best possible stone does not show 100.0 %');
  return { cookedParts, names, colors };
}

function layoutInPage({ smallestTrack, desktopFrom, phoneFrom, icons, chart, summaryHeight, level }) {
  const faults = [];
  const textRects = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  };
  const nodeRects = (node) => {
    const range = document.createRange();
    range.selectNode(node);
    return [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
  };
  const lineCount = (rects) => {
    const tops = [];
    rects.forEach((rect) => {
      if (!tops.some((top) => rect.top < top.bottom && top.top < rect.bottom)) {
        tops.push(rect);
      }
    });
    return tops.length;
  };
  const oneLine = (rects) => rects.every((rect) => rect.top < rects[0].bottom && rects[0].top < rect.bottom);
  const touch = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const anyTouch = (first, second) => first.some((a) => second.some((b) => touch(a, b)));
  const out = (rects, box) => rects.some((rect) => rect.left < box.left - 0.5 || rect.right > box.right + 0.5 || rect.top < box.top - 0.5 || rect.bottom > box.bottom + 0.5);
  const innerBox = (element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const px = (name) => Number.parseFloat(style[name]);
    return {
      left: box.left + px('borderLeftWidth') + px('paddingLeft'),
      right: box.right - px('borderRightWidth') - px('paddingRight'),
      top: box.top + px('borderTopWidth') + px('paddingTop'),
      bottom: box.bottom - px('borderBottomWidth') - px('paddingBottom'),
    };
  };
  if (document.documentElement.scrollWidth > window.innerWidth) {
    faults.push(`side scroll: the page is ${document.documentElement.scrollWidth} px wide`);
  }
  const tracks = [];
  for (const item of document.querySelectorAll('.control')) {
    const key = item.dataset.key;
    const labelElement = item.querySelector('.control-head label');
    const label = textRects(labelElement);
    const name = [...labelElement.childNodes].filter((node) => !node.classList || !node.classList.contains('hint')).flatMap(nodeRects);
    const value = textRects(item.querySelector('.control-head .value'));
    const width = item.querySelector('input[type=range]').getBoundingClientRect().width;
    tracks.push(width);
    if (anyTouch(label, value)) {
      faults.push(`${key}: the label touches the value`);
    }
    if (!oneLine(name)) {
      faults.push(`${key}: the label is on more than one line`);
    }
    if (out([...label, ...value], item.getBoundingClientRect())) {
      faults.push(`${key}: the label or the value goes out of the control`);
    }
    if (width < smallestTrack) {
      faults.push(`${key}: the track is ${Math.round(width)} px long`);
    }
  }
  const desktop = window.innerWidth >= desktopFrom;
  const layout = desktop ? icons.desktop : window.innerWidth >= phoneFrom ? icons.phone : icons.smallPhone;
  for (const [selector, [width, height]] of [['.flask', icons.flask], ['.pot', layout.pot]]) {
    document.querySelectorAll(selector).forEach((icon, index) => {
      const box = icon.getBoundingClientRect();
      if (box.width > 0 && (Math.abs(box.width - width) > 0.5 || Math.abs(box.height - height) > 0.5)) {
        faults.push(`${selector} ${index + 1}: ${box.width.toFixed(1)} x ${box.height.toFixed(1)} px, not ${width} x ${height} px`);
      }
    });
  }
  const rules = desktop ? chart.desktop : chart.phone;
  const chartBox = document.querySelector('.chart').getBoundingClientRect();
  if (Math.abs(chartBox.height - rules.height) > 0.5) {
    faults.push(`the chart is ${chartBox.height} px high, not ${rules.height} px`);
  }
  const slots = [...document.querySelectorAll('#slots .slot')];
  slots.forEach((slot, index) => {
    const box = slot.getBoundingClientRect();
    if (out([box], chartBox)) {
      faults.push(`bar ${index + 1} goes out of the chart`);
    }
    if (slot.classList.contains('filled')) {
      const quality = Number(slot.style.getPropertyValue('--quality'));
      const height = 6 + rules.room * quality;
      if (Math.abs(box.height - height) > 0.6) {
        faults.push(`bar ${index + 1}: ${box.height.toFixed(1)} px high, not ${height.toFixed(1)} px`);
      }
      if (Math.abs(box.bottom - chartBox.bottom) > 0.5) {
        faults.push(`bar ${index + 1} does not stand on the base of the chart`);
      }
    }
  });
  const best = document.querySelector('#slots .slot.best');
  if (best) {
    const labelElement = document.getElementById('best-label');
    const line = labelElement.getBoundingClientRect();
    const label = textRects(labelElement);
    const text = { left: Math.min(...label.map((rect) => rect.left)), right: Math.max(...label.map((rect) => rect.right)), top: line.top, bottom: line.bottom };
    const bar = best.getBoundingClientRect();
    if (!oneLine(label)) {
      faults.push('the label of the best bar is on more than one line');
    }
    if (out([text], chartBox)) {
      faults.push('the label of the best bar goes out of the chart');
    }
    if (text.right < bar.left || text.left > bar.right) {
      faults.push('the label is not above the best bar');
    }
    if (line.bottom > bar.top + 0.5) {
      faults.push('the label touches the best bar');
    }
  }
  for (const button of document.querySelectorAll('.cook, #new-game')) {
    const rects = textRects(button);
    if (rects.length > 0 && !oneLine(rects)) {
      faults.push(`the button "${button.textContent}" is on more than one line`);
    }
  }
  const levelSpaces = [];
  for (const face of document.querySelectorAll('.level-option span')) {
    const rects = textRects(face);
    const box = innerBox(face);
    if (!oneLine(rects) || out(rects, box)) {
      faults.push(`the level "${face.textContent}" does not stay on one line in its button`);
    }
    const space = Math.min(
      Math.min(...rects.map((rect) => rect.left)) - box.left,
      box.right - Math.max(...rects.map((rect) => rect.right)),
      Math.min(...rects.map((rect) => rect.top)) - box.top,
      box.bottom - Math.max(...rects.map((rect) => rect.bottom)),
    );
    levelSpaces.push(space);
    if (space < level.space) {
      faults.push(`the level "${face.textContent}" has ${(Math.floor(space * 10) / 10).toFixed(1)} px of space to the border of its button, not ${level.space} px or more`);
    }
    const font = Number.parseFloat(getComputedStyle(face).fontSize);
    if (font !== level.font) {
      faults.push(`the level "${face.textContent}" is ${font} px, not ${level.font} px`);
    }
  }
  const [easy, medium, hard, hardcore] = [...document.querySelectorAll('.level-option')].map((option) => option.getBoundingClientRect());
  if (easy.top !== medium.top || hard.top !== hardcore.top || hard.left !== easy.left || hard.top - easy.bottom < level.rowGap) {
    faults.push(`the level buttons are not in 2 rows of 2, ${level.rowGap} px or more apart`);
  }
  const rowWidths = [];
  for (const row of document.querySelectorAll('#stones > li')) {
    const details = row.querySelector('details');
    const summary = details.querySelector('summary');
    const title = summary.querySelector('.stone-name').textContent;
    const box = summary.getBoundingClientRect();
    rowWidths.push(box.width);
    if (box.height < summaryHeight - 0.5) {
      faults.push(`${title}: the row is ${box.height.toFixed(1)} px high`);
    }
    const parts = [...summary.querySelectorAll('.stone-name, .stone-quality, .stone-mark')];
    const rects = parts.flatMap(textRects);
    parts.forEach((part, index) => {
      if (!oneLine(textRects(part))) {
        faults.push(`${title}: "${part.textContent}" is on more than one line`);
      }
      parts.slice(index + 1).forEach((other) => {
        if (anyTouch(textRects(part), textRects(other))) {
          faults.push(`${title}: "${part.textContent}" touches "${other.textContent}"`);
        }
      });
    });
    const chevron = summary.querySelector('.chevron').getBoundingClientRect();
    if (out([...rects, chevron], innerBox(summary))) {
      faults.push(`${title}: a text of the row goes out of the row`);
    }
    const lines = lineCount([...rects, chevron]);
    const most = desktop ? 3 : window.innerWidth >= phoneFrom ? 1 : 2;
    if (lines > most) {
      faults.push(`${title}: the row is on ${lines} lines`);
    }
    if (details.open) {
      const card = innerBox(details);
      if (out([...details.querySelectorAll('.segment')].flatMap((segment) => [...segment.getClientRects()]), card)) {
        faults.push(`${title}: the mix bar goes out of the card`);
      }
      const walker = document.createTreeWalker(details, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.parentElement.closest('.sr-only') && out(textRects(node), card)) {
          faults.push(`${title}: the text "${node.textContent.trim()}" goes out of the card`);
        }
      }
      for (const term of details.querySelectorAll('.stone-liquids dt, .stone-values dt')) {
        if (anyTouch(textRects(term), textRects(term.nextElementSibling))) {
          faults.push(`${title}: "${term.textContent}" touches its value`);
        }
        if (!oneLine(textRects(term))) {
          faults.push(`${title}: "${term.textContent}" is on more than one line`);
        }
      }
    }
  }
  return { faults, shortestTrack: Math.round(Math.min(...tracks)), rowWidth: Math.round(Math.min(...rowWidths)), levelSpace: Math.floor(Math.min(...levelSpaces) * 10) / 10 };
}

function coversInPage(step) {
  const covers = [];
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const sticky = [...document.querySelectorAll('.pot-panel, .cook-bar, #side-cook, #cook')].filter((element) => element.getClientRects().length > 0);
  const others = [...document.querySelectorAll('.top, .mix-card, .cooking-card, .stone-card, .stones-card, .bottom')];
  const start = window.scrollY;
  const end = document.documentElement.scrollHeight - window.innerHeight;
  for (let y = 0; y < end + step; y += step) {
    window.scrollTo(0, Math.min(y, end));
    for (const element of sticky) {
      for (const other of others) {
        if (overlap(element.getBoundingClientRect(), other.getBoundingClientRect())) {
          const name = element.id ? `#${element.id}` : `.${element.classList[0]}`;
          covers.push(`${name} covers .${other.classList.contains('card') ? other.classList[1] : other.classList[0]} at the scroll position ${window.scrollY} px`);
        }
      }
    }
  }
  window.scrollTo(0, start);
  return covers;
}

function sideColumnInPage({ step, gap }) {
  const faults = [];
  const box = (selector) => document.querySelector(selector).getBoundingClientRect();
  const start = window.scrollY;
  const end = document.documentElement.scrollHeight - window.innerHeight;
  for (let y = 0; y < end + step; y += step) {
    window.scrollTo(0, Math.min(y, end));
    const [panel, cook] = [box('.pot-panel'), box('#side-cook')];
    const cardsBottom = Math.max(...['.mix-card', '.cooking-card', '.stone-card'].map((selector) => box(selector).bottom));
    if (Math.abs(cook.left - panel.left) > 1 || Math.abs(cook.right - panel.right) > 1 || Math.abs(cook.top - panel.bottom - gap) > 1) {
      faults.push(`at the scroll position ${window.scrollY} px, the Cook button is not ${gap} px below the pot panel`);
    }
    if (cardsBottom >= window.innerHeight && (panel.top < 0 || cook.bottom > window.innerHeight)) {
      faults.push(`at the scroll position ${window.scrollY} px, the cards of the controls fill the screen, but the pot panel or the Cook button is out of view`);
    }
  }
  window.scrollTo(0, start);
  return faults;
}

async function layoutWidths(page) {
  const starts = await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
    .flatMap((rule) => (rule.media ? [...rule.media.mediaText.matchAll(/(min|max)-width:\s*(\d+)px/g)] : []))
    .map(([, side, width]) => Number(width) + (side === 'max' ? 1 : 0)));
  const breakpoints = [...new Set(starts)].filter((width) => width > SMALLEST_SCREEN && width <= DESKTOP.width).sort((a, b) => a - b);
  const widths = new Set(NARROW_PHONES);
  for (let width = SMALLEST_SCREEN; width <= DESKTOP.width; width += LAYOUT_STEP) {
    widths.add(width);
  }
  breakpoints.forEach((width) => widths.add(width - 1).add(width));
  return { widths: [...widths].sort((a, b) => a - b), breakpoints };
}

function smallFontsInPage(smallestFont) {
  return [...document.body.querySelectorAll('*')]
    .filter((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ''))
    .map((element) => ({ element, size: Number.parseFloat(getComputedStyle(element).fontSize) }))
    .filter(({ size }) => size < smallestFont)
    .map(({ element, size }) => `${element.tagName.toLowerCase()}.${element.getAttribute('class')} ${size} px`);
}

async function openAllRows(player) {
  const count = await player.page.locator('#stones > li').count();
  for (let number = 1; number <= count; number += 1) {
    await openRow(player, number);
  }
}

async function checkLayouts(player, run, when, log, screenshots = {}) {
  const { page } = player;
  await openAllRows(player);
  const { widths, breakpoints } = await layoutWidths(page);
  const named = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: run.viewport.height });
    const layout = await page.evaluate(layoutInPage, LAYOUT_RULES);
    assert.deepEqual(layout.faults, [], `at ${width} px, ${when}`);
    assert.deepEqual(await page.evaluate(smallFontsInPage, SMALLEST_FONT), [], `at ${width} px, ${when}, a text is below ${SMALLEST_FONT} px`);
    const line = await checkResultLineAt(page, width);
    if (width >= NARROW_DESKTOP.width) {
      const covers = await page.evaluate(coversInPage, SCROLL_STEP);
      assert.equal(covers.length, 0, `at ${width} px, during a scroll: ${covers.slice(0, 3).join('; ')}`);
      const side = await page.evaluate(sideColumnInPage, { step: SCROLL_STEP, gap: SIDE_COLUMN_GAP });
      assert.equal(side.length, 0, `at ${width} px, during a scroll: ${side.slice(0, 3).join('; ')}`);
    }
    if (NAMED_WIDTHS.includes(width)) {
      const panel = width < NARROW_DESKTOP.width ? `, pot panel ${Math.round(line.panel)} px high` : '';
      named.push(`${width} px: tracks ${layout.shortestTrack} px or more, rows ${layout.rowWidth} px wide${panel}, level words ${layout.levelSpace} px or more from the border`);
    }
    if (screenshots[width]) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await addScreenshot(player, screenshots[width].label, screenshots[width].name, screenshots[width].fullPage);
    }
  }
  await page.setViewportSize(run.viewport);
  log.push(`  layout ${when}, all rows open, at ${widths.length} widths from ${SMALLEST_SCREEN} to ${DESKTOP.width} px (each ${LAYOUT_STEP} px,`
    + ` ${NARROW_PHONES.slice(1).join(' and ')} px, and each breakpoint of the page and 1 px below it: ${breakpoints.join(' and ')} px): each label of a control is on one line`
    + ` and does not touch its value, each track is ${SMALLEST_TRACK} px or more, each icon has its full size. The chart is ${CHART.phone.height} px high`
    + ` (${CHART.desktop.height} px from ${NARROW_DESKTOP.width} px), with 30 bars of 6 px + ${CHART.phone.room} px × quality (${CHART.desktop.room} px from ${NARROW_DESKTOP.width} px),`
    + ' and the label of the best bar is above that bar, in the chart. Each row is 56 px high or more, and its texts stay in it on one line each.'
    + ` From ${SMALL_PHONE_BELOW} to ${NARROW_DESKTOP.width - 1} px, each row is on one line. Each open row holds its mix bar and its texts.`
    + ` The level buttons are in 2 rows of 2, ${LEVEL_ROW_GAP} px or more apart. Each level word has ${LEVEL_SPACE} px or more of space to the border of its button, and is ${LEVEL_FONT} px.`
    + ` No text is below ${SMALLEST_FONT} px, the result line is on one line, no side scroll. Below ${NARROW_DESKTOP.width} px, the pot panel is ${LARGEST_POT_PANEL} px high or less.`
    + ` From ${NARROW_DESKTOP.width} px, during a scroll in steps of ${SCROLL_STEP} px, the pot panel and the Cook button cover no card and no header,`
    + ` and the Cook button stays ${SIDE_COLUMN_GAP} px below the pot panel`);
  log.push(`    ${named.join('; ')}`);
}

function longestValue(recipe, key, part) {
  const itemControl = Recipe.controlOf(recipe, key);
  const size = (value) => (part === 'number' ? [View.valueParts(key, value).text.length, View.valueText(key, value).length] : [View.valueText(key, value).length, 0]);
  let longest = itemControl.min;
  for (let value = itemControl.min; value <= itemControl.max; value += itemControl.step) {
    const [first, second] = size(value);
    const [bestFirst, bestSecond] = size(longest);
    if (first > bestFirst || (first === bestFirst && second >= bestSecond)) {
      longest = value;
    }
  }
  return longest;
}

async function checkLongestValues(player, run, log) {
  const { page } = player;
  const keys = await page.locator('#liquids .control').evaluateAll((items) => items.map((item) => item.dataset.key));
  const widest = await page.locator('#liquids .control').evaluateAll((items) => items
    .map((item) => ({ key: item.dataset.key, width: item.querySelector('.liquid-name').getBoundingClientRect().width }))
    .sort((a, b) => b.width - a.width)[0].key);
  const { widths } = await layoutWidths(page);
  const values = [];
  for (const key of VALUE_KEYS) {
    await setTrack(page, key, longestValue(player.node.recipe, key, 'number'));
    values.push(await valueOf(page, key));
  }
  for (const key of keys) {
    await setTrack(page, key, Recipe.CONTROLS.parts.max);
    for (const other of keys.filter((name) => name !== key)) {
      await setTrack(page, other, Recipe.CONTROLS.parts.min);
    }
    assert.equal(await valueOf(page, key), '10 parts · 100 %');
    for (const width of widths) {
      await page.setViewportSize({ width, height: run.viewport.height });
      const { faults } = await page.evaluate(layoutInPage, LAYOUT_RULES);
      assert.deepEqual(faults, [], `at ${width} px, with ${key} at 10 parts · 100 % and the other liquids at 0 parts`);
      if (width < SMALL_PHONE_BELOW) {
        const heights = await page.locator('#liquids .control-head').evaluateAll((heads) => heads.map((head) => Math.round(head.getBoundingClientRect().height * 10) / 10));
        assert.equal(new Set(heights).size, 1, `at ${width} px, the liquid controls do not have the same height: ${heights.join(', ')} px`);
      }
    }
    if (run.touch && key === widest) {
      await page.setViewportSize({ width: SMALLEST_SCREEN, height: TALL_SCREEN });
      await page.evaluate(() => window.scrollTo(0, 0));
      const name = await control(page, key).locator('.liquid-name').textContent();
      await addScreenshot(player, `mix card at ${SMALLEST_SCREEN} px, ${name} at 10 parts · 100 %`, `mix_${SMALLEST_SCREEN}_longest_values`, false, page.locator('.mix-card'));
      await addScreenshot(player, `cooking card at ${SMALLEST_SCREEN} px with the longest values`, `cooking_${SMALLEST_SCREEN}_longest_values`, false, page.locator('.cooking-card'));
    }
  }
  const notes = [];
  for (const key of VALUE_KEYS.filter((name) => longestValue(player.node.recipe, name, 'text') !== longestValue(player.node.recipe, name, 'number'))) {
    await setTrack(page, key, longestValue(player.node.recipe, key, 'text'));
    notes.push(await valueOf(page, key));
  }
  for (const width of widths) {
    await page.setViewportSize({ width, height: run.viewport.height });
    const { faults } = await page.evaluate(layoutInPage, LAYOUT_RULES);
    assert.deepEqual(faults, [], `at ${width} px, with ${notes.join(', ')}`);
  }
  await page.setViewportSize(run.viewport);
  log.push(`  longest numbers: ${values.join(', ')}, and each liquid in turn at 10 parts · 100 % (the other liquids at 0 parts). Then the longest notes: ${notes.join(', ')}.`
    + ` At each of the ${widths.length} widths, the layout check of the line above passes.`
    + ` Below ${SMALL_PHONE_BELOW} px, the share of each liquid is on a second line, thus all liquid controls have the same height.`);
}

function partsText(part) {
  return `${part} ${part === 1 ? 'part' : 'parts'}`;
}

async function stoneMix(page, number) {
  const row = stoneRow(page, number);
  const segments = await row.locator('.mix-bar .segment').evaluateAll((items) => items.map((segment) => ({
    color: segment.style.getPropertyValue('--liquid'),
    parts: segment.textContent,
    zero: segment.classList.contains('zero'),
    changed: segment.classList.contains('changed'),
    shown: segment.getBoundingClientRect().width > 0,
  })));
  const liquids = await row.locator('.stone-liquids > div').evaluateAll((items) => items.map((item) => {
    const [name, parts] = [item.querySelector('dt'), item.querySelector('dd')];
    return {
      color: name.querySelector('.flask').style.getPropertyValue('--liquid'),
      name: name.textContent,
      parts: parts.textContent,
      changed: parts.classList.contains('changed'),
      shown: [name, parts].every((element) => element.getBoundingClientRect().width > 0 && element.closest('.sr-only, [hidden]') === null),
    };
  }));
  return { segments, liquids };
}

async function checkStoneMixBars(player, { cookedParts, names, colors }, log) {
  for (const [index, parts] of cookedParts.entries()) {
    await openRow(player, index + 1);
    const before = cookedParts[Math.max(index - 1, 0)];
    const changed = parts.map((part, liquid) => part !== before[liquid]);
    assert.deepEqual(await stoneMix(player.page, index + 1), {
      segments: parts.map((part, liquid) => ({ color: colors[liquid], parts: String(part), zero: part === 0, changed: changed[liquid], shown: true })),
      liquids: parts.map((part, liquid) => ({ color: colors[liquid], name: names[liquid], parts: partsText(part), changed: changed[liquid], shown: true })),
    }, `the mix of stone ${index + 1}`);
  }
  log.push(`  open rows: the mix bar shows each liquid in its color, also with 0 parts. Below the bar, each liquid has its flask, its name and its parts,`
    + ` for example "${names[0]} ${partsText(cookedParts[1][0])}" in stone 2. Stone 2 marks ${names.at(-1)} 5 → 0, and stone 4 marks ${names.at(-1)} 0 → 2,`
    + ' in the bar and in the list.');
}

async function checkGameOver(player, played, log) {
  const { page } = player;
  const best = Game.bestStone(player.node);
  const points = Game.pointsText(best.quality);
  assert.equal(await page.locator('#result-line').textContent(), `Game over. Points: ${points}`);
  assert.deepEqual(await cookState(page), { text: `New game · ${LEVEL_NAMES[player.nextLevel]}`, disabled: false });
  assert.equal(await page.locator('#new-game').isVisible(), false);
  assert.equal(await filledSlots(page), MAX_COOKS);
  await checkChart(player, 'after 30 cooks');
  const rows = await checkRows(player, 'after 30 cooks');
  assert.equal(rows[0].name, `Stone ${player.node.cooks.indexOf(best) + 1}`);
  assert.ok(rows[0].best && rows[0].mark === '★ Best');
  const changedKeys = async (number) => {
    await openRow(player, number);
    return stoneRow(page, number).locator('.stone-values dd.changed').evaluateAll((items) => items.map((item) => item.dataset.key));
  };
  assert.deepEqual(await changedKeys(4), ['coolDownMinutes']);
  assert.deepEqual(await changedKeys(3), ['temperature']);
  log.push(`  points: ${points}, from the best of the 30 cooks. The Cook button shows "New game · ${LEVEL_NAMES[player.nextLevel]}".`
    + ` The chart has 30 bars and the label "★ ${points}" above bar ${player.node.cooks.indexOf(best) + 1}.`);
  log.push(`  rows: ${rows.length}, the best stone first (${rows[0].name}, yellow, "★ Best"), then the other stones, the newest first:`
    + ` ${rows.slice(0, 4).map((row) => `${row.name} ${row.quality} ${row.mark}`).join(' | ')} | …`);
  log.push('  each value that changed is marked: the cool-down time in stone 4, the temperature in stone 3');
  await checkStoneMixBars(player, played, log);
}

async function controlValues(page) {
  const main = (items) => items.map((item) => item.querySelector('.value').firstChild.textContent);
  const parts = await page.locator('#liquids .control').evaluateAll(main);
  return { parts: parts.map((text) => Number.parseInt(text, 10)), values: await page.locator('#cooking-controls .control, #stone-controls .control').evaluateAll(main) };
}

async function checkUseValues(player, log) {
  const { page } = player;
  await openRow(player, 4);
  const row = stoneRow(page, 4);
  const stone = {
    parts: await row.locator('.segment').evaluateAll((segments) => segments.map((segment) => Number(segment.lastChild.textContent))),
    values: await row.locator('.stone-values dd').allTextContents(),
  };
  assert.notDeepEqual(await controlValues(page), stone, 'before "Use these values", the controls show the values of stone 4');
  await press(player, row.locator('button.use'));
  assert.deepEqual(await controlValues(page), stone);
  assert.equal(await valueOf(page, 'coolDownMinutes'), '0 min · stone out at once');
  log.push(`  "Use these values" of stone 4: the controls show its parts (${stone.parts.join(' ')}) and its values (${stone.values.join(', ')})`);
}

async function phoneLayout(page) {
  const layout = await page.evaluate((smallestTarget) => {
    const visible = (element) => element.checkVisibility();
    const smallTargets = [...document.querySelectorAll('button, input, summary')].filter(visible)
      .map((element) => ({ name: element.getAttribute('aria-label') || element.textContent.trim() || element.id || element.value, box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width < smallestTarget || box.height < smallestTarget)
      .map(({ name, box }) => `${name} ${Math.round(box.width)} x ${Math.round(box.height)} px`);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      smallTargets,
      potPanelHeight: document.querySelector('.pot-panel').getBoundingClientRect().height,
    };
  }, SMALLEST_TARGET);
  return { ...layout, smallFonts: await page.evaluate(smallFontsInPage, SMALLEST_FONT) };
}

async function checkPhoneLayout(page, label, log) {
  const layout = await phoneLayout(page);
  assert.ok(layout.scrollWidth <= PHONE.width, `side scroll: the page is ${layout.scrollWidth} px wide`);
  assert.deepEqual(layout.smallTargets, []);
  assert.deepEqual(layout.smallFonts, []);
  assert.ok(layout.potPanelHeight <= LARGEST_POT_PANEL, `the pot panel is ${layout.potPanelHeight} px high`);
  log.push(`  ${label}: page ${layout.scrollWidth} px wide (no side scroll), each button, track, level and row 48 px or more, no font below 16 px,`
    + ` pot panel ${Math.round(layout.potPanelHeight)} px high`);
}

async function checkInView(page, stuck) {
  const panel = await page.locator('.pot-panel').boundingBox();
  const bar = await page.locator('.cook-bar').boundingBox();
  assert.ok(panel.y >= -1 && panel.y + panel.height <= PHONE.height + 1, `the pot panel is at ${panel.y} px`);
  assert.ok(!stuck || Math.abs(panel.y) <= 1, `the pot panel does not stay at the top: ${panel.y} px`);
  assert.ok(bar.y >= 0 && bar.y + bar.height <= PHONE.height + 1, `the Cook bar is at ${bar.y} px`);
}

async function checkSticky(page, label, log) {
  const scrollable = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  assert.ok(scrollable > PHONE.height, `the page scrolls only ${scrollable} px`);
  const shares = [0, 0.2, 0.4, 0.6, 0.8, 1];
  for (const share of shares) {
    await page.evaluate((top) => window.scrollTo(0, top), Math.round(share * scrollable));
    await checkInView(page, share > 0.1 && (await page.locator('.pot-panel').evaluate((panel) => panel.parentElement.getBoundingClientRect().top < 0)));
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  log.push(`  ${label}, scroll of ${scrollable} px in ${shares.length - 1} steps: the pot panel stays at the top and the Cook bar stays at the bottom`);
}

function tabStopInPage(cardNames) {
  const element = document.activeElement;
  if (element === null || element === document.body) {
    return null;
  }
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const named = (item) => (item.id ? `#${item.id}` : `.${item.classList[0]}`);
  const box = element.getBoundingClientRect();
  const sticky = [...document.querySelectorAll('body *')].filter((item) => item.getClientRects().length > 0 && getComputedStyle(item).position === 'sticky');
  const coveredBy = sticky.filter((item) => !item.contains(element) && overlap(item.getBoundingClientRect(), box)).map(named);
  const inView = box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth;
  const card = element.closest('#stones > li, .card, .side-cook, .cook-bar, .bottom, .top');
  const heading = card.querySelector('h2, .stone-name');
  const positions = sticky.map((item) => item.style.position);
  sticky.forEach((item) => {
    item.style.position = 'static';
  });
  const place = element.getBoundingClientRect();
  const area = card.getBoundingClientRect();
  sticky.forEach((item, index) => {
    item.style.position = positions[index];
  });
  const row = element.closest('#stones > li');
  const text = element.getAttribute('aria-label') || element.textContent.trim();
  const suffix = row ? ` (${row.querySelector('.stone-name').textContent})` : element.id ? ` (#${element.id})` : '';
  let name = `${text}${suffix}`;
  if (element.tagName === 'INPUT') {
    name = element.type === 'radio' ? `${element.value} level` : `${element.id} track`;
  } else if (element.tagName === 'SUMMARY') {
    name = `row of ${row.querySelector('.stone-name').textContent}`;
  }
  return {
    id: element.id,
    tag: element.tagName,
    text,
    name,
    card: heading ? heading.textContent : cardNames[card.classList[0]],
    inView,
    coveredBy,
    top: place.top + window.scrollY,
    bottom: place.bottom + window.scrollY,
    left: place.left,
    right: place.right,
    cardTop: area.top + window.scrollY,
    cardLeft: area.left,
  };
}

function tabStopFaults(stops) {
  const faults = [];
  stops.forEach((stop, index) => {
    if (!stop.inView || stop.coveredBy.length > 0) {
      faults.push(`${stop.name} has the focus, but it is ${stop.inView ? `under ${stop.coveredBy.join(' and ')}` : 'out of view'}`);
    }
    const before = stops[index - 1];
    if (!before) {
      return;
    }
    if (stop.card === before.card) {
      const below = stop.top >= before.bottom - 1;
      const right = stop.top < before.bottom && before.top < stop.bottom && stop.left >= before.right - 1;
      if (!below && !right) {
        faults.push(`the focus goes from ${before.name} to ${stop.name}, but ${stop.name} is above or at the left`);
      }
      return;
    }
    const lowerRow = stop.cardTop > before.cardTop + 1;
    const sameRowAtRight = Math.abs(stop.cardTop - before.cardTop) <= 1 && stop.cardLeft > before.cardLeft + 1;
    if (!lowerRow && !sameRowAtRight) {
      faults.push(`the focus goes from ${before.name} to ${stop.name}, but the card "${stop.card}" starts above the card "${before.card}" or at its left`);
    }
  });
  return faults;
}

async function nextTabStop(page) {
  await page.keyboard.press('Tab');
  return page.evaluate(tabStopInPage, CARD_NAMES);
}

async function tabStops(page, at) {
  for (let presses = 1; (await nextTabStop(page)) !== null; presses += 1) {
    assert.ok(presses < MOST_TAB_STOPS, `${at}: after the last button, the Tab key does not move the focus to the body of the page`);
  }
  const stops = [];
  for (let stop = await nextTabStop(page); stop !== null; stop = await nextTabStop(page)) {
    stops.push(stop);
    assert.ok(stops.length < MOST_TAB_STOPS, `${at}: the Tab key does not come back to the body of the page`);
  }
  return stops;
}

function tabbableInPage() {
  const visible = [...document.querySelectorAll('button, input, summary')].filter((item) => !item.disabled && item.checkVisibility());
  const groups = new Set(visible.filter((item) => item.type === 'radio').map((item) => item.name));
  return {
    count: visible.filter((item) => item.type !== 'radio').length + groups.size,
    openRows: document.querySelectorAll('#stones details[open]').length,
    rows: document.querySelectorAll('#stones > li').length,
  };
}

async function checkKeyboardOrderAt(page, width, when) {
  const at = `keyboard at ${width} px, ${when}`;
  const stops = await tabStops(page, at);
  const tabbable = await page.evaluate(tabbableInPage);
  assert.equal(stops.length, tabbable.count, `${at}: the Tab key stops at ${stops.length} of the ${tabbable.count} buttons, tracks, rows and level groups`);
  assert.deepEqual(tabStopFaults(stops), [], at);
  const names = stops.map((stop) => stop.name);
  assert.equal(names[0], `${await page.locator('input[name="level"]:checked').getAttribute('value')} level`, `${at}: the level does not get the focus first`);
  assert.equal(names.filter((name) => name.startsWith('Use these values')).length, tabbable.openRows, `${at}: the open rows`);
  assert.equal(stops.filter((stop) => stop.tag === 'SUMMARY').length, tabbable.rows, `${at}: the rows`);
  const desktop = width >= NARROW_DESKTOP.width;
  const cookStops = stops.filter((stop) => ['side-cook', 'cook'].includes(stop.id));
  assert.deepEqual(cookStops.map((stop) => stop.id), [desktop ? 'side-cook' : 'cook'], `${at}: the Cook buttons that get the focus`);
  const lastRow = Math.max(...stops.map((stop, index) => (stop.card.startsWith('Stone ') ? index : -1)));
  if (desktop) {
    assert.equal(stops.indexOf(cookStops[0]), 1, `${at}: the Cook button of the left column does not get the focus after the level`);
  } else {
    assert.ok(stops.indexOf(cookStops[0]) > lastRow, `${at}: the Cook button gets the focus before a stone row`);
    assert.equal(await page.evaluate(() => document.querySelector('main').lastElementChild.className), 'cook-bar', `${at}: the Cook bar is not the last element of main`);
  }
  const cards = stops.filter((stop, index) => stop.card !== stops[index - 1]?.card);
  const shown = cards.map((stop) => (Object.values(CARD_NAMES).includes(stop.card) && stop.card !== 'header' ? `${stop.card} (#${stop.id}: ${stop.text})` : stop.card));
  const compact = shown.length > 12 ? [...shown.slice(0, 6), '…', ...shown.slice(-3)] : shown;
  return `${stops.length} stops, ${compact.join(' → ')}`;
}

async function checkKeyboardOrder(player, when, log) {
  const { page } = player;
  const viewport = page.viewportSize();
  const sequences = new Map();
  for (const width of KEYBOARD_WIDTHS) {
    await page.setViewportSize({ width, height: viewport.height });
    const sequence = await checkKeyboardOrderAt(page, width, when);
    sequences.set(sequence, [...(sequences.get(sequence) || []), width]);
  }
  await page.setViewportSize(viewport);
  log.push(`  keyboard, ${when}: at ${KEYBOARD_WIDTHS.join(', ')} px, the Tab key moves the focus from the body of the page to the body again.`
    + ' It stops at each button, track and row, and once at the level. The cards get the focus in the sequence of the layout: from the top row to the bottom row,'
    + ' and from left to right in a row. In a card, each stop is below the stop before it, or at its right on the same line. Each stop is in view, and no sticky part covers it.'
    + ` The level gets the focus first. From ${NARROW_DESKTOP.width} px, the Cook button of the left column comes next. Below ${NARROW_DESKTOP.width} px,`
    + ' the Cook button of the Cook bar gets the focus after the stone rows, and the Cook bar is the last element of main.');
  for (const [sequence, widths] of sequences) {
    log.push(`    ${widths.join(', ')} px: ${sequence}`);
  }
}

async function checkTouch(player, log) {
  const { page, client } = player;
  const keys = [...(await page.locator('#liquids .control').evaluateAll((items) => items.map((item) => item.dataset.key))), ...VALUE_KEYS];
  for (const key of keys) {
    const input = track(page, key);
    let place = await centredTrack(page, input);
    const before = await input.inputValue();
    const direction = place.share < 0.5 ? 1 : -1;
    await touchLine(client, { x: place.thumbX, y: place.y }, { x: place.thumbX + direction * 80, y: place.y });
    const dragged = await input.inputValue();
    assert.notEqual(dragged, before, `a drag does not move the ${key} track`);
    for (const start of ['track', 'thumb']) {
      place = await centredTrack(page, input);
      const x = start === 'thumb' ? place.thumbX + 8 : place.box.x + place.box.width * (place.share < 0.5 ? 0.9 : 0.1);
      const scrollBefore = await page.evaluate(() => window.scrollY);
      await touchLine(client, { x, y: place.y }, { x, y: place.y - 200 });
      await waitForScrollEnd(page);
      assert.equal(await input.inputValue(), dragged, `a page scroll that starts on the ${start} of ${key} changes its value`);
      assert.ok((await page.evaluate(() => window.scrollY)) > scrollBefore + 50, `a swipe on the ${start} of ${key} does not scroll the page`);
    }
  }
  const coolDown = track(page, 'coolDownMinutes');
  const ends = [];
  for (const [end, value] of [['left', '0'], ['right', '360']]) {
    const place = await centredTrack(page, coolDown);
    const target = end === 'left' ? place.box.x - 30 : place.box.x + place.box.width + 30;
    await touchLine(client, { x: place.thumbX, y: place.y }, { x: target, y: place.y }, 20);
    assert.equal(await coolDown.inputValue(), value, `a drag of the thumb of the cool-down time to the ${end} end`);
    ends.push(await valueOf(page, 'coolDownMinutes'));
  }
  log.push(`  touch, ${keys.length} tracks: a drag moves each track, and a page scroll that starts on its track or its thumb keeps its value.`
    + ` A drag of the thumb of the cool-down time gets to ${ends.join(' and to ')}`);
}

async function checkDesktopLayout(page, log) {
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
    return {
      scrollWidth: document.documentElement.scrollWidth,
      board: box('.board'),
      panel: box('.pot-panel'),
      cook: box('#side-cook'),
      title: box('.top h1'),
      level: box('.level'),
      rowTops: [...document.querySelectorAll('#stones > li')].slice(0, 5).map((row) => Math.round(row.getBoundingClientRect().top)),
    };
  });
  assert.ok(layout.scrollWidth <= DESKTOP.width);
  assert.ok(layout.board.width <= 1120 + 1, `the page is ${layout.board.width} px wide`);
  assert.ok(Math.abs(layout.panel.width - DESKTOP_LEFT_COLUMN) <= 1, `the left column is ${layout.panel.width} px wide`);
  assert.ok(layout.cook.left >= layout.panel.left - 1 && layout.cook.right <= layout.panel.right + 1, 'the Cook button is not in the left column');
  assert.equal(new Set(layout.rowTops).size, 1, 'the first 5 rows of the stones are not in one row');
  assert.ok(layout.level.left >= layout.title.right && layout.level.top < layout.title.bottom, 'the level is not at the right of the title');
  log.push(`  desktop: left column ${Math.round(layout.panel.width)} px with the pot and the Cook button, page ${Math.round(layout.board.width)} px wide,`
    + ' 5 rows of stones on each line, the level at the right of the title');
}

async function bestMarks(page) {
  return page.evaluate(() => {
    const marked = (items, number, isBest) => [...items].filter(isBest).map(number);
    const slots = [...document.querySelectorAll('#slots .slot')];
    const slotNumber = (slot) => slots.indexOf(slot) + 1;
    const rowNumber = (row) => Number(row.querySelector('.stone-name').textContent.replace('Stone ', ''));
    const rows = document.querySelectorAll('#stones > li');
    return {
      yellowBars: marked(slots, slotNumber, (slot) => slot.classList.contains('best')),
      badges: marked(rows, rowNumber, (row) => row.querySelector('.stone-mark') && row.querySelector('.stone-mark').textContent === '★ Best'),
      yellowRows: marked(rows, rowNumber, (row) => row.querySelector('details').classList.contains('best')),
      firstRow: rows.length > 0 ? rowNumber(rows[0]) : null,
      bestMark: document.getElementById('quality-bar').style.getPropertyValue('--best'),
    };
  });
}

async function checkEarlierBest(player, log) {
  const { page } = player;
  await startNewGame(player, newGameButton(player));
  const recipe = await findGame(player, NEAR_BEST);
  const best = Recipe.bestChoice(recipe);
  await setChoice(page, best);
  const stones = EARLIER_BEST.gramChanges.map((change) => {
    const choice = { ...best, stoneGrams: best.stoneGrams + change };
    return { grams: choice.stoneGrams, quality: Recipe.stoneQuality(recipe, choice) };
  });
  const [low, high, top] = [stones[0].quality, stones[1].quality, stones[3].quality];
  assert.ok(Game.pointsText(low) === '99.9' && low < high && Game.pointsText(high) === '99.9' && top === 1,
    `the stones of ${best.stoneGrams} g and ${best.stoneGrams} ± 10 g do not give 100.0 % and 2 different qualities that show 99.9 %`);
  for (const [index, stone] of stones.entries()) {
    await setTrack(page, 'stoneGrams', stone.grams);
    await cook(player, `${stone.grams} g`, [], { result: EARLIER_BEST.results[index] });
    await openRow(player, index + 1);
    assert.equal(await stoneRow(page, index + 1).locator('.stone-change').textContent(), EARLIER_BEST.changes[index]);
    const number = EARLIER_BEST.bestStones[index];
    const marks = { yellowBars: [number], badges: [number], yellowRows: [number], firstRow: number, bestMark: `${100 * stones[number - 1].quality}%` };
    assert.deepEqual(await bestMarks(page), marks, `after cook ${index + 1}, the best stone is stone ${number}`);
  }
  await checkRows(player, 'after the game with an earlier best stone');
  const layout = await page.evaluate(layoutInPage, LAYOUT_RULES);
  assert.deepEqual(layout.faults, [], 'after 30 cooks with the best stone before the last stone');
  await page.evaluate(() => window.scrollTo(0, 0));
  await addScreenshot(player, `${player.touch ? 'phone' : 'desktop'}, game over, stone 4 is the best stone`, `${player.touch ? 'phone' : 'desktop'}_earlier_best`, !player.touch);
  const qualities = player.node.cooks.map((stone) => Game.pointsText(stone.quality));
  log.push(`  earlier best stone: a new game in a pot with a maximum of ${Recipe.controlOf(recipe, 'cookMinutes').max} min (${typesText(recipe)}).`
    + ` The hidden best values, with stones of ${stones.slice(0, 5).map((stone) => stone.grams).join(', ')}, … g (best weight ${best.stoneGrams} g):`);
  log.push(`    qualities in Node: ${stones.slice(0, 5).map((stone) => `${(100 * stone.quality).toFixed(4)} %`).join(', ')}, …. The page shows ${qualities.slice(0, 5).join(', ')}, … %.`);
  log.push(`    result lines: ${EARLIER_BEST.results.slice(0, 6).join(' | ')} | … | ${EARLIER_BEST.results.at(-1)}`);
  log.push(`    rows: ${EARLIER_BEST.changes.slice(0, 6).join(' | ')} | … | ${EARLIER_BEST.changes.at(-1)}`);
  log.push('    after each cook, the yellow bar, the first row, the yellow row with "★ Best" and the best mark of the quality bar are on the best stone so far.'
    + ' After 30 cooks, the points (100.0) and "★ Best" come from stone 4, not from stone 30 (99.9 %).');
}

async function checkTie(player, run, log) {
  const { page } = player;
  await startNewGame(player, newGameButton(player));
  const recipe = await findGame(player, NEAR_BEST);
  const best = Recipe.bestChoice(recipe);
  await setChoice(page, best);
  await checkResultLineFits(player);
  const lightest = Recipe.CONTROLS.stoneGrams.min;
  const stones = TIE_GAME.stones.map((stone) => {
    const grams = stone === 'best' ? best.stoneGrams : lightest;
    return { grams, quality: Recipe.stoneQuality(recipe, { ...best, stoneGrams: grams }) };
  });
  assert.ok(Game.pointsText(stones[2].quality) === '0.0' && stones[0].quality === 1, `the stones of ${lightest} g and ${best.stoneGrams} g do not give 0.0 % and 100.0 %`);
  for (const [index, stone] of stones.entries()) {
    await setTrack(page, 'stoneGrams', stone.grams);
    await cook(player, `${stone.grams} g`, [], { result: TIE_GAME.results[index] });
    if (player.touch && TIE_GAME.results[index] === 'Same as your best' && index === 1) {
      await addScreenshot(player, 'phone after a cook with the same quality as the best stone', 'phone_tie', false);
    }
  }
  const rows = await checkRows(player, 'after the game with the same quality as the best stone');
  assert.deepEqual(rows.map((row) => row.name), ['Stone 1', ...Array.from({ length: 29 }, (_, index) => `Stone ${30 - index}`)]);
  const marks = Object.fromEntries(rows.map((row) => [row.name, row.mark]));
  assert.deepEqual(TIE_GAME.marks.map((_, index) => marks[`Stone ${index + 1}`]), TIE_GAME.marks);
  await openAllRows(player);
  for (const [index, change] of TIE_GAME.changes.entries()) {
    assert.equal(await stoneRow(page, index + 1).locator('.stone-change').textContent(), change, `the row of stone ${index + 1}`);
  }
  assert.equal(await stoneRow(page, 30).locator('.stone-quality').textContent(), '100.0 %');
  const screenshots = run.touch
    ? { [SMALLEST_SCREEN]: { label: `phone at ${SMALLEST_SCREEN} px after the tie game, "★ 100.0" above bar 1`, name: `phone_${SMALLEST_SCREEN}_bar_1`, fullPage: false } }
    : {};
  await checkLayouts(player, run, 'after the game where stone 1 is the best stone, with "★ 100.0" above bar 1 and the row "Stone 30 100.0 % ▲ 100.0"', log, screenshots);
  log.push(`  same quality as the best stone: a new game in a pot with a maximum of ${Recipe.controlOf(recipe, 'cookMinutes').max} min (${typesText(recipe)}).`
    + ` The hidden best values, with stones of ${stones.slice(0, 5).map((stone) => stone.grams).join(', ')}, …, ${stones.at(-1).grams} g.`
    + ` The page shows ${player.node.cooks.slice(0, 5).map((stone) => Game.pointsText(stone.quality)).join(', ')}, …, ${Game.pointsText(player.node.cooks.at(-1).quality)} %.`);
  log.push(`    result lines: ${TIE_GAME.results.slice(0, 5).join(' | ')} | … | ${TIE_GAME.results.at(-1)}`);
  log.push(`    row marks: ${TIE_GAME.marks.slice(0, 6).join(' | ')} | … | ${TIE_GAME.marks.at(-1)}. The best stone is stone 1, the first of the stones at 100.0 %.`);
}

async function levelState(page) {
  return page.evaluate(() => ({
    checked: document.querySelector('input[name="level"]:checked').value,
    goal: document.getElementById('goal').textContent,
    hint: document.getElementById('level-hint').textContent,
    newGame: document.getElementById('new-game').textContent,
  }));
}

async function checkLevelState(player, when) {
  const state = await levelState(player.page);
  const changed = player.node.cooks.length > 0 && player.nextLevel !== player.node.level;
  assert.deepEqual(state, {
    checked: player.nextLevel,
    goal: `${LEVEL_NAMES[player.node.level]} game. Find the hidden recipe in ${MAX_COOKS} cooks.`,
    hint: changed ? `${LEVEL_NAMES[player.nextLevel]} starts with the next game.` : LEVEL_HINTS[player.nextLevel],
    newGame: `New game · ${LEVEL_NAMES[player.nextLevel]}`,
  }, when);
  return state;
}

async function checkLevelChoice(page, log) {
  const look = await page.evaluate(() => [...document.querySelectorAll('.level-option')].map((option) => {
    const input = option.querySelector('input');
    const face = option.querySelector('span');
    const style = getComputedStyle(face);
    const box = face.getBoundingClientRect();
    const target = input.getBoundingClientRect();
    const tapped = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      tapHighlights: [option, input, face, tapped].map((element) => getComputedStyle(element).webkitTapHighlightColor),
      level: input.value,
      checked: input.checked,
      width: Math.round(box.width),
      height: Math.round(box.height),
      top: Math.round(option.getBoundingClientRect().top),
      left: Math.round(option.getBoundingClientRect().left),
      targetHeight: Math.round(target.height),
      font: style.fontSize,
      weight: style.fontWeight,
      color: style.color,
      background: style.backgroundColor,
      shadow: style.boxShadow,
      hint: getComputedStyle(document.getElementById('level-hint')).fontSize,
      sticky: getComputedStyle(document.querySelector('.level')).position,
    };
  }));
  assert.deepEqual(look.map((item) => item.level), LEVELS);
  assert.equal(new Set(look.map((item) => item.width)).size, 1, `the ${LEVELS.length} levels do not have the same width: ${look.map((item) => item.width).join(', ')} px`);
  const place = Object.fromEntries(look.map((item) => [item.level, item]));
  for (const [first, second] of LEVEL_ROWS) {
    assert.equal(place[first].top, place[second].top, `${first} and ${second} are not in one row`);
    assert.ok(place[first].left < place[second].left, `${second} is not at the right of ${first}`);
  }
  assert.ok(place.hard.top > place.easy.top && place.hard.left === place.easy.left, 'Hard and Hardcore are not in a row below Easy and Medium');
  for (const item of look) {
    assert.equal(item.height, LEVEL_HEIGHT, `${item.level}: ${item.height} px high`);
    assert.ok(item.targetHeight >= LEVEL_HEIGHT, `${item.level}: the target is ${item.targetHeight} px high`);
    assert.deepEqual([item.font, item.weight, item.hint, item.sticky], ['18px', '700', '16px', 'static']);
    const selected = item.checked ? ['rgb(255, 255, 255)', 'rgb(91, 52, 214)', 'none'] : ['rgb(29, 26, 51)', 'rgb(255, 255, 255)', item.shadow];
    assert.deepEqual([item.color, item.background, item.shadow], selected, `${item.level}: the colors`);
    assert.ok(item.checked || item.shadow !== 'none', `${item.level}: no shadow`);
    assert.deepEqual(item.tapHighlights, Array(4).fill(NO_TAP_HIGHLIGHT), `${item.level}: a tap gives a tap highlight (the label, its input, its text and the element under the center of the button)`);
  }
  log.push(`  level: ${LEVELS.length} radio buttons in 2 rows of 2 (${look[0].width} px each, ${LEVEL_HEIGHT} px high, 18 px bold), "${LEVEL_NAMES[look.find((item) => item.checked).level]}" selected`
    + ' (violet, white text, no shadow), a hint of 16 px, not sticky. A tap on a level gives no tap highlight');
}

async function chooseLevel(player, level, how) {
  const { page } = player;
  if (how === 'keyboard') {
    const from = LEVELS.indexOf(player.nextLevel);
    const to = LEVELS.indexOf(level);
    const key = to > from ? 'ArrowRight' : 'ArrowLeft';
    for (let index = from; index !== to; index += to > from ? 1 : -1) {
      await page.locator('input[name="level"]:checked').focus();
      await page.keyboard.press(key);
      await levelChanged(player, LEVELS[index + (to > from ? 1 : -1)]);
    }
  } else {
    await press(player, levelLabel(page, level));
    await levelChanged(player, level);
  }
}

async function levelChanged(player, level) {
  player.nextLevel = level;
  if (player.node.cooks.length === 0) {
    player.games += 1;
    player.node = Game.newGame(player.random, level);
    await checkNewGameMirror(player);
  }
  await checkLevelState(player, `after the choice of ${level}`);
}

async function focusLevelWithTab(page) {
  for (let presses = 1; (await nextTabStop(page)) !== null; presses += 1) {
    assert.ok(presses < MOST_TAB_STOPS, 'after the last button, the Tab key does not move the focus to the body of the page');
  }
  await page.keyboard.press('Tab');
  return page.evaluate(() => (document.activeElement.name === 'level' ? document.activeElement.value : document.activeElement.tagName));
}

async function checkEasy(player, how, log) {
  const { page } = player;
  const { recipe } = player.node;
  const active = recipe.activeControls;
  await cook(player, 'start values', []);
  const results = [];
  for (const key of QUALITY_CONTROLS) {
    const name = key === 'mix' ? 'part-0' : key;
    const more = control(page, name).locator('button.more');
    const button = (await more.isDisabled()) ? control(page, name).locator('button.less') : more;
    await press(player, button);
    const before = player.node.cooks.at(-1).quality;
    await cook(player, `easy: one step of ${key}`, []);
    const changed = player.node.cooks.at(-1).quality !== before;
    assert.equal(changed, active.includes(key), `easy: one step of ${key} ${changed ? 'changes' : 'does not change'} the quality`);
    if (!changed) {
      assert.equal(await stoneRow(page, player.node.cooks.length).locator('.stone-mark').textContent(), 'Same');
    }
    results.push(`${key} ${changed ? 'changes' : 'same'}`);
  }
  log.push(`  easy game (${how}): the hidden 3 controls are ${active.join(', ')}. One step of each control, then a cook: ${results.join(', ')}.`
    + ` Each quality is the quality of Node.`);
}

async function checkHard(player, log) {
  const { page } = player;
  const qualities = [];
  for (let index = 0; index < 3; index += 1) {
    await cook(player, 'start values', []);
    const stone = player.node.cooks.at(-1);
    const exact = Recipe.stoneQuality(player.node.recipe, stone.choice);
    assert.ok(stone.quality <= 1 && stone.quality >= 0.9 * exact - 1e-12 && stone.quality <= 1.1 * exact + 1e-12, `hard: ${stone.quality} for ${exact}`);
    qualities.push(`${Game.percentText(stone.quality)} (factor ${(stone.quality / exact).toFixed(3)})`);
  }
  assert.equal(new Set(player.node.cooks.map((stone) => stone.quality)).size, 3, 'hard: 3 cooks of the same values give the same quality');
  assert.equal(await page.locator('#last-quality').textContent(), Game.percentText(player.node.cooks.at(-1).quality));
  log.push(`  hard game: 3 cooks of the start values give ${qualities.join(', ')}, the same as Node, from ${Game.percentText(Recipe.stoneQuality(player.node.recipe, player.node.cooks[0].choice))} with no noise`);
}

async function checkButtonLines(player, run, when) {
  const { page } = player;
  const { widths } = await layoutWidths(page);
  for (const width of widths) {
    await page.setViewportSize({ width, height: run.viewport.height });
    assert.deepEqual((await page.evaluate(layoutInPage, LAYOUT_RULES)).faults, [], `at ${width} px, ${when}`);
  }
  await page.setViewportSize(run.viewport);
  return widths.length;
}

function farChoice(recipe, best, key) {
  if (key === 'mix') {
    const top = best.parts.indexOf(Math.max(...best.parts));
    return { ...best, parts: best.parts.map((_, index) => (index === top ? Recipe.CONTROLS.parts.min : Recipe.CONTROLS.parts.max)) };
  }
  const itemControl = Recipe.controlOf(recipe, key);
  return { ...best, [key]: best[key] - itemControl.min > itemControl.max - best[key] ? itemControl.min : itemControl.max };
}

async function checkHardcore(player, log) {
  const { page } = player;
  const { recipe } = player.node;
  const qualities = [];
  for (let index = 0; index < 3; index += 1) {
    await cook(player, 'start values', []);
    const stone = player.node.cooks.at(-1);
    const exact = Recipe.stoneQuality(recipe, stone.choice);
    const amplitude = Math.min(HARDCORE_NOISE, 1 - exact);
    assert.ok(exact > 0 && exact < 1, `hardcore: the start values give ${exact}`);
    assert.ok(stone.quality >= exact * (1 - amplitude) - 1e-12 && stone.quality <= exact * (1 + amplitude) + 1e-12, `hardcore: ${stone.quality} for ${exact}`);
    qualities.push(`${Game.percentText(stone.quality)} (factor ${(stone.quality / exact).toFixed(3)})`);
  }
  assert.equal(new Set(player.node.cooks.map((stone) => stone.quality)).size, 3, 'hardcore: 3 cooks of the same values give the same quality');
  const best = Recipe.bestChoice(recipe);
  const stoneTime = Recipe.stoneTimeKey(recipe);
  const [first, second] = recipe.minControls.filter((key) => key !== stoneTime);
  const outOfGroup = QUALITY_CONTROLS.find((key) => !recipe.minControls.includes(key) && key !== stoneTime);
  await setChoice(page, best);
  assert.equal(await cook(player, 'the hidden best values', []), 100, 'hardcore: the best values do not show 100.0 %');
  await setChoice(page, farChoice(recipe, farChoice(recipe, best, first), second));
  const worse = await cook(player, `the best values with ${first} and ${second} of the group far from their best values`, []);
  const { choice } = player.node.cooks.at(-1);
  const groupFactors = Recipe.factors(recipe, choice);
  const exact = Recipe.stoneQuality(recipe, choice);
  assert.ok(exact === Math.min(groupFactors[first], groupFactors[second]) && exact > groupFactors[first] * groupFactors[second],
    `hardcore: ${first} and ${second} of the group give ${exact}, not the worse of their factors ${groupFactors[first]} and ${groupFactors[second]}`);
  await setChoice(page, farChoice(recipe, best, outOfGroup));
  const lower = await cook(player, `the best values with ${outOfGroup} far from its best value`, []);
  assert.ok(lower < 100, `hardcore: ${outOfGroup} out of the group does not change the quality`);
  const law = recipe.temperature.type === 'doubleDescent' ? `double descent${recipe.temperature.shape.endHigher ? ', higher end' : ''}` : 'bell';
  log.push(`  hardcore game: hidden group ${recipe.minControls.join(', ')}, temperature ${law}. 3 cooks of the start values give ${qualities.join(', ')},`
    + ` from ${Game.percentText(Recipe.stoneQuality(recipe, player.node.cooks[0].choice))} with no noise. Each factor is from 1 - a to 1 + a, a = min(0.15, 1 - quality).`
    + ` The best values give 100.0 %. With ${first} and ${second} of the group far from their best values: ${worse.toFixed(1)} %, from ${Game.percentText(exact)} with no noise,`
    + ` the worse of their factors ${Game.percentText(groupFactors[first])} and ${Game.percentText(groupFactors[second])}.`
    + ` With ${outOfGroup} out of the group far from its best value: ${lower.toFixed(1)} %. Each quality is the quality of Node.`);
}

async function checkLevels(player, run, log) {
  const { page } = player;
  const how = run.touch ? 'tap' : 'keyboard';
  assert.equal(player.node.cooks.length, MAX_COOKS);
  if (!run.touch) {
    assert.equal(await focusLevelWithTab(page), 'medium', 'the first Tab from the top of the page does not focus the level');
  }
  await chooseLevel(player, 'hardcore', how);
  assert.deepEqual(await cookState(page), { text: 'New game · Hardcore', disabled: false });
  const cookWidths = await checkButtonLines(player, run, 'at game over with "New game · Hardcore" on the Cook button');
  await chooseLevel(player, 'easy', how);
  assert.deepEqual(await cookState(page), { text: 'New game · Easy', disabled: false });
  if (!run.touch) {
    await addScreenshot(player, 'desktop at game over, Easy for the next game', 'desktop_level_next_game', false, page.locator('.top'));
  }
  const afterGame = await levelState(page);
  await startNewGame(player, newGameButton(player));
  await checkLevelState(player, 'a new easy game');
  assert.deepEqual(await cookState(page), { text: `Cook stone 1 of ${MAX_COOKS}`, disabled: false });
  const before = player.games;
  await chooseLevel(player, 'medium', how);
  await chooseLevel(player, 'easy', how);
  assert.equal(player.games, before + 2, 'a level change with 0 cooks does not start a new game at once');
  await checkEasy(player, how, log);
  await chooseLevel(player, 'hard', how);
  const changed = await checkLevelState(player, 'after a cook, Hard for the next game');
  assert.equal(changed.goal, `Easy game. Find the hidden recipe in ${MAX_COOKS} cooks.`);
  if (run.touch) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await addScreenshot(player, 'phone, Hard for the next game', 'phone_level_next_game', false);
  }
  await startNewGame(player, page.locator('#new-game'));
  await checkLevelState(player, 'a new hard game');
  await checkHard(player, log);
  await chooseLevel(player, 'hardcore', how);
  assert.equal(await page.locator('#new-game').textContent(), 'New game · Hardcore');
  const newGameWidths = await checkButtonLines(player, run, 'with "New game · Hardcore" on the New game button');
  await startNewGame(player, page.locator('#new-game'));
  const hardcore = await checkLevelState(player, 'a new hardcore game');
  await checkHardcore(player, log);
  await chooseLevel(player, 'medium', how);
  log.push(`  level with the ${how === 'keyboard' ? 'Tab key and the arrow keys' : 'taps'}: at game over, Easy gives "${afterGame.hint}" and the Cook button "New game · Easy".`
    + ` With 0 cooks, each change starts a new game at once (Medium, then Easy). After a cook, Hard gives "${changed.hint}", the goal line stays`
    + ` "${changed.goal}", and the New game button shows "${changed.newGame}". Hardcore gives "${hardcore.hint}".`
    + ` "New game · Hardcore" is on one line on the Cook button and on the New game button, at ${cookWidths} and ${newGameWidths} widths from ${SMALLEST_SCREEN} to ${DESKTOP.width} px.`);
}

function resultLinesText(player) {
  const checked = player.resultLines.filter((line) => line.checked);
  const texts = [...new Set(player.resultLines.map(({ text }) => text))];
  const highest = Math.max(...checked.map(({ height }) => height));
  return [`  result lines on the phone: ${texts.length} texts in ${player.resultLines.length} checks, during and after each cook, and before a first cook.`
    + ` For each form of text (the same text with other digits), the test sets the ${checked[0].widths} widths of the layout check, from ${SMALLEST_SCREEN} to ${DESKTOP.width} px:`
    + ` ${checked.length} forms. At each width, the text is on one line, with a font of ${SMALLEST_FONT} px or more.`
    + ` Below ${NARROW_DESKTOP.width} px, the pot panel is ${Math.round(highest)} px high or less (limit ${LARGEST_POT_PANEL} px):`,
  `    ${checked.map(({ text }) => text).join(' | ')}`];
}

async function checkNewGame(player, log) {
  const { page } = player;
  assert.equal(Game.isOver(player.node), true, 'the check of a double tap on New game needs a game over');
  await page.evaluate(() => window.scrollTo(0, 0));
  await startNewGame(player, newGameButton(player), { twice: true });
  assert.equal(await filledSlots(page), 0);
  assert.equal(await page.locator('#stones > li').count(), 0);
  assert.deepEqual(await cookState(page), { text: `Cook stone 1 of ${MAX_COOKS}`, disabled: false });
  assert.equal(await page.locator('#result-line').textContent(), 'Cook your first stone.');
  assert.equal(await page.locator('#new-game').isVisible(), true);
  await checkChart(player, 'a new game');
  const liquids = page.locator('#liquids .control');
  for (let index = 0; index < (await liquids.count()); index += 1) {
    await pressTimes(player, liquids.nth(index).locator('button.less'), 5);
    assert.equal(await liquids.nth(index).locator('button.less').isDisabled(), true);
  }
  assert.deepEqual(await cookState(page), { text: 'Add a liquid to cook', disabled: true });
  await press(player, liquids.first().locator('button.more'));
  assert.deepEqual(await cookState(page), { text: `Cook stone 1 of ${MAX_COOKS}`, disabled: false });
  const hints = new Map();
  let games = 0;
  while (hints.size < 3 && games < NEW_GAMES_FOR_TYPES) {
    const { pot } = Recipe.types(player.node.recipe);
    const hint = await control(page, 'cookMinutes').locator('.hint').textContent();
    assert.equal(hint, `max ${Recipe.controlOf(player.node.recipe, 'cookMinutes').max} min`);
    if (!hints.has(pot)) {
      hints.set(pot, hint);
    }
    if (hints.size < 3) {
      await startNewGame(player, page.locator('#new-game'));
      games += 1;
    }
  }
  assert.equal(hints.size, 3);
  log.push(`  New game: after 30 cooks, a ${player.touch ? 'double tap' : 'double click'} on the Cook button starts one new game and cooks no stone.`
    + ' The chart, the rows and the cooks start again. The empty pot disables Cook: "Add a liquid to cook".');
  log.push(`  pots: the 3 types in ${games} more new games, each with the track and the hint of its maximum: ${[...hints].map(([pot, hint]) => `${pot} "${hint}"`).join(', ')}`);
}

async function checkSwipeAcrossGames(player, log) {
  const { page, client } = player;
  assert.equal(player.node.cooks.length, 0, 'the check of a swipe across 2 games needs a game with no cook');
  await pressTimes(player, control(page, 'heatUpMinutes').locator('button.more'), 3);
  assert.notEqual((await pageChoice(page)).heatUpMinutes, Recipe.startChoice(player.node.recipe).heatUpMinutes);
  const place = await centredTrack(page, track(page, 'cookMinutes'));
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: place.thumbX, y: place.y }] });
  const level = player.nextLevel === 'easy' ? 'medium' : 'easy';
  await page.locator(`input[name="level"][value="${level}"]`).evaluate((radio) => {
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  });
  player.nextLevel = level;
  player.games += 1;
  player.node = Game.newGame(player.random, level);
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: place.thumbX, y: place.y - 200 }] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await checkNewGameMirror(player);
  assert.deepEqual(await pageChoice(page), Recipe.startChoice(player.node.recipe), 'a swipe that starts before a new game puts the values of the game before into the new game');
  assert.deepEqual(await cookState(page), { text: `Cook stone 1 of ${MAX_COOKS}`, disabled: false });
  log.push(`  touch across 2 games: 3 taps on + of the heat-up time, then a touch starts on the track of the cooking time, a level change starts a new ${level} game,`
    + ' and the touch moves up. The new game keeps its start values.');
}

async function checkEachCombination(player, log) {
  const { page } = player;
  const done = new Map();
  let games = 0;
  while (done.size < 18 && games < NEW_GAMES_FOR_TYPES) {
    const { recipe } = player.node;
    const name = typesText(recipe);
    if (!done.has(name) && player.node.cooks.length === 0) {
      const best = Recipe.bestChoice(recipe);
      await setChoice(page, best);
      const quality = await cook(player, name, []);
      assert.equal(quality, 100, `${name}: the best possible stone does not show 100.0 %`);
      done.set(name, choiceText(best));
    }
    if (done.size < 18) {
      await startNewGame(player, page.locator('#new-game'));
      games += 1;
    }
  }
  assert.equal(done.size, 18, `only ${done.size} combinations of types in ${games} new games`);
  log.push(`  best possible stone of each combination of types: in ${games} new games, the 18 combinations. For each, the test sets the hidden best values`
    + ' with the controls and cooks: 100.0 % in each one. For example:');
  [...done].slice(0, 3).forEach(([name, values]) => log.push(`    ${name}: ${values}`));
}

async function addScreenshot(player, label, name, fullPage, part = null) {
  const file = path.join(player.screenshotDir, `alchemy_${name}.png`);
  await (part ? part.screenshot({ path: file, animations: 'disabled' }) : player.page.screenshot({ path: file, fullPage, animations: 'disabled' }));
  player.screenshots.push([label, file]);
}

async function runOnce(browser, run, screenshotDir) {
  const context = await browser.newContext({ viewport: run.viewport, hasTouch: run.touch, isMobile: run.touch, deviceScaleFactor: run.touch ? 2 : 1 });
  await context.setOffline(run.offline);
  if (run.sandboxed) {
    await context.addCookies([{ name: LOGIN_COOKIE, value: LOGIN_TOKEN, url: run.origin, httpOnly: true, sameSite: 'Strict' }]);
  }
  const page = await context.newPage();
  await page.clock.install();
  await page.addInitScript({ content: `Math.random = (${seededRandom})(${SEED});` });
  const errors = watchErrors(page);
  const requests = watchRequests(page);
  const random = seededRandom(SEED);
  const player = {
    page, touch: run.touch, client: run.touch ? await context.newCDPSession(page) : null, screenshotDir, screenshots: [], resultLines: [], resultForms: new Set(),
    random, games: 0, nextLevel: Game.START_LEVEL, node: Game.newGame(random, Game.START_LEVEL),
  };
  const log = [`${run.label}: ${run.url}`];
  await page.goto(run.url);
  checkOnlyThePage(requests, run.url, 'after the page load');
  await checkNewGameMirror(player);
  await checkLevelState(player, 'after the page load');
  if (run.sandboxed) {
    const state = await sandboxState(page);
    assert.equal(state.origin, 'null');
    assert.match(state.storage, /^blocked/);
    log.push(`  header content-security-policy: ${SANDBOX}`);
    log.push(`  login cookie ${LOGIN_COOKIE} with SameSite=Strict, as on a host that shows pages in a sandbox: the server answers 401 to a request without it`);
    log.push(`  origin ${state.origin}, localStorage ${state.storage}`);
  }
  await checkLevelChoice(page, log);
  await checkChart(player, 'after the page load');
  await checkResultLineFits(player);
  const recipe = await findGame(player, run.main, MOST_LIQUIDS);
  await page.evaluate(() => window.scrollTo(0, 0));
  log.push(`  screen ${run.viewport.width} x ${run.viewport.height} px${run.touch ? ' with touch' : ''}. A medium game with ${typesText(recipe)} and ${MOST_LIQUIDS} liquids`
    + ` after ${player.games} new games.`);
  log.push(`  Math.random of the page has the seed ${SEED}. Node makes the same games with this seed, and the test compares each quality of the page with Node.`);
  if (run.touch) {
    await checkPhoneLayout(page, 'top of the page', log);
    await addScreenshot(player, 'phone at the top', 'phone_top', false);
    await checkSticky(page, 'top of the page', log);
    await page.locator('.cooking-card').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await checkInView(page, true);
    await addScreenshot(player, 'phone after a scroll to the cooking card', 'phone_cooking_card', false);
  }
  const played = await playMainGame(player, log);
  await checkGameOver(player, played, log);
  if (run.touch) {
    await checkPhoneLayout(page, 'after 30 cooks', log);
    await checkSticky(page, 'after 30 cooks', log);
    await page.evaluate(() => window.scrollTo(0, 0));
    await addScreenshot(player, 'phone after 30 cooks', 'phone_after_30_cooks', false);
    await page.locator('.stones-card').evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await checkInView(page, true);
    await addScreenshot(player, 'phone, the rows of the stones after 30 cooks (rows 1, 3 and 4 open)', 'phone_rows_after_30_cooks', false);
  } else {
    await checkDesktopLayout(page, log);
    await page.evaluate(() => window.scrollTo(0, 0));
    await addScreenshot(player, 'desktop after 30 cooks', 'desktop_after_30_cooks', true);
  }
  await checkKeyboardOrder(player, 'after 30 cooks', log);
  const screenshots = run.touch
    ? {
      [SMALLEST_SCREEN]: { label: `phone at ${SMALLEST_SCREEN} px after 30 cooks, "★ 100.0" above bar 30`, name: `phone_${SMALLEST_SCREEN}_bar_30`, fullPage: false },
      360: { label: 'phone at 360 px after 30 cooks', name: 'phone_360_after_30_cooks', fullPage: false },
    }
    : { [NARROW_DESKTOP.width]: { label: `desktop at ${NARROW_DESKTOP.width} px after 30 cooks, all rows open`, name: `desktop_${NARROW_DESKTOP.width}_after_30_cooks`, fullPage: true } };
  await checkLayouts(player, run, 'after 30 cooks with 5 liquids, "★ 100.0" above bar 30', log, screenshots);
  await checkLongestValues(player, run, log);
  await checkUseValues(player, log);
  if (run.touch) {
    await checkTouch(player, log);
  }
  await checkLevels(player, run, log);
  await checkEarlierBest(player, log);
  await checkTie(player, run, log);
  if (run.touch) {
    log.push(...resultLinesText(player));
  }
  await checkNewGame(player, log);
  if (run.touch) {
    await checkSwipeAcrossGames(player, log);
  }
  if (!run.touch) {
    await checkEachCombination(player, log);
  }
  checkOnlyThePage(requests, run.url, 'after the run');
  if (run.sandboxed) {
    assert.deepEqual(run.answers, [`${new URL(run.url).pathname} 200`], `the server answered: ${run.answers.join(', ')}`);
  }
  log.push(`  games: ${player.games + 1}, each one the same as in Node`);
  log.push(`  requests: only the page itself${run.sandboxed ? `. The server answered 1 request: ${run.answers.join(', ')}` : ''}`);
  log.push(`  console errors: ${errors.length === 0 ? 'none' : errors.join(' | ')}`);
  player.screenshots.forEach(([label, file]) => log.push(`  screenshot, ${label}: ${file}`));
  await context.close();
  assert.deepEqual(errors, []);
  return log;
}

async function main() {
  const screenshotDir = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'alchemy_e2e'));
  fs.mkdirSync(screenshotDir, { recursive: true });
  const answers = [];
  const server = await startSandboxServer(GAME_DIR, answers);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const fileUrl = pathToFileURL(path.join(GAME_DIR, 'index.html')).href;
  const runs = [
    {
      label: 'Desktop, from file://, offline', url: fileUrl, origin: 'file://', offline: true, sandboxed: false,
      viewport: DESKTOP, touch: false, main: MAIN_GAMES.desktop,
    },
    {
      label: 'Phone, from a local server with the sandbox header and a login cookie', url: `${origin}/index.html`, origin,
      offline: false, sandboxed: true, answers, viewport: PHONE, touch: true, main: MAIN_GAMES.phone,
    },
  ];
  const browser = await chromium.launch();
  try {
    for (const run of runs) {
      console.log((await runOnce(browser, run, screenshotDir)).join('\n'));
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`PASS: 2 runs, each with 3 games of ${MAX_COOKS} cooks and the games of the levels, no console error`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
