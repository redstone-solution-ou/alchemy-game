"""Test of the score page: its table gives the numbers of the input of its figure."""
import json
import re

from conftest import ROOT

ROW = re.compile(r"\| (?P<level>[A-Za-z ]+?) \| (?P<score>[\d.]+) \| (?P<low>[\d.]+) to (?P<high>[\d.]+) \| (?P<items>\d+) \|")


def test_the_table_of_the_score_page_has_the_numbers_of_scores_json():
    rows = [m.groupdict() for m in map(ROW.match, (ROOT / "doc" / "scores.md").read_text(encoding="utf-8").splitlines())
            if m]
    (panel,) = json.loads((ROOT / "doc" / "scores.json").read_text(encoding="utf-8"))["panels"]
    expected = [{"level": level["level"], "score": f"{level['score']:.1f}", "low": f"{level['interval_95'][0]:.1f}",
                 "high": f"{level['interval_95'][1]:.1f}", "items": str(level["items"])} for level in panel["levels"]]
    assert rows == expected and len(rows) == 5
