import pytest

from benchmarks.meaning import CASES, score


def test_benchmark_controls_and_scoring():
    assert len({c.id for c in CASES}) == len(CASES) == 20
    assert all(c.expected in {"critical", "material", "skip"} for c in CASES)
    assert CASES[12].before[:12000] == CASES[12].after[:12000]
    assert CASES[12].before != CASES[12].after
    assert score({c.id: c.before != c.after for c in CASES})["false_alarm_share"] == 5 / 19
    quiet = score({c.id: False for c in CASES})
    assert len(quiet["critical_misses"]) == 8
    assert len(quiet["other_misses"]) == 6
    assert quiet["false_alarm_share"] is None
    perfect = score({c.id: c.expected != "skip" for c in CASES})
    assert perfect["alerts"] == 14 and perfect["false_alarm_share"] == 0


def test_missing_and_invalid_predictions_fail():
    with pytest.raises(ValueError):
        score({})
    with pytest.raises(ValueError):
        score({c.id: "false" for c in CASES})
