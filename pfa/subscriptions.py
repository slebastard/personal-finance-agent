"""Recurring-subscription detector over the imported transactions (spending only).

A heuristic, on purpose: it surfaces candidates so that the user can confirm each one is intended.
A group is the transactions sharing the same normalised bank description (digits dropped), and it
is reported as a subscription when ALL of these hold:
  * enough repetitions (>= MIN_OCCURRENCES monthly, >= 2 yearly) at a regular cadence: monthly when at
    least MIN_REGULAR_SHARE of the gaps between charges are a whole number of months (+/- GAP_SLACK_DAYS,
    so a month missing from the export does not hide a subscription), yearly when the median gap is 350-380 days,
  * present in at least MIN_COVERAGE of the months of its own span — habitual shopping that happens
    "now and then" is not a subscription,
  * a stable amount: at least MIN_STABLE_SHARE of the charges within AMOUNT_TOLERANCE of the median.
Outgoing transfers ("Vir …": rent, person-to-person) and taxes are not subscriptions and are skipped,
and so are bills whose amount floats (electricity): they would need a different rule. The monthly cost
is the LATEST charge (yearly / 12): a price rise must show in the cost, and is flagged.
Pure functions of the rows: the server mirrors them (apps/server/src/flows/subscriptions.ts) and
the parity test compares both.
"""
from __future__ import annotations

import datetime as dt
import re
import statistics

MIN_OCCURRENCES = 3
MIN_COVERAGE = 0.5
MIN_REGULAR_SHARE = 0.7
GAP_SLACK_DAYS = 4
AVG_MONTH_DAYS = 30.44
EXCLUDED_CATEGORIES = ('Taxes',)
MIN_STABLE_SHARE = 0.6
AMOUNT_TOLERANCE = 0.10
YEARLY_GAP = (350, 380)
ACTIVE_MONTHLY_DAYS = 45        # last charge older than this: it looks stopped
ACTIVE_YEARLY_DAYS = 400
NEW_WITHIN_DAYS = 75
PRICE_CHANGE = 0.05


def normalize_label(label: str) -> str:
    """Same description across months: lower-case, digits (dates, references) dropped, spaces collapsed."""
    return re.sub(r"\s+", " ", re.sub(r"[0-9]+", " ", label.lower())).strip()


def _days(a: str, b: str) -> int:
    return (dt.date.fromisoformat(b) - dt.date.fromisoformat(a)).days


def _month_index(d: str) -> int:
    return int(d[:4]) * 12 + int(d[5:7]) - 1


def _median(xs: list[float]) -> float:
    return float(statistics.median(xs))


def _is_monthly(gaps: list[int]) -> bool:
    def whole_months(g: int) -> bool:
        k = round(g / AVG_MONTH_DAYS)
        return k >= 1 and abs(g - k * AVG_MONTH_DAYS) <= GAP_SLACK_DAYS
    return sum(1 for g in gaps if whole_months(g)) / len(gaps) >= MIN_REGULAR_SHARE


def detect(rows: list[dict], as_of: str) -> dict:
    """`rows`: spending transactions {date, label, amount, category, subcategory}, any order."""
    groups: dict[str, list[dict]] = {}
    for r in sorted(rows, key=lambda r: (r["date"], r["label"], r["amount"])):
        if r["label"].lower().startswith("vir "):
            continue
        key = normalize_label(r["label"])
        if key:
            groups.setdefault(key, []).append(r)

    found = []
    for key in sorted(groups):
        txs = groups[key]
        n = len(txs)
        if n < 2:
            continue
        dates = [t["date"] for t in txs]
        amounts = [t["amount"] for t in txs]
        gaps = [_days(a, b) for a, b in zip(dates, dates[1:])]
        gap = _median(gaps)
        months = {_month_index(d) for d in dates}
        span = _month_index(dates[-1]) - _month_index(dates[0]) + 1
        med = _median(amounts)
        stable = sum(1 for a in amounts if abs(a - med) <= AMOUNT_TOLERANCE * abs(med)) / n
        if stable < MIN_STABLE_SHARE or med == 0:
            continue
        if YEARLY_GAP[0] <= gap <= YEARLY_GAP[1]:        # first: 365 days is also "a whole number of months"
            cadence = "yearly"
        elif _is_monthly(gaps):
            cadence = "monthly"
            if n < MIN_OCCURRENCES or len(months) < MIN_OCCURRENCES or len(months) / span < MIN_COVERAGE:
                continue
        else:
            continue

        last = txs[-1]
        if last["category"] in EXCLUDED_CATEGORIES:
            continue
        prev_med = _median(amounts[:-1])
        changed = n >= 3 and abs(last["amount"] - prev_med) > PRICE_CHANGE * abs(prev_med)
        since_last = _days(last["date"], as_of)
        active = since_last <= (ACTIVE_MONTHLY_DAYS if cadence == "monthly" else ACTIVE_YEARLY_DAYS)
        found.append({
            "label": last["label"], "category": last["category"], "subcategory": last["subcategory"],
            "cadence": cadence,
            "amount": round(last["amount"], 2),
            "typical_amount": round(med, 2),
            "monthly_cost": round(abs(last["amount"]) / (12 if cadence == "yearly" else 1), 2),
            "occurrences": n,
            "first_seen": dates[0], "last_seen": last["date"],
            "status": "active" if active else "stopped",
            "is_new": _days(dates[0], as_of) <= NEW_WITHIN_DAYS,
            "previous_amount": round(prev_med, 2) if changed else None,
        })
    found.sort(key=lambda s: (s["status"] != "active", -s["monthly_cost"], s["label"]))
    active = [s for s in found if s["status"] == "active"]
    return {
        "as_of": as_of,
        "subscriptions": found,
        "active_count": len(active),
        "active_monthly_cost": round(sum(s["monthly_cost"] for s in active), 2),
    }


def from_db(con) -> dict | None:
    bounds = con.execute("SELECT MAX(date) FROM transactions").fetchone()
    if not bounds or not bounds[0]:
        return None
    rows = [dict(r) for r in con.execute(
        "SELECT date, label, amount, category, subcategory FROM transactions WHERE flow='spending'")]
    return detect(rows, bounds[0])
