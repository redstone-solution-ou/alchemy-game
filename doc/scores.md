# Scores of Claude Opus 5.6 at effort low

![Points of Claude Opus 5.6 at effort low for each level, with the 95 % interval](scores.png)

| Level | Points | 95 % interval | Games | Seeds |
| --- | --- | --- | --- | --- |
| Easy | 97.8 | 94.5 to 100.0 | 30 | 0 to 87, step 3 |
| Medium | 86.5 | 81.4 to 91.2 | 30 | 1 to 88, step 3 |
| Hard | 82.4 | 78.2 to 86.3 | 30 | 2 to 89, step 3 |
| Hardcore | 71.6 | 66.5 to 76.7 | 30 | 90 to 148, step 2 |
| Hardcore compact | 76.5 | 72.1 to 80.8 | 30 | 91 to 149, step 2 |

The points of a game are 100 times the quality of its best stone of the 30 cooks.
The score of a level is the mean points of its 30 games of the test set.

- Model: `claude-opus-5-6`.
- Effort: `low`.
- Harness: Claude Code. Each game has one multi-turn session.
  In Hardcore compact, each cook has its own session, with a memory of at most 1000 characters.
- Date: 2026-12-26.
- 95 % interval: percentile bootstrap over the games, with 10,000 draws.

Hardcore and Hardcore compact: the 2 levels have the same rules, but different seeds, thus different hidden recipes.

These commands make the figure:

```sh
pip install matplotlib
python doc/plot_scores.py
```

Matplotlib is not a dependency of the package.
