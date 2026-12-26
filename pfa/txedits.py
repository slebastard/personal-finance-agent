"""The user's own edits on individual transactions: a comment, a category, a nature, "reviewed".

Why a separate file: Bankin' stays the source of the rows, and a re-import (INSERT OR REPLACE) resets
every column it knows. The edits therefore live in `data/transaction_edits.json`, keyed by the stable
transaction id, and are replayed on top of the rows after every import and every rebuild. Re-importing
an overlapping export never loses a comment.

    {"<tx id>": {"comment": str, "category": str, "subcategory": str, "flow": str,
                 "reviewed": bool, "updated_at": "YYYY-MM-DD"}}

Semantics of an edit:
  * `category` / `subcategory` replace Bankin's; the nature is then re-derived by the rules
    (label rules still win, exactly as at import);
  * `flow` forces the nature (rule_id = "manual") and wins over any rule;
  * `comment` is the user's own note, distinct from the Bankin' `note` column;
  * `reviewed` is the user's "I looked at this" tick.
An edit whose fields are all empty is removed.
"""
from __future__ import annotations

import datetime as dt
import json
import sqlite3
from pathlib import Path

from . import DATA, flows

EDITS_FILE = DATA / "transaction_edits.json"
FIELDS = ("comment", "category", "subcategory", "flow", "reviewed")
MAX_COMMENT = 2000
MAX_LABEL = 120


class EditError(ValueError):
    pass


def load(path: Path | None = None) -> dict[str, dict]:
    p = path or EDITS_FILE
    if not p.exists():
        return {}
    doc = json.loads(p.read_text(encoding="utf-8"))
    if not isinstance(doc, dict):
        raise EditError(f"{p}: un objet {{id: édition}} est attendu")
    return doc


def save(edits: dict[str, dict], path: Path | None = None) -> None:
    p = path or EDITS_FILE
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(edits, ensure_ascii=False, indent=1, sort_keys=True) + "\n",
                   encoding="utf-8")
    tmp.replace(p)


def clean(patch: dict) -> dict:
    """Validate one patch. A None / "" value means "remove this override"."""
    unknown = set(patch) - set(FIELDS)
    if unknown:
        raise EditError(f"champs inconnus : {sorted(unknown)}")
    out: dict = {}
    for k, v in patch.items():
        if k == "reviewed":
            if v is not None and not isinstance(v, bool):
                raise EditError("reviewed : booléen attendu")
            out[k] = v
            continue
        if v is not None and not isinstance(v, str):
            raise EditError(f"{k} : texte attendu")
        v = (v or "").strip() or None
        if k == "comment" and v and len(v) > MAX_COMMENT:
            raise EditError(f"comment : {MAX_COMMENT} caractères maximum")
        if k in ("category", "subcategory") and v and len(v) > MAX_LABEL:
            raise EditError(f"{k} : {MAX_LABEL} caractères maximum")
        if k == "flow" and v and v not in flows.NATURES:
            raise EditError(f"flow : l'une de {flows.NATURES}")
        out[k] = v
    return out


def merge(current: dict | None, patch: dict) -> dict | None:
    """Apply a patch to one edit; returns None when nothing is left of it."""
    e = dict(current or {})
    for k, v in clean(patch).items():
        if v in (None, False) and k != "reviewed":
            e.pop(k, None)
        elif v is None:
            e.pop(k, None)
        else:
            e[k] = v
    e.pop("updated_at", None)
    if not any(e.get(k) not in (None, False) for k in FIELDS):
        return None
    e["updated_at"] = dt.date.today().isoformat()
    return e


def _apply_one(con: sqlite3.Connection, tx_id: str, e: dict | None, rules: dict) -> bool:
    row = con.execute("SELECT * FROM transactions WHERE id=?", (tx_id,)).fetchone()
    if row is None:
        return False
    r = dict(row)
    e = e or {}
    # Bankin's own values are kept in src_*: an override is computed from them, so removing it restores them
    r["category"] = e.get("category") or row["src_category"] or row["category"]
    r["subcategory"] = (e.get("subcategory") if e.get("category") or e.get("subcategory")
                        else (row["src_subcategory"] if row["src_category"] is not None
                              else row["subcategory"]))
    r["flow"], r["rule_id"] = flows.classify(r, rules)
    r["period_month"] = flows.period_month(r, rules)
    if e.get("flow"):
        r["flow"], r["rule_id"], r["period_month"] = e["flow"], "manual", None
    con.execute(
        "UPDATE transactions SET category=?, subcategory=?, flow=?, rule_id=?, period_month=?, "
        "comment=?, reviewed=?, edited=? WHERE id=?",
        (r["category"], r["subcategory"], r["flow"], r["rule_id"], r["period_month"],
         e.get("comment"), int(bool(e.get("reviewed"))),
         int(bool(e.get("category") or e.get("subcategory") or e.get("flow"))), tx_id))
    return True


def apply_all(con: sqlite3.Connection, edits: dict[str, dict] | None = None) -> int:
    """Replay every edit on the table (after an import or a rebuild). Unknown ids are skipped."""
    edits = load() if edits is None else edits
    rules = flows.load_rules()
    n = 0
    with con:
        # rows replayed from a transactions.jsonl written before src_* existed: what they hold IS Bankin's
        # (an edited row always carries its src_* from the moment the edit is made)
        con.execute("UPDATE transactions SET src_category=category, src_subcategory=subcategory "
                    "WHERE src_category IS NULL AND src_subcategory IS NULL AND edited=0")
        for tx_id, e in edits.items():
            n += _apply_one(con, tx_id, e, rules)
    return n


def edit(con: sqlite3.Connection, tx_id: str, patch: dict, path: Path | None = None) -> dict:
    """Record one patch, apply it, return the stored row. The one write path of the review page."""
    if con.execute("SELECT 1 FROM transactions WHERE id=?", (tx_id,)).fetchone() is None:
        raise EditError(f"transaction introuvable : {tx_id}")
    edits = load(path)
    new = merge(edits.get(tx_id), patch)
    if new is None:
        edits.pop(tx_id, None)
    else:
        edits[tx_id] = new
    with con:
        _apply_one(con, tx_id, new, flows.load_rules())
    save(edits, path)
    return dict(con.execute("SELECT * FROM transactions WHERE id=?", (tx_id,)).fetchone())
