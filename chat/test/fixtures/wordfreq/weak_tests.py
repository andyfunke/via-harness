import unittest
from wordfreq import top_words


class T(unittest.TestCase):
    def test_r1_words(self):
        self.assertEqual(top_words("a"), [("a", 1)])

    def test_r2_count(self):
        self.assertEqual(top_words("a a"), [("a", 2)])

    def test_r3_order(self):
        self.assertEqual(top_words("a"), [("a", 1)])

    def test_r4_limit(self):
        self.assertEqual(top_words("a", 5), [("a", 1)])

    def test_r5_none(self):
        self.assertEqual(top_words(""), [])
