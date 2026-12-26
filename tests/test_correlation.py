"""Weekly-return correlation between lines (pfa.analytics.corr_matrix). Fictional prices only."""
import datetime as dt
import math
import unittest

from pfa import analytics

AS_OF = "2026-06-30"


def series(fn, days=420):
    """Calendar-daily closes ending on AS_OF, like the stored price histories."""
    end = dt.date.fromisoformat(AS_OF)
    out = []
    for k in range(days, -1, -1):
        d = end - dt.timedelta(days=k)
        out.append((d.isoformat(), fn(days - k)))
    return out


def wiggle(i):                  # a deterministic, non-trivial sequence of daily moves
    return math.sin(i / 3.1) + 0.4 * math.cos(i / 1.7)


class CorrMatrixTests(unittest.TestCase):
    def setUp(self):
        base = series(lambda i: 100 * math.exp(0.002 * i + 0.05 * wiggle(i)))
        self.prices = {
            "AAA": base,
            "BBB": [(d, v * 2) for d, v in base],                                         # same returns
            "CCC": series(lambda i: 100 * math.exp(0.002 * i - 0.05 * wiggle(i))),       # mirrored moves
            "DDD": series(lambda i: 100.0),                                               # flat: no variance
        }

    def test_identical_returns_correlate_to_one_and_the_matrix_is_symmetric(self):
        m = analytics.corr_matrix(self.prices, AS_OF, 364)["matrix"]
        self.assertAlmostEqual(m[0][1], 1.0, places=9)
        self.assertAlmostEqual(m[0][0], 1.0, places=9)
        for i in range(4):
            for j in range(4):
                self.assertEqual(m[i][j], m[j][i])

    def test_mirrored_moves_are_anticorrelated_and_the_coefficient_is_bounded(self):
        m = analytics.corr_matrix(self.prices, AS_OF, 364)["matrix"]
        self.assertLess(m[0][2], -0.9)
        for row in m:
            for v in row:
                self.assertTrue(v is None or -1.0 <= v <= 1.0)

    def test_a_flat_line_has_no_coefficient_rather_than_a_zero(self):
        m = analytics.corr_matrix(self.prices, AS_OF, 364)["matrix"]
        self.assertIsNone(m[0][3])
        self.assertIsNone(m[3][3])

    def test_too_short_a_common_history_gives_null_with_the_observation_count(self):
        short = {"AAA": self.prices["AAA"], "NEW": self.prices["AAA"][-60:]}      # ~8 weeks in common
        r = analytics.corr_matrix(short, AS_OF, 364)
        self.assertIsNone(r["matrix"][0][1])
        self.assertLess(r["obs"][0][1], analytics.CORR_MIN_OBS)
        self.assertGreaterEqual(r["obs"][0][0], analytics.CORR_MIN_OBS)

    def test_the_window_bounds_the_number_of_weekly_returns(self):
        one_year = analytics.corr_matrix(self.prices, AS_OF, 364)
        everything = analytics.corr_matrix(self.prices, AS_OF, None)
        self.assertEqual(one_year["samples"], 52)
        self.assertEqual(one_year["obs"][0][1], 52)
        self.assertGreater(everything["samples"], one_year["samples"])


if __name__ == "__main__":
    unittest.main()
