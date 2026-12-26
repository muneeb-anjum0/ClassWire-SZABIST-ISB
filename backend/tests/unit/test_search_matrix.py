"""Run the browser's exact result-set contracts against server search."""

import json
from pathlib import Path

import pytest

from scraper.smart_search import search_timetable


MATRIX = json.loads((Path(__file__).resolve().parents[3] / "frontend/src/tests/search-matrix.json").read_text())


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("case", MATRIX["cases"], ids=lambda case: case["query"])
def test_search_matrix(case, reverse):
    rows = [dict(row, fixture_id=i) for i, row in enumerate(MATRIX["items"])]
    result = search_timetable(case["query"], rows[::-1] if reverse else rows)
    assert sorted(row["fixture_id"] for row in result["items"]) == case["expected"]
