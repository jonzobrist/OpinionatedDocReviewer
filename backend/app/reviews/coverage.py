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


def review_ranges(content: str, limit: int) -> list[tuple[int, int]]:
    """Prefer paragraph and sentence boundaries. Keep a small overlap at hard splits."""
    if limit <= 0 or len(content) <= limit:
        return [(0, len(content))]
    ranges = []
    start = 0
    while start < len(content):
        end = min(start + limit, len(content))
        overlap = 0
        if end < len(content):
            for separator in ("\n\n", "\n", ". ", " "):
                boundary = content.rfind(separator, start + limit // 2, end)
                if boundary >= 0:
                    end = boundary + len(separator)
                    break
            if not content[start:end].endswith(("\n", ". ")):
                overlap = min(200, limit // 8)
        ranges.append((start, end))
        start = end - overlap
    return ranges
