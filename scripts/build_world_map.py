#!/usr/bin/env python3
"""Slim a Natural Earth countries GeoJSON into the world map the Patrimoine page draws.

Source: Natural Earth, "Admin 0 - Countries", 1:110m (public domain, https://www.naturalearthdata.com).
    curl -L -o ne_110m_admin_0_countries.geojson \
      https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson
Run on a file you downloaded into its OWN folder, with isolated mode so nothing next to it is imported:
    python3 -I scripts/build_world_map.py <countries.geojson> apps/web/src/assets/world.json

Each feature keeps one property, `name`, set to the English country name used by pfa/taxonomy.py
(that is the key the exposure rows are joined on). Coordinates are rounded to 2 decimals; Antarctica
is dropped. At 1:110m a few small states (Hong Kong, Singapore) are not drawn: the page lists them.
"""
import json
import sys

# Natural Earth ADMIN name -> the name taxonomy.country() produces
RENAME = {"United States of America": "United States", "Czechia": "Czech Republic"}
SKIP = {"Antarctica"}


def rnd(c):
    return [round(c[0], 2), round(c[1], 2)] if isinstance(c[0], (int, float)) else [rnd(x) for x in c]


def main(src: str, dst: str) -> None:
    feats = json.load(open(src, encoding="utf-8"))["features"]
    out = []
    for f in feats:
        admin = f["properties"]["ADMIN"]
        if admin in SKIP:
            continue
        out.append({"type": "Feature", "properties": {"name": RENAME.get(admin, admin)},
                    "geometry": {"type": f["geometry"]["type"], "coordinates": rnd(f["geometry"]["coordinates"])}})
    json.dump({"type": "FeatureCollection", "features": out}, open(dst, "w", encoding="utf-8"),
              separators=(",", ":"), ensure_ascii=False)
    print(f"{len(out)} countries -> {dst}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
