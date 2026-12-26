import tempfile
import unittest
from pathlib import Path

from pfa import db, flows, txedits

RULES = {"amount_review_threshold": 2000.0, "rules": [
    {"id": "gift", "match_label": "don exemple", "flow": "gift"},
    {"id": "cat-transfers", "match_category": "Transfers", "flow": "internal"}]}


def _con(tmp):
    con = db.connect(Path(tmp) / "t.db")
    rows = [
        {"id": "a1", "date": "2026-01-05", "label": "CB Boulangerie Exemple", "account": "Cpt",
         "amount": -4.2, "category": "Food", "subcategory": "Bakery", "note": None, "source": "x"},
        {"id": "b2", "date": "2026-01-06", "label": "Vir Divers", "account": "Cpt",
         "amount": 50.0, "category": "Incomes", "subcategory": "Other", "note": None, "source": "x"},
    ]
    flows.classify_all(rows, RULES)
    db.load_transactions(con, rows, "run-x")
    return con


class TxEdits(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "edits.json"
        self.con = _con(self.tmp.name)
        self._rules = flows.load_rules
        flows.load_rules = lambda path=None: RULES
        self.addCleanup(lambda: setattr(flows, "load_rules", self._rules))

    def test_comment_and_reviewed_do_not_touch_classification(self):
        r = txedits.edit(self.con, "a1", {"comment": "pain du dimanche", "reviewed": True}, self.path)
        self.assertEqual((r["comment"], r["reviewed"], r["flow"], r["edited"]),
                         ("pain du dimanche", 1, "spending", 0))

    def test_category_override_reruns_the_rules_and_is_reversible(self):
        r = txedits.edit(self.con, "a1", {"category": "Transfers"}, self.path)
        self.assertEqual((r["category"], r["flow"], r["edited"]), ("Transfers", "internal", 1))
        self.assertEqual(r["src_category"], "Food")
        r = txedits.edit(self.con, "a1", {"category": None, "subcategory": None}, self.path)
        self.assertEqual((r["category"], r["subcategory"], r["flow"], r["edited"]),
                         ("Food", "Bakery", "spending", 0))
        self.assertNotIn("a1", txedits.load(self.path))      # an empty edit leaves no trace

    def test_flow_override_wins_and_survives_a_reimport(self):
        txedits.edit(self.con, "b2", {"flow": "gift", "comment": "cadeau"}, self.path)
        # the importer resets the row…
        row = {"id": "b2", "date": "2026-01-06", "label": "Vir Divers", "account": "Cpt", "amount": 50.0,
               "category": "Incomes", "subcategory": "Other", "note": None, "source": "x"}
        flows.classify_all([row], RULES)
        db.load_transactions(self.con, [row], "run-y")
        self.assertEqual(self.con.execute("SELECT flow FROM transactions WHERE id='b2'").fetchone()[0],
                         "income")
        # …and the edits are replayed on top
        txedits.apply_all(self.con, txedits.load(self.path))
        r = dict(self.con.execute("SELECT * FROM transactions WHERE id='b2'").fetchone())
        self.assertEqual((r["flow"], r["rule_id"], r["comment"]), ("gift", "manual", "cadeau"))

    def test_validation(self):
        with self.assertRaises(txedits.EditError):
            txedits.edit(self.con, "a1", {"flow": "nonsense"}, self.path)
        with self.assertRaises(txedits.EditError):
            txedits.edit(self.con, "a1", {"bogus": 1}, self.path)
        with self.assertRaises(txedits.EditError):
            txedits.edit(self.con, "zzz", {"comment": "x"}, self.path)


if __name__ == "__main__":
    unittest.main()
