import pytest

from app.reviews.coverage import coverage_warning


@pytest.mark.parametrize("prefix", [None, -1, 101])
def test_unverified_input(prefix):
    assert "could not be verified" in coverage_warning(prefix, 100)


def test_coverage_boundary():
    assert coverage_warning(100, 100) is None
    assert "first 99 of 100" in coverage_warning(99, 100)


@pytest.mark.parametrize("limit", [0, 1, 7, 23, 100, 12000])
def test_bounded_passages_leave_no_gaps(limit):
    from app.reviews.coverage import review_ranges

    text = "a" * 250 + "\n\n# New section\nSentence. Some more text. 🌲" * 8
    cursor = 0
    for start, end in review_ranges(text, limit):
        assert start <= cursor < end <= len(text)
        assert not limit or end - start <= limit
        cursor = end
    assert cursor == len(text)


@pytest.mark.parametrize("status", ["queued", "running", "retrying", "partial", "failed", "completed"])
def test_only_completed_jobs_report_submitted_extent(status):
    from app.schemas.review_job import ReviewJobRead

    job = ReviewJobRead.model_construct(status=status, input_prefix_chars=500)
    assert job.model_dump()["input_prefix_chars"] == (500 if status == "completed" else None)
