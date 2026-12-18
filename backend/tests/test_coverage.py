import pytest

from app.reviews.coverage import coverage_warning


@pytest.mark.parametrize("prefix", [None, -1, 101])
def test_unverified_input(prefix):
    assert "could not be verified" in coverage_warning(prefix, 100)


def test_coverage_boundary():
    assert coverage_warning(100, 100) is None
    assert "first 99 of 100" in coverage_warning(99, 100)
