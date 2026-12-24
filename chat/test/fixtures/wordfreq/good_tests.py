import unittest
from wordfreq import top_words


class WordFreq(unittest.TestCase):
    def test_r1_words_are_lowercased_runs(self):
        self.assertEqual(top_words("Don't stop"), [("don't", 1), ("stop", 1)])

    def test_r1_other_characters_separate(self):
        self.assertEqual(top_words("a-b,c"), [("a", 1), ("b", 1), ("c", 1)])

    def test_r2_counts(self):
        self.assertEqual(top_words("a b b c c c", 1), [("c", 3)])

    def test_r3_count_then_alphabetical(self):
        self.assertEqual(top_words("The cat and the hat."), [("the", 2), ("and", 1), ("cat", 1), ("hat", 1)])

    def test_r4_limit(self):
        self.assertEqual(top_words("a b b c c c", 2), [("c", 3), ("b", 2)])

    def test_r4_zero(self):
        self.assertEqual(top_words("a b", 0), [])

    def test_r4_negative(self):
        with self.assertRaises(ValueError):
            top_words("a", -1)

    def test_r5_no_words(self):
        self.assertEqual(top_words("..."), [])


if __name__ == "__main__":
    unittest.main()
