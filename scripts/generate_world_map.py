#!/usr/bin/env python3
"""
generate_world_map.py
======================

Generate ``asset/data/collection-map.json`` — unified sidecar with place
markers (lat/lng from index subset where Type == 'Lieux') plus per-country
totals faceted by item type.

A marker's ``country`` is the IWAC country the place lies in, resolved by
walking the index's ``Partie de`` chain (``iwac_utils.place_country_resolver``),
or null for a place outside the six — never ``index.countries[0]``, which
lists the countries whose press MENTIONS the place.

Usage
-----
    python3 scripts/generate_world_map.py
"""
from __future__ import annotations

import argparse
import logging
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List

from iwac_utils import (
    canonical_country,
    clean_str,
    add_standard_args,
    generate_timestamp,
    is_unknown,
    load_dataset_safe,
    parse_coordinates,
    parse_pipe_separated,
    parse_standard_args,
    place_country_resolver,
    save_json,
)


def build_map(repo_id: str) -> Dict[str, Any]:
    logger = logging.getLogger(__name__)

    # Locations from the index subset, filtered to Type == "Lieux"
    index_df = load_dataset_safe("index", repo_id=repo_id)
    locations: List[Dict[str, Any]] = []
    if index_df is not None and not index_df.empty and "Type" in index_df.columns:
        country_of = place_country_resolver(index_df)
        lieux = index_df[index_df["Type"] == "Lieux"]
        for idx in range(len(lieux)):
            title = clean_str(lieux["Titre"].iat[idx]) if "Titre" in lieux.columns else ""
            if not title:
                continue
            coord_raw = None
            if "Coordonn\u00e9es" in lieux.columns:
                coord_raw = lieux["Coordonn\u00e9es"].iat[idx]
            elif "Coordonnees" in lieux.columns:
                coord_raw = lieux["Coordonnees"].iat[idx]
            coords = parse_coordinates(coord_raw)
            if coords is None:
                continue
            count_raw = lieux["frequency"].iat[idx] if "frequency" in lieux.columns else 0
            try:
                count = int(float(count_raw)) if count_raw is not None else 0
            except (TypeError, ValueError):
                count = 0
            if count <= 0:
                continue
            locations.append({
                "name": title,
                # Where the place IS (the Partie de walk), or None outside the
                # six countries. Not countries[0]: that column lists the
                # countries whose press mentions the place.
                "country": country_of(title),
                "lat": coords[0],
                "lng": coords[1],
                "count": count,
            })

    # Country totals from content subsets, broken down by type
    subset_to_type = {
        "articles":     "article",
        "publications": "publication",
        "documents":    "document",
        "audiovisual":  "audiovisual",
        "references":   "reference",
        "images":       "image",
    }
    country_totals: Dict[str, Counter] = defaultdict(Counter)
    for subset, type_key in subset_to_type.items():
        # Only the country cell is read: a projected load keeps the OCR
        # text and the embeddings out of pandas (and is served from the
        # wide frame when the run's frame store already holds one).
        df = load_dataset_safe(subset, repo_id=repo_id, columns=["country"])
        if df is None or df.empty or "country" not in df.columns:
            continue
        for value in df["country"]:
            for country in parse_pipe_separated(value):
                # Canonicalise: the raw cell carries "Benin", "Bénin" and
                # "benin", which counted as three countries here (P16).
                country = canonical_country(country.strip())
                if not is_unknown(country):
                    country_totals[country][type_key] += 1
                    country_totals[country]["total"] += 1

    country_counts = {
        country: {
            "total": int(counter["total"]),
            "by_type": {k: int(v) for k, v in counter.items() if k != "total"},
        }
        for country, counter in sorted(country_totals.items())
    }

    logger.info("Built map with %d locations across %d countries",
                len(locations), len(country_counts))

    return {
        "locations": locations,
        "country_counts": country_counts,
        "metadata": {
            "generated_at": generate_timestamp(),
            "source": "index subset where Type == 'Lieux', filtered to valid coordinates",
            "total_locations": len(locations),
            "total_countries": len(country_counts),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", default="asset/data/collection-map.json")
    add_standard_args(parser, minify_default=False)
    args = parse_standard_args(parser)

    result = build_map(repo_id=args.repo)
    save_json(result, Path(args.output), minify=args.minify)
    logging.getLogger(__name__).info("Wrote %s", args.output)


if __name__ == "__main__":
    main()
