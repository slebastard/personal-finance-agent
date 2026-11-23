"""Daily price history for held lines, fetched during `pfa sync` (best effort, never fatal).

Source: justETF's public chart endpoint (EUR, market price, dividends NOT reinvested — a price
return). It answers for ETFs and for some funds; every other line simply has no file here and the
analytics fall back to interpolating the sync snapshots (and flag it).

One cited document per ISIN in `data/price_history/<ISIN>.json`; the SQLite table is rebuildable
from those files (`pfa rebuild`). A failed fetch keeps the previous file: stale beats nothing.
"""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from . import DATA

PRICE_HISTORY = DATA / "price_history"
SOURCE = "justetf"
URL = ("https://www.justetf.com/api/etfs/{isin}/performance-chart?locale=fr&currency=EUR"
       "&valuesType=MARKET_VALUE&reduceData=false&includeDividends=false&features=DIVIDENDS"
       "&dateFrom={start}&dateTo={end}")
HISTORY_START = "2024-11-15"   # the charts start in December 2024; slack for weekends/holidays before it
FETCH_KINDS = ("etf", "fund")
USER_AGENT = "Mozilla/5.0 (personal-finance-agent; personal use)"
PAUSE_S = 0.4                  # be polite: ~1 request per ISIN, spaced out


def parse_justetf(payload: object) -> list[list]:
    """justETF chart JSON -> [[YYYY-MM-DD, close], ...] sorted, de-duplicated, positives only."""
    if not isinstance(payload, dict):
        return []
    out: dict[str, float] = {}
    for pt in payload.get("series") or []:
        try:
            d = dt.date.fromisoformat(pt["date"]).isoformat()
            v = float(pt["value"]["raw"])
        except (KeyError, TypeError, ValueError):
            continue
        if v > 0:
            out[d] = v
    return [[d, out[d]] for d in sorted(out)]


def fetch_justetf(isin: str, start: str, end: str, timeout: int = 25) -> list[list]:
    """Raises on network/HTTP errors; returns [] when the instrument is unknown to justETF."""
    url = URL.format(isin=urllib.parse.quote(isin, safe=""), start=start, end=end)
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return parse_justetf(json.loads(r.read().decode("utf-8", "replace")))
    except urllib.error.HTTPError as e:
        if e.code in (400, 404):
            return []
        raise


def load_document(path: Path) -> dict | None:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    ok = isinstance(doc, dict) and isinstance(doc.get("isin"), str) and isinstance(doc.get("series"), list)
    return doc if ok else None


def refresh(isins: list[str], as_of: str, log=print, fetch=fetch_justetf, directory: Path | None = None
            ) -> dict[str, str]:
    """Fetch and store the history of each ISIN. Returns {isin: 'ok'|'unavailable'|'failed'}."""
    directory = directory or PRICE_HISTORY
    directory.mkdir(parents=True, exist_ok=True)
    end = dt.date.fromisoformat(as_of)
    start = HISTORY_START
    status: dict[str, str] = {}
    for i, isin in enumerate(sorted(set(isins))):
        if i:
            time.sleep(PAUSE_S)
        try:
            series = fetch(isin, start, (end + dt.timedelta(days=1)).isoformat())
        except Exception as e:                      # noqa: BLE001 — a price source must never fail a sync
            status[isin] = "failed"
            log(f"  ⚠ cours {isin} : {type(e).__name__}: {e} — ancien fichier conservé")
            continue
        if len(series) < 2:
            status[isin] = "unavailable"
            continue
        doc = {
            "isin": isin, "source": SOURCE,
            "source_url": f"https://www.justetf.com/fr/etf-profile.html?isin={isin}",
            "currency": "EUR", "kind": "price", "dividends": "excluded",
            "fetched_at": dt.date.today().isoformat(), "series": series,
        }
        (directory / f"{isin}.json").write_text(
            json.dumps(doc, ensure_ascii=False) + "\n", encoding="utf-8")
        status[isin] = "ok"
    return status


def load_into_db(con, directory: Path | None = None) -> int:
    """Replace the price_history table with the documents on disk. Returns the number of ISINs."""
    directory = directory or PRICE_HISTORY
    docs = [d for d in (load_document(p) for p in sorted(directory.glob("*.json"))) if d] \
        if directory.exists() else []
    with con:
        con.execute("DELETE FROM price_history")
        for d in docs:
            con.executemany(
                "INSERT OR REPLACE INTO price_history(isin, date, close, source) VALUES(?,?,?,?)",
                [(d["isin"], p[0], float(p[1]), d.get("source", SOURCE)) for p in d["series"]
                 if isinstance(p, list) and len(p) == 2])
    return len(docs)


def held_isins(doc: dict) -> list[str]:
    """ISINs of a validated snapshot worth asking justETF about."""
    return [h["isin"] for a in doc["accounts"] for h in a["holdings"]
            if h.get("isin") and h.get("kind") in FETCH_KINDS]
