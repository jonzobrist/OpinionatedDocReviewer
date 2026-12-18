def coverage_warning(prefix: int | None, total: int) -> str | None:
    """A common input prefix is evidence of submission, not model comprehension."""
    if prefix is None or not 0 <= prefix <= total:
        return "Full reviewer input coverage could not be verified. Check the document before approval."
    if prefix < total:
        return (
            f"Incomplete coverage. Only the first {prefix} of {total} characters were sent "
            "to all reviewers. Check the remaining text."
        )
    return None
