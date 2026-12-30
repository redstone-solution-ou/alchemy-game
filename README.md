# The alchemy game

## The game

![The web page of the alchemy game after 17 of 30 cooks: the pot with the last stone, the quality of each cook, and the controls of the mix, the cooking and the stone](doc/game.png)

You mix potion liquids, pick a cooking schedule and a stone, then cook the stone in the potion. A hidden recipe gives the magic quality of the stone, from 0 % to 100 %. After each cook, you get the quality of the stone. You have 30 cooks to find the recipe. The best stone of the 30 cooks gives your points.

**Play it: [web/index.html](web/index.html)**. Download this file, then open it in a web browser.

A language model plays the same game in text. Thus the repository is also an environment to test and train language models.

The repository holds:

- `alchemy_game/`: the Python package. It uses only the standard library.
  - `game.py`: the rules, the game generator, the test set and the texts of the game.
  - `benchmark.py`: the play of one game of the test set by a model, the record of a game and the summary.
  - `env.py`: the RL interface.
  - `__main__.py` and `openai_api.py`: the command that tests a model through an API of the OpenAI chat format.
- `web/index.html`: the web page of the game.
- `tests/`: the tests, and an agent that the code controls (`tests/alchemy_agent.py`).
- `doc/scores.md`: the scores of a model.

## Install

Python 3.10 or a newer version is necessary. The package has no dependency.

```bash
pip install git+https://github.com/redstone-solution-ou/alchemy-game
```

From a copy of the repository, `pip install .` also installs it. With no install, put the root of the repository on `sys.path`: then `import alchemy_game` works.

## Play the page

Open `web/index.html` in a web browser. The page is one file. It uses no server and no network, and it works on a phone and on a computer.

1. Pick a level: Easy, Medium, Hard or Hardcore.
2. Set the parts of each liquid, the heat-up time, the temperature, the cooking time, the cool-down time and the weight of the stone.
3. Tap **Cook stone 1 of 30**. The page shows the quality of the stone.
4. After 30 cooks, your best stone gives your points.

## The levels

- **Easy**: 3 of the 6 controls change the quality. The game does not show them.
- **Medium**: all the controls change the quality.
- **Hard**: as Medium, and each quality has a noise of ±10 %.
- **Hardcore**: as Medium, with 3 changes. In a hidden group of 3 controls, only the worst one counts. The temperature can have a law with 2 peaks. Each quality has a noise of up to ±15 %, smaller near 100 %. Thus only the best values show 100 %.
- **Hardcore compact**: the rules of Hardcore, for a model only. Each cook has its own session. Only the memory of the model goes from one session to the next: the reply after each cook, cut at 1000 characters.

Each game picks 3 hidden types at random: the law of the cooking time, the law of the weight, and the schedule. A seed gives the same recipe in each level. Each hidden best value is on the steps of its control, thus the best possible stone gives 100 % (in Hard, 90 % to 100 %).

## Test a model

The test set has 150 games, from the seeds 0 to 149. Below 90, the level of seed i is easy, medium or hard when i modulo 3 is 0, 1 or 2. From 90, the level is hardcore for an even seed, and hardcore compact for an odd seed. Thus `--limit 3` gives one game of each of the first 3 levels.

This command plays the games with a model behind an API of the OpenAI chat format, for example vLLM, llama.cpp or OpenRouter. It reads the API key from the environment variable of `--api-key-env` (default `OPENAI_API_KEY`):

```bash
python -m alchemy_game --base-url http://localhost:8000/v1 --model Qwen/Qwen3.5-0.8B --limit 3 --output results.json
```

| Flag | Use |
|---|---|
| `--base-url`, `--model` | The root of the API and the model id. Both are necessary. |
| `--api-key-env` | The environment variable with the API key. |
| `--limit` | The first N games of the test set. With no limit, the command plays the 150 games. |
| `--workers` | The games that play at the same time (default 1). |
| `--output` | The JSON result file (default `alchemy_results.json`). |

The result file holds the configuration, the counts, the summary and the record of each game. A failed call (a server error after 2 new tries, a timeout) gives an `error` record for its game. The exit code is 0 when each game has a score, else 1.

The prompt gives what the page shows: the goal, the hint of the level, the liquids, the range and the step of each control, and the reply format. The model replies with one line `<name>: <value>` for each liquid and each control. A reply without a valid value for each line uses its cook, and its quality is 0 %. After cook 30, the message gives the points. The reply to it is not a cook.

Do not give a model under test a tool that can read this repository: the seeds and the generator give each recipe.

To use your own harness, call `benchmark.run_item(item, new_session, call_errors)` for each item of `benchmark.load_items()`. `new_session()` gives a session with `send(text)` and `close()`. `send` gives a reply with the attributes `text` and `usage`. `call_errors` is the tuple of the exception classes of a failed call: after cook 30, the record keeps the error text. Before, the exception goes to the caller. `benchmark.summarize(records)` gives the scores.

### The record and the summary

The record of a game keeps:

- `level`, `seed`, `recipe` and `noise`: the game, with its hidden recipe, and the noise of each cook of a hard or hardcore game.
- `choices` and `problems`: the values of each cook, or `null` and the problems of a rejected reply.
- `qualities`: the quality of each cook, from 0 to 1, not rounded. `points` is 100 times the best quality.
- `replies` and `usage`: the text and the token use of the reply of each cook.
- `sessions`, in hardcore compact only: the first message, the memory, the cook and the message of the harness of each session, and before cook 30 the memory reply before the cut.
- `game_over_reply` and `game_over_usage`: the reply to the message after cook 30, or `game_over_error` when this call fails.

The summary gives `points`, the mean points, and `best_quality_by_cook`: for k from 1 to 30, the mean of the best quality after k cooks. It gives these values for all the games, and for each level in `levels`.

[doc/scores.md](doc/scores.md) gives the scores of Claude Opus 5.6 at effort low.

## Train a model

`AlchemyEnv` gives the RL interface. `reset(seed)` gives the first message. `step(reply)` gives the next message, the reward, the end flag and an info dict:

```python
from alchemy_game.env import AlchemyEnv

env = AlchemyEnv("hard")
message, done = env.reset(1000), False
while not done:
    message, reward, done, info = env.step(policy(message))
```

`policy` is the model of the training: it gets a text and gives a text. The reward of a cook is the increase of the best quality, from 0 to 1. Thus the sum of the rewards of a game is its points divided by 100. `info["quality"]` gives the exact quality of the cook. Give the model only the messages: `env.state` holds the hidden recipe.

A seed of the test set raises `ValueError`. 2 seeds can give the same game, thus the game generator also refuses each seed with the recipe of a game of the test set (`game.training_game`).

In hardcore compact, each cook has its own session. After a cook, the message asks for the memory, and the next reply is the memory: this step gives the reward 0. The message of this step then starts a new session, with the memory at its end, and `info["new_session"]` is `True`. Give this message to the policy in a new conversation.

## Run the tests

```bash
pip install pytest
python -m pytest tests
node --test tests/web/*.test.js
```

The Python tests take approximately 20 s. 11 parity tests run the scripts of `web/index.html` in Node 20 or a newer version, and compare the games and the qualities of 1600 games with `game.py`. They skip when `node` is missing. One test uses NumPy, and it skips when NumPy is missing. When you change the recipe script or the game script of the page, make the same change in `game.py`.

The end-to-end test plays the page in Chromium with Playwright, on a desktop screen and on a phone screen, and writes screenshots to a folder. Set `NODE_PATH` to a `node_modules` folder that holds Playwright:

```bash
NODE_PATH=<node_modules folder> node tests/web/e2e_click.js <screenshot folder>
```

## License

See [LICENSE](LICENSE). The random generator of the games (`game.seeded_random` and `tests/web/seeded_random.js`) is Mulberry32, a public domain algorithm.
