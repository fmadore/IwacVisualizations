#!/usr/bin/env python3
"""
generate_press_bylines.py
=========================

Generate ``asset/data/press-bylines.json`` for the IwacVisualizations
module's Press Bylines page block — who signed the West African press in
the IWAC ``articles`` subset.

Coverage (verified 2026-07-02): ~79 % of articles carry an ``author``
byline; 2,463 distinct names, 225 of them with ≥ 10 articles. Bylines
include press agencies (e.g. Agence Togolaise de Presse) alongside
journalists — the block labels them plainly as bylines, not people.

Authority join: a byline is linked through ``author_ids`` to the IWAC
index's ``Personnes`` records (``iwac_utils.resolve_linked_pairs``); the
name is matched (``Titre`` + ``Titre alternatif``, normalized by the shared
``build_entity_index``) only on a row that carries no ids. A byline counts
under its authority record, so two people who share a name stay apart; a
byline linked to a classless stub outside the index, or left as a literal,
counts under its name with ``o_id: null``.

Payload shape (top-level keys)
------------------------------
    metadata   — standard provenance block (+ match statistics)
    summary    — {articles, signed, pct_signed, unique, prolific}
                 (`prolific` = names with >= --prolific-min articles)
    by_year    — aligned arrays {years, total, signed}; the front-end
                 derives the share-of-signed trend from the two counts
    top        — top --top-n bylines by article count:
                 {name, count, first, last, o_id|null,
                  newspapers: [top 3], subjects: [top 5]}

Usage
-----
    python scripts/generate_press_bylines.py
    python scripts/generate_press_bylines.py --top-n 25 --no-minify -v

Environment
-----------
    HF_TOKEN   Hugging Face access token — required, the default dataset is
               the private full mirror (see iwac_utils.DATASET_ID).
"""
from __future__ import annotations

import argparse
import logging
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

from iwac_utils import (
    add_standard_args,
    build_entity_index,
    clean_str,
    create_metadata_block,
    extract_year,
    load_dataset_safe,
    parse_pipe_separated,
    parse_standard_args,
    resolve_linked_pairs,
    save_json,
)

logger = logging.getLogger(__name__)


def build_personnes_lookup(repo_id: str) -> Tuple[Dict[str, Any], Dict[int, Any]]:
    """Personnes as ``(name key -> entity, o:id -> entity)`` lookups."""
    df = load_dataset_safe("index", repo_id=repo_id,
                           columns=["Type", "o:id", "Titre", "Titre alternatif"])
    if df is None or df.empty:
        raise RuntimeError("Could not load the index subset")
    # The shared join, persons only: the same keys every other block
    # matches a name on.
    entities, by_id, _ = build_entity_index(df, types=["Personnes"])
    logger.info("Personnes lookup: %d normalized names, %d records", len(entities), len(by_id))
    return entities, by_id


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[2])
    parser.add_argument("--output", default="asset/data/press-bylines.json",
                        help="Output path (default: asset/data/press-bylines.json)")
    parser.add_argument("--top-n", type=int, default=25,
                        help="Bylines in the ranked list (default: 25)")
    parser.add_argument("--prolific-min", type=int, default=10,
                        help="Article threshold for the 'prolific' summary count (default: 10)")
    add_standard_args(parser)
    args = parse_standard_args(parser)

    logger.info("Loading articles subset...")
    df = load_dataset_safe("articles", repo_id=args.repo,
                           columns=["pub_date", "author", "author_ids", "newspaper", "subject"])
    if df is None or df.empty:
        raise RuntimeError("Could not load the articles subset")
    logger.info("  %d rows", len(df))

    lookup, by_id = build_personnes_lookup(args.repo)

    # A byline key is (name, o_id-or-None): the authority's title and id
    # where ``author_ids`` links a Personnes record, the signed name
    # otherwise.
    Key = Tuple[str, Optional[int]]
    counts: Counter = Counter()
    years_by_name: Dict[Key, Set[int]] = defaultdict(set)
    newspapers_by_name: Dict[Key, Counter] = defaultdict(Counter)
    subjects_by_name: Dict[Key, Counter] = defaultdict(Counter)
    year_total: Counter = Counter()
    year_signed: Counter = Counter()
    signed_rows = 0

    def col(name):
        return df[name] if name in df.columns else [None] * len(df)

    for pub_date, author, author_ids, newspaper_raw, subject in zip(
            col("pub_date"), col("author"), col("author_ids"), col("newspaper"),
            col("subject")):
        year = extract_year(pub_date)
        if year:
            year_total[year] += 1

        names: List[Key] = []
        for label, info in resolve_linked_pairs(author, author_ids, lookup, by_id):
            key: Key = (
                (info["title"], info["o_id"]) if info is not None
                else (" ".join(label.split()), None)
            )
            if key[0] and key not in names:
                names.append(key)
        if not names:
            continue
        signed_rows += 1
        if year:
            year_signed[year] += 1

        newspaper = clean_str(newspaper_raw)
        subjects = parse_pipe_separated(subject)
        for name in names:
            counts[name] += 1
            if year:
                years_by_name[name].add(year)
            if newspaper:
                newspapers_by_name[name][newspaper] += 1
            for s in subjects:
                subjects_by_name[name][s] += 1

    top = []
    matched = 0
    # Ties broken by name (then id) so regenerated output stays order-stable.
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0][0], kv[0][1] or 0))
    for name, count in ranked[:args.top_n]:
        years = years_by_name.get(name) or set()
        o_id = name[1]
        if o_id is not None:
            matched += 1
        top.append({
            "name": name[0],
            "count": count,
            "first": min(years) if years else None,
            "last": max(years) if years else None,
            "o_id": o_id,
            # Name tiebreaks so regenerated output stays order-stable.
            "newspapers": [n for n, _ in sorted(newspapers_by_name[name].items(),
                                                key=lambda kv: (-kv[1], kv[0]))[:3]],
            "subjects": [s for s, _ in sorted(subjects_by_name[name].items(),
                                              key=lambda kv: (-kv[1], kv[0]))[:5]],
        })

    years_axis = sorted(year_total)
    prolific = sum(1 for c in counts.values() if c >= args.prolific_min)
    payload: Dict[str, Any] = {
        "metadata": create_metadata_block(
            total_records=len(df),
            signed_articles=signed_rows,
            unique_bylines=len(counts),
            top_n=args.top_n,
            top_matched_to_personnes=matched,
            prolific_min=args.prolific_min,
        ),
        "summary": {
            "articles": len(df),
            "signed": signed_rows,
            "pct_signed": round(100 * signed_rows / len(df), 1),
            "unique": len(counts),
            "prolific": prolific,
        },
        "by_year": {
            "years": years_axis,
            "total": [year_total[y] for y in years_axis],
            "signed": [year_signed.get(y, 0) for y in years_axis],
        },
        "top": top,
    }
    save_json(payload, Path(args.output), minify=args.minify)
    logger.info("Top %d bylines: %d matched to Personnes authorities",
                len(top), matched)


if __name__ == "__main__":
    main()
