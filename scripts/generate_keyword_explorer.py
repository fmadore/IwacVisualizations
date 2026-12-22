#!/usr/bin/env python3
"""
generate_keyword_explorer.py
============================

Generate the three precomputed JSON files that back the Keyword Explorer
half of the "Index Overview" page block:

    asset/data/keyword-explorer-subjects.json
    asset/data/keyword-explorer-spatial.json
    asset/data/keyword-explorer-metadata.json

Section B of the block explores the prevalence of Dublin Core
``subject`` and ``spatial`` terms over time, per country, per
newspaper — modeled on ``iwac-dashboard/src/routes/keywords`` but
generalized to scan every content subset (articles, publications,
documents, audiovisual, references) instead of just articles, so the
keyword coverage reflects the whole IWAC corpus.

The output shape intentionally mirrors iwac-dashboard's generator so
the front-end port is mechanical:

    {
      "field": "subject",
      "years": [1961, ..., 2025],
      "top_keywords": [...],               # top 20
      "global_series": { keyword: { years, counts, total, articles } },
      "by_country":   { country: { top_keywords, series, total_keywords } },
      "by_newspaper": { newspaper: { ... } },
      "all_keywords": [ { keyword, total, articles } ],
      "stats": { total_keywords, total_occurrences, year_range, ... }
    }

Usage
-----
    python scripts/generate_keyword_explorer.py
    python scripts/generate_keyword_explorer.py --output-dir asset/data --minify
"""
from __future__ import annotations

import argparse
import logging
import os
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import pandas as pd

from iwac_utils import (
    add_standard_args,
    build_entity_index,
    linked_cells,
    parse_standard_args,
    resolve_linked_pairs,
    generate_timestamp,
    canonical_country,
    canonicalize_country_field,
    clean_str,
    extract_year,
    is_unknown,
    load_dataset_safe,
    parse_pipe_separated,
    save_json,
)

# Every content subset we scan for dct:subject + dct:spatial mentions.
# ``index`` is excluded — it's the authority file, not content.
# ``images`` (photographs) carry subject + spatial tags (no newspaper —
# the per-newspaper facet is column-guarded, so they're skipped there).
CONTENT_SUBSETS = ["articles", "publications", "documents", "audiovisual", "images", "references"]

# Size caps — the full matrix (every keyword × every year × every facet)
# is a few MB, so we trim per-facet to what a human actually interacts
# with. These mirror iwac-dashboard's defaults closely enough for the
# port while keeping the JSON payload around 2–3 MB even for the
# broader multi-subset corpus.
GLOBAL_TOP_POOL = 100      # global_series size (chart uses top 20 by default)
DEFAULT_TOP_DISPLAY = 20   # surfaced as `top_keywords`
PER_FACET_TOP = 30         # per-country / per-newspaper top keywords
# Emit per-newspaper series for every newspaper that has any keyword
# data. Previously capped at 40 for payload size, but the UI listed
# all ~79 newspapers in the filter dropdown and picking one outside
# the top 40 showed "No data available" — confusing. The extra
# ~40 series × 30 keywords × 67 years ≈ a few hundred KB, which the
# minified payload absorbs fine.
NEWSPAPER_FACET_LIMIT = None


def _pick_countries(value: Any) -> List[str]:
    """Return a list of canonical country names for a row, splitting
    multi-country cells so each country bucket gets its own count.
    Empty / unknown values (``is_unknown``) are dropped."""
    return [
        canonical_country(p) for p in parse_pipe_separated(value)
        if not is_unknown(p)
    ]


def _pick_newspaper(value: Any) -> Optional[str]:
    s = clean_str(value)
    if is_unknown(s):
        return None
    # Newspaper is usually single-valued but guard against pipe lists
    parts = parse_pipe_separated(s)
    if parts:
        first = parts[0].strip()
        return first or None
    return s


def tag_names(
    dataframes: Dict[str, pd.DataFrame],
    field: str,
    index_df: Optional[pd.DataFrame],
) -> Dict[str, List[List[str]]]:
    """The keywords of every row, per subset, homonyms kept apart.

    A keyword is the tag's label, which is what the explorer lists. Where two
    authority records share one label ("Mamadou Traoré" names two people),
    the ids tell them apart: the record with the most items keeps the plain
    label and each other one is listed as ``label (#o:id)``. A tag whose id
    is not in the index keeps its label: those are unclassed duplicates of
    the record it names. An item counts once per keyword.
    """
    lookup: Dict[str, Dict[str, Any]] = {}
    by_id: Dict[int, Dict[str, Any]] = {}
    if index_df is not None:
        lookup, by_id, _ = build_entity_index(index_df)

    resolved = {
        subset: [resolve_linked_pairs(labels, ids, lookup, by_id)
                 for labels, ids in linked_cells(df, field)]
        for subset, df in dataframes.items()
        if df is not None and not df.empty and field in df.columns
    }
    uses: Dict[str, Counter] = defaultdict(Counter)      # label -> o:id -> items
    for rows in resolved.values():
        for pairs in rows:
            for label, info in pairs:
                if info is not None:
                    uses[label][info["o_id"]] += 1
    renamed = {
        (label, o_id): f"{label} (#{o_id})"
        for label, counts in uses.items() if len(counts) > 1
        for o_id in sorted(counts, key=lambda o: (-counts[o], o))[1:]
    }
    return {
        subset: [
            list(dict.fromkeys(
                renamed.get((label, info["o_id"]), label) if info is not None else label
                for label, info in pairs
            ))
            for pairs in rows
        ]
        for subset, rows in resolved.items()
    }


def process_keywords(
    dataframes: Dict[str, pd.DataFrame],
    field: str,
    index_df: Optional[pd.DataFrame] = None,
) -> Dict[str, Any]:
    """Aggregate ``field`` (``subject`` or ``spatial``) across every
    content subset and emit the iwac-dashboard-shaped payload."""
    logger = logging.getLogger(__name__)
    logger.info("Processing field %r across %d subsets", field, len(dataframes))

    # year -> keyword -> count
    global_year_keyword: Dict[int, Counter] = defaultdict(Counter)
    # country -> year -> keyword -> count
    country_year_keyword: Dict[str, Dict[int, Counter]] = defaultdict(
        lambda: defaultdict(Counter)
    )
    # newspaper -> year -> keyword -> count
    newspaper_year_keyword: Dict[str, Dict[int, Counter]] = defaultdict(
        lambda: defaultdict(Counter)
    )

    keyword_total: Counter = Counter()
    # Distinct items per keyword — ``item_id`` is ``subset::index`` so
    # items from different subsets never collide. Matches the
    # "distinct articles" semantics of iwac-dashboard.
    keyword_items: Dict[str, Set[str]] = defaultdict(set)

    countries_set: Set[str] = set()
    newspapers_set: Set[str] = set()
    years_set: Set[int] = set()

    for subset_name, rows in tag_names(dataframes, field, index_df).items():
        df = dataframes[subset_name]
        has_date = "pub_date" in df.columns
        has_country = "country" in df.columns
        has_newspaper = "newspaper" in df.columns

        for idx, keywords in enumerate(rows):
            if not keywords:
                continue

            year = None
            if has_date:
                year = extract_year(df["pub_date"].iat[idx])
            if year is None:
                continue  # ignore anything undated — timeline needs years

            countries = _pick_countries(df["country"].iat[idx]) if has_country else []
            newspaper = _pick_newspaper(df["newspaper"].iat[idx]) if has_newspaper else None

            if countries:
                countries_set.update(countries)
            if newspaper:
                newspapers_set.add(newspaper)
            years_set.add(year)

            item_id = "%s::%d" % (subset_name, idx)
            for kw in keywords:
                keyword_total[kw] += 1
                keyword_items[kw].add(item_id)
                global_year_keyword[year][kw] += 1
                for c in countries:
                    country_year_keyword[c][year][kw] += 1
                if newspaper:
                    newspaper_year_keyword[newspaper][year][kw] += 1

    if not years_set:
        logger.warning("No dated items found for field %r — output will be empty", field)
        return {
            "field": field,
            "years": [],
            "top_keywords": [],
            "global_series": {},
            "by_country": {},
            "by_newspaper": {},
            "all_keywords": [],
            "stats": {
                "total_keywords": 0,
                "total_occurrences": 0,
                "year_range": None,
                "countries_count": 0,
                "newspapers_count": 0,
            },
        }

    sorted_years = sorted(years_set)

    # Per-series objects intentionally omit a `years` field — the chart
    # reads year labels from the top-level `years` array and aligns all
    # series to it. Repeating the years array inside every series
    # inflates the payload by ~40% across 4,000+ series.

    # Top pool used to build the global per-year series; a shorter
    # slice is surfaced as `top_keywords` for the default display.
    top_pool = [kw for kw, _ in keyword_total.most_common(GLOBAL_TOP_POOL)]

    global_series: Dict[str, Dict[str, Any]] = {}
    for kw in top_pool:
        global_series[kw] = {
            "counts": [int(global_year_keyword[y].get(kw, 0)) for y in sorted_years],
            "total": int(keyword_total[kw]),
            "articles": len(keyword_items[kw]),
        }

    # Country facet — per-country top keywords + series
    by_country: Dict[str, Dict[str, Any]] = {}
    for country in sorted(countries_set):
        country_totals: Counter = Counter()
        for y_map in country_year_keyword[country].values():
            for kw, cnt in y_map.items():
                country_totals[kw] += cnt
        country_top = [kw for kw, _ in country_totals.most_common(PER_FACET_TOP)]
        by_country[country] = {
            "top_keywords": country_top,
            "series": {
                kw: {
                    "counts": [int(country_year_keyword[country][y].get(kw, 0)) for y in sorted_years],
                }
                for kw in country_top
            },
            "total_keywords": len(country_totals),
        }

    # Newspaper facet — emitted for every newspaper that has any
    # keyword data. If ``NEWSPAPER_FACET_LIMIT`` is set, only the
    # top-N by total mention volume are kept (legacy cap); current
    # default is None which means "all newspapers" so the filter
    # dropdown in the UI never lists a newspaper without data.
    top_newspapers: Optional[Set[str]] = None
    if NEWSPAPER_FACET_LIMIT is not None:
        newspaper_volume: Counter = Counter()
        for newspaper, y_map in newspaper_year_keyword.items():
            total = 0
            for kw_map in y_map.values():
                total += sum(kw_map.values())
            newspaper_volume[newspaper] = total
        top_newspapers = set(
            n for n, _ in newspaper_volume.most_common(NEWSPAPER_FACET_LIMIT)
        )

    by_newspaper: Dict[str, Dict[str, Any]] = {}
    for newspaper in sorted(newspapers_set):
        if top_newspapers is not None and newspaper not in top_newspapers:
            continue
        n_totals: Counter = Counter()
        for y_map in newspaper_year_keyword[newspaper].values():
            for kw, cnt in y_map.items():
                n_totals[kw] += cnt
        n_top = [kw for kw, _ in n_totals.most_common(PER_FACET_TOP)]
        by_newspaper[newspaper] = {
            "top_keywords": n_top,
            "series": {
                kw: {
                    "counts": [int(newspaper_year_keyword[newspaper][y].get(kw, 0)) for y in sorted_years],
                }
                for kw in n_top
            },
            "total_keywords": len(n_totals),
        }

    all_keywords = [
        {
            "keyword": kw,
            "total": int(cnt),
            "articles": len(keyword_items[kw]),
        }
        for kw, cnt in keyword_total.most_common()
    ]

    return {
        "field": field,
        "years": sorted_years,
        "top_keywords": top_pool[:DEFAULT_TOP_DISPLAY],
        "global_series": global_series,
        "by_country": by_country,
        "by_newspaper": by_newspaper,
        "all_keywords": all_keywords,
        "stats": {
            "total_keywords": len(keyword_total),
            "total_occurrences": int(sum(keyword_total.values())),
            "year_range": [sorted_years[0], sorted_years[-1]],
            "countries_count": len(countries_set),
            "newspapers_count": len(newspapers_set),
        },
    }


def build_metadata(
    dataframes: Dict[str, pd.DataFrame],
    subjects: Dict[str, Any],
    spatial: Dict[str, Any],
) -> Dict[str, Any]:
    """Collection-level metadata for the filter sidebar and dataset
    info card. Countries and newspapers are deduplicated across all
    content subsets."""
    countries: Set[str] = set()
    newspapers: Set[str] = set()
    total_items = 0

    for df in dataframes.values():
        if df is None or df.empty:
            continue
        total_items += int(len(df))
        if "country" in df.columns:
            for raw in df["country"]:
                countries.update(_pick_countries(raw))
        if "newspaper" in df.columns:
            for raw in df["newspaper"]:
                n = _pick_newspaper(raw)
                if n:
                    newspapers.add(n)

    year_range = subjects.get("stats", {}).get("year_range") or spatial.get("stats", {}).get("year_range")

    return {
        "total_articles": total_items,
        "countries": sorted(countries),
        "newspapers": sorted(newspapers),
        "subjects": {
            "total_keywords": subjects["stats"]["total_keywords"],
            "total_occurrences": subjects["stats"]["total_occurrences"],
            "top_5": subjects["top_keywords"][:5],
        },
        "spatial": {
            "total_keywords": spatial["stats"]["total_keywords"],
            "total_occurrences": spatial["stats"]["total_occurrences"],
            "top_5": spatial["top_keywords"][:5],
        },
        "year_range": year_range,
        "generated_at": generate_timestamp(),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    # Minified by default: run_all passes no flags, so the default IS the
    # published form, and pretty-printed the two bundles shipped at 3.09 and
    # 2.56 MB (695 and 410 KB minified) to every Index Overview visit (V-16).
    add_standard_args(parser, minify_default=True)
    parser.add_argument(
        "--output-dir",
        default="asset/data",
        help="Directory to write the three JSON files, relative to the module root",
    )
    args = parse_standard_args(parser)
    logger = logging.getLogger(__name__)

    token = os.getenv("HF_TOKEN") or None
    if token is None:
        logger.warning("No HF_TOKEN set — the default dataset is a private mirror; anonymous access will 401 unless --repo points at a public repo.")

    logger.info("Loading content subsets from %s", args.repo)
    dataframes: Dict[str, pd.DataFrame] = {}
    for subset in CONTENT_SUBSETS:
        df = load_dataset_safe(subset, repo_id=args.repo, token=token)
        if df is None:
            continue
        if "country" in df.columns:
            df["country"] = df["country"].apply(canonicalize_country_field)
        dataframes[subset] = df

    if not dataframes:
        raise RuntimeError("No content subsets loaded — aborting")

    index_df = load_dataset_safe("index", repo_id=args.repo, token=token)
    subjects_payload = process_keywords(dataframes, "subject", index_df)
    spatial_payload = process_keywords(dataframes, "spatial", index_df)
    metadata = build_metadata(dataframes, subjects_payload, spatial_payload)

    output_dir = Path(args.output_dir)
    if not output_dir.is_absolute():
        module_root = Path(__file__).resolve().parent.parent
        output_dir = module_root / output_dir
    output_dir.mkdir(parents=True, exist_ok=True)

    save_json(subjects_payload, output_dir / "keyword-explorer-subjects.json", minify=args.minify)
    save_json(spatial_payload,  output_dir / "keyword-explorer-spatial.json",  minify=args.minify)
    save_json(metadata,         output_dir / "keyword-explorer-metadata.json", minify=args.minify)

    logger.info("")
    logger.info("Keyword explorer data written to %s", output_dir)
    logger.info("  subjects: %d keywords, %d occurrences",
                subjects_payload["stats"]["total_keywords"],
                subjects_payload["stats"]["total_occurrences"])
    logger.info("  spatial:  %d keywords, %d occurrences",
                spatial_payload["stats"]["total_keywords"],
                spatial_payload["stats"]["total_occurrences"])
    logger.info("  countries: %d, newspapers: %d",
                len(metadata["countries"]), len(metadata["newspapers"]))


if __name__ == "__main__":
    main()
