'use strict';

const fs = require('node:fs');
const path = require('node:path');

const folder = path.resolve(process.argv[2]);
const { Recipe, Game, View } = require(path.join(folder, 'page_scripts.js'));
const { seededRandom } = require(path.join(folder, 'seeded_random.js'));

function draws({ seed, count }) {
  const random = seededRandom(seed);
  return Array.from({ length: count }, () => random());
}

function played({ seed, level, choices }) {
  const game = choices.reduce((current, choice) => Game.cook(current, choice), Game.newGame(seededRandom(seed), level));
  return {
    game: { ...game, cooks: [] },
    best: Recipe.bestChoice(game.recipe),
    start: Recipe.startChoice(game.recipe),
    qualities: game.cooks.map((stone) => stone.quality),
    percents: game.cooks.map((stone) => Game.percentText(stone.quality)),
    points: Game.points(game),
    gameOver: View.resultLine(game).text,
    goal: View.goalText(game),
    hint: View.levelHint(game, game.level),
    cookHint: View.cookHint(Recipe.controlOf(game.recipe, 'cookMinutes')),
  };
}

const request = JSON.parse(fs.readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify({
  draws: request.draws.map(draws),
  rounds: request.rounds.map((value) => Math.round(value)),
  percents: request.percents.map((quality) => Game.percentText(quality)),
  games: request.games.map(played),
}));
