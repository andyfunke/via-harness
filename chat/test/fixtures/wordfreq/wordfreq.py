import re


def top_words(text, n=10):
    if n < 0:
        raise ValueError("n must not be negative")
    counts = {}
    for word in re.findall(r"[A-Za-z0-9']+", text):
        word = word.lower()
        counts[word] = counts.get(word, 0) + 1
    ordered = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return ordered[:n]
