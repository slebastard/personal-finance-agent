"""Per-line variations (L7D / LM / L3M / LY): API price history first, snapshot interpolation as a flagged fallback."""
import datetime as dt
import tempfile
import unittest
from pathlib import Path

from pfa import analytics, db, pricehistory


def _con(tmp):
    con = db.connect(Path(tmp) / "t.db")
    con.execute("INSERT INTO accounts(id, name, institution, envelope) VALUES('a1','Compte A','Banque X','pea')")
    return con


def _hold(con, as_of, key, isin, kind, qty, price, value):
    con.execute("INSERT OR IGNORE INTO snapshots(as_of, total_value) VALUES(?,0)", (as_of,))
    con.execute("INSERT INTO holdings(as_of, account_id, key, isin, name, kind, quantity, unit_price, value) "
                "VALUES(?,?,?,?,?,?,?,?,?)", (as_of, "a1", key, isin, key, kind, qty, price, value))


class ShiftBack(unittest.TestCase):
    def test_days_and_months(self):
        d = dt.date(2026, 11, 20)
        self.assertEqual(analytics.shift_back(d, "days", 7), dt.date(2026, 11, 13))
        self.assertEqual(analytics.shift_back(d, "months", 1), dt.date(2026, 10, 20))
        self.assertEqual(analytics.shift_back(d, "months", 12), dt.date(2025, 11, 20))

    def test_month_end_is_clamped(self):
        self.assertEqual(analytics.shift_back(dt.date(2026, 3, 31), "months", 1), dt.date(2026, 2, 28))
        self.assertEqual(analytics.shift_back(dt.date(2026, 1, 15), "months", 3), dt.date(2025, 10, 15))
        self.assertEqual(analytics.shift_back(dt.date(2026, 2, 28), "months", 12), dt.date(2025, 2, 28))


class Variations(unittest.TestCase):
    def test_interpolated_between_two_snapshots_uses_unit_price(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = _con(tmp)
            # a purchase between the two syncs (quantity 1 -> 2) must not read as performance
            _hold(con, "2026-11-01", "f", None, "fund", 1, 100.0, 100.0)
            _hold(con, "2026-11-11", "f", None, "fund", 2, 110.0, 220.0)
            _hold(con, "2026-11-21", "f", None, "fund", 2, 120.0, 240.0)
            v = analytics.variations(con, "2026-11-21")[("a1", "f")]
            # 7 days back = 11-14 -> 110 + 10 * 3/10 = 113
            self.assertEqual(v["l7d"]["source"], "interpolated")
            self.assertEqual(v["l7d"]["points"], ["2026-11-11", "2026-11-21"])
            self.assertAlmostEqual(v["l7d"]["pct"], 120 / 113 - 1)
            # 1 month back = 10-21, before the first sync point: no extrapolation
            self.assertIsNone(v["lm"])
            self.assertIsNone(v["l3m"])
            self.assertIsNone(v["ly"])

    def test_value_is_used_for_lines_without_unit_price(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = _con(tmp)
            _hold(con, "2026-11-01", "c", None, "cash", None, None, 1000.0)
            _hold(con, "2026-11-21", "c", None, "cash", None, None, 1100.0)
            v = analytics.variations(con, "2026-11-21")[("a1", "c")]
            self.assertAlmostEqual(v["l7d"]["pct"], 1100 / (1000 + 100 * 13 / 20) - 1)

    def test_api_history_wins_and_is_flagged_as_api(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = _con(tmp)
            _hold(con, "2026-11-20", "e", "IE00TEST0001", "etf", 1, 120.0, 120.0)
            con.executemany("INSERT INTO price_history VALUES('IE00TEST0001',?,?,'justetf')",
                            [("2025-11-20", 100.0), ("2026-10-20", 110.0), ("2026-11-13", 115.0),
                             ("2026-11-20", 120.0)])
            v = analytics.variations(con, "2026-11-20")[("a1", "e")]
            self.assertEqual(v["l7d"], {"pct": 120 / 115 - 1, "source": "api", "points": ["2026-11-13", "2026-11-20"]})
            self.assertAlmostEqual(v["lm"]["pct"], 120 / 110 - 1)
            self.assertAlmostEqual(v["ly"]["pct"], 0.2)

    def test_api_series_not_covering_a_target_falls_back_to_snapshots(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = _con(tmp)
            _hold(con, "2026-11-10", "e", "IE00TEST0001", "etf", 1, 100.0, 100.0)
            _hold(con, "2026-11-20", "e", "IE00TEST0001", "etf", 1, 110.0, 110.0)
            con.executemany("INSERT INTO price_history VALUES('IE00TEST0001',?,?,'justetf')",
                            [("2026-11-12", 105.0), ("2026-11-20", 110.0)])
            v = analytics.variations(con, "2026-11-20")[("a1", "e")]
            self.assertEqual(v["l7d"]["source"], "api")
            self.assertIsNone(v["lm"])                           # neither source reaches 10-20


class Timeseries(unittest.TestCase):
    def test_dates_are_monthly_since_dec_2024_plus_weekly_last_3_months(self):
        ds = analytics.series_dates("2026-11-20")
        self.assertEqual(ds[0], "2024-12-01")
        self.assertIn("2026-01-01", ds)                       # the base date is a grid point
        self.assertIn("2026-11-20", ds)
        self.assertIn("2026-11-13", ds)
        self.assertIn("2026-08-21", ds)                       # 13 weeks back, inside the 3-month window
        self.assertNotIn("2026-08-14", ds)                    # outside the window and not a 1st of month
        self.assertEqual(ds, sorted(set(ds)))
        self.assertEqual(sum(1 for d in ds if d < "2026-08-20"), 21)   # monthly only before the window

    def test_market_lines_are_indexed_and_the_rest_is_one_point_per_sync(self):
        with tempfile.TemporaryDirectory() as tmp:
            con = _con(tmp)
            for d in ("2026-11-01", "2026-11-20"):
                _hold(con, d, "e", "IE00TEST0001", "etf", 1, 120.0, 120.0)
                _hold(con, d, "c", None, "cash", None, None, 500.0)
            con.executemany("INSERT INTO price_history VALUES('IE00TEST0001',?,?,'justetf')",
                            [("2025-12-30", 50.0), ("2026-01-02", 100.0), ("2026-11-20", 120.0)])
            t = analytics.timeseries(con, "2026-11-20")
            m = t["market"][0]
            self.assertEqual((m["isin"], m["base_date_used"]), ("IE00TEST0001", "2026-01-01"))
            pts = dict(m["points"])
            self.assertAlmostEqual(pts["2026-01-01"], 100.0)   # last close on or before the base date
            self.assertAlmostEqual(pts["2026-11-20"], 240.0)
            self.assertEqual([s["key"] for s in t["synced"]], ["c"])
            self.assertEqual(t["synced"][0]["points"], [["2026-11-01", 500.0], ["2026-11-20", 500.0]])


class PriceHistoryStore(unittest.TestCase):
    PAYLOAD = {"series": [
        {"date": "2026-11-18", "value": {"raw": 10.5}}, {"date": "2026-11-17", "value": {"raw": 10.0}},
        {"date": "bad", "value": {"raw": 1}}, {"date": "2026-11-19", "value": {"raw": 0}},
        {"date": "2026-11-20", "value": {}}]}

    def test_parse_sorts_and_drops_bad_points(self):
        self.assertEqual(pricehistory.parse_justetf(self.PAYLOAD), [["2026-11-17", 10.0], ["2026-11-18", 10.5]])
        self.assertEqual(pricehistory.parse_justetf("nope"), [])

    def test_refresh_is_never_fatal_and_keeps_the_previous_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            ok = lambda isin, s, e: [["2026-11-17", 10.0], ["2026-11-18", 10.5]]
            self.assertEqual(pricehistory.refresh(["IE00A"], "2026-11-20", lambda *_: None, ok, d), {"IE00A": "ok"})

            def boom(isin, s, e):
                raise OSError("network down")
            logs = []
            self.assertEqual(pricehistory.refresh(["IE00A"], "2026-11-20", logs.append, boom, d), {"IE00A": "failed"})
            self.assertTrue((d / "IE00A.json").exists())
            self.assertEqual(pricehistory.refresh(["IE00B"], "2026-11-20", logs.append, lambda *_: [], d),
                             {"IE00B": "unavailable"})
            self.assertFalse((d / "IE00B.json").exists())
            con = db.connect(d / "x.db")
            self.assertEqual(pricehistory.load_into_db(con, d), 1)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM price_history").fetchone()[0], 2)


if __name__ == "__main__":
    unittest.main()
