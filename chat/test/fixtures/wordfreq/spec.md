# wordfreq 0.1

One Python module `wordfreq.py` with one public function.

    top_words(text: str, n: int = 10) -> list[tuple[str, int]]

Rules:

- R1. Words are the runs of letters, digits and apostrophes in `text`. Every other character separates words. Words are lowercased.
- R2. Each word is counted by how many times it occurs.
- R3. The result is ordered by count, highest first. Words with the same count are ordered alphabetically, a to z.
- R4. The result holds at most `n` pairs. If `n` is 0 the result is empty. If `n` is negative, raise `ValueError`.
- R5. Text with no words gives an empty list.

Examples:

- `top_words("The cat and the hat.")` gives `[("the", 2), ("and", 1), ("cat", 1), ("hat", 1)]`
- `top_words("a b b c c c", 2)` gives `[("c", 3), ("b", 2)]`
- `top_words("Don't stop", 5)` gives `[("don't", 1), ("stop", 1)]`
- `top_words("...")` gives `[]`
