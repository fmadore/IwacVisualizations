#!/usr/bin/env python3
"""Check that a generated `asset/data/` tree matches what the front end reads.

**Why this exists (Tier 8 / P10).** The output contract was convention, not
contract. Four metadata idioms coexisted, ``script_version`` was
hand-maintained in seven files and read by nothing, and the only thing
standing between a generator quietly changing a payload's shape and a blank
panel on the live site was the "Package archive" step's ``test -s`` — which
proves a file is non-empty and nothing else. A bundle can be 400 KB of valid
JSON with the one key its panel reads renamed.

**What it checks.** A floor, not a schema:

1. every expected file exists, parses, and is not an empty container;
2. every payload carries a metadata block — ``metadata`` or ``_meta`` — with a
   ``generatedAt``/``generated_at`` timestamp in the ``…Z`` form
   :func:`iwac_utils.generate_timestamp` produces (three fan-outs emitted
   ``+00:00`` until this tier);
3. the top-level keys the JavaScript actually reads are present, per bundle,
   and not empty;
4. each per-item fan-out holds about as many files as the collection has
   items, with each section filled in a floor share of them.

The table below is mirrored BY HAND from the consuming JS, which is the honest
description of it: it is a regression net for the shapes that exist today, not
a generated schema. A missing entry means a bundle is unchecked beyond (1) and
(2); a wrong entry fails CI loudly, which is the failure mode to prefer.

Usage::

    python scripts/validate_data.py                  # check asset/data
    python scripts/validate_data.py --dir some/dir
    python scripts/validate_data.py --self-test      # prove it can fail
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

#: bundle path (relative to the data dir) → top-level keys its panel reads.
#:
#: Read off the orchestrators in `asset/js/charts/`. Where a panel tolerates a
#: missing key (an optional sidecar, a section added after a bundle shipped),
#: the key is NOT listed — this is what must be there for the block to render
#: at all.
#: WRITTEN BY HAND, AND CORRECTED BY ITS FIRST REAL RUN. Three of the 55
#: keys below were wrong on contact with actual output - `index-overview`
#: wanted `stats`/`entities` where the generator emits `summary`/
#: `top_entities`, and `spatial-exploration` wanted `places` where it emits
#: `locations`. The other 52 were right, and the run proved it: this
#: validator reports EVERY problem rather than stopping at the first, so one
#: red run is a complete audit of the table.
#:
#: That is the reason it reports everything, and the reason a new row here
#: is not trustworthy until a regeneration has run against it. A wrong row
#: fails safe - the archive is not published and the previous one stands -
#: but it fails the whole build, so add rows from the generator's payload
#: dict rather than from what the front end looks like it reads.
REQUIRED_KEYS: Dict[str, Tuple[str, ...]] = {
    "collection-overview.json":       ("summary", "timeline", "countries", "treemap"),
    "collection-wordcloud.json":      ("global",),
    "collection-map.json":            ("locations", "country_counts"),
    "index-overview.json":            ("summary", "top_entities"),
    "keyword-explorer-metadata.json": ("countries", "newspapers", "year_range"),
    "references-overview.json":       ("summary",),
    "scary-terms-metadata.json":      ("term_families", "countries", "year_range"),
    "scary-terms-temporal.json":      (),          # a bare year -> counts map
    "topic-explorer.json":            ("topics", "metadata"),
    "spatial-exploration.json":       ("locations", "focus_countries"),
    "entity-networks-global.json":    ("nodes", "edges"),
    "entity-networks-spatial.json":   ("nodes", "edges"),
    "periodicals-overview.json":      ("summary", "runs", "holdings"),
    "audiovisual-overview.json":      ("summary", "channels", "timeline"),
    "laicite-metadata.json":          ("subsets", "frames", "frame_order", "totals"),
    "laicite-trends.json":            ("research",),
    "laicite-seasonality.json":       ("by_subset", "minimum_cell"),
    "sentiment-atlas.json":           ("models", "years", "summary"),
    "sentiment-atlas-places.json":    ("places", "models"),
    "semantic-landscape.json":        ("points", "topics"),
    "periodicals-landscape.json":     ("points",),
    "lexical-metrics.json":           (),
    "corpus-health.json":             ("subsets",),
    "press-bylines.json":             ("summary", "by_year", "top"),
    "press-reprints.json":            ("stats", "newspapers", "pairs"),
    "org-cooccurrence.json":          ("orgs", "matrices"),
    "keyness.json":                   (),
    # It had no row, so a run where one subset failed to load — and the
    # generator skipped it — published a summary the minimal-item dashboards
    # read as "no such subset" (V-05). NESTED_KEYS names the three subsets.
    "template-summary.json":          ("subsets",),
    "term-trends-index.json":         ("years", "terms", "totals"),
    "timelines/index.json":          ("timelines",),
    # The Laïcité views, 2026-10 (V-16): the payload's main array or object,
    # read off scripts/laicite/<view>.py and the last full build's output.
    # Each carries `generated_at`. Rows added without a regeneration to prove
    # them, so a wrong one fails the next data build loudly — the safe way.
    "laicite-actors.json":            ("actors",),
    "laicite-arenas.json":            ("global", "frames", "minimum_cell"),
    "laicite-bylines.json":           ("by_decade", "top"),
    "laicite-circulation.json":       ("pairs", "newspapers"),
    "laicite-collocates.json":        ("global",),
    "laicite-concordance.json":       ("by_subset", "totals"),
    "laicite-corpora.json":           ("by_subset", "newspapers"),
    "laicite-documents.json":         ("documents",),
    "laicite-implicit.json":          ("terms",),
    "laicite-places.json":            ("places",),
    "laicite-references.json":        ("items",),
    "laicite-semantic.json":          ("points",),
    "laicite-sentiment.json":         ("by_model", "models"),
    # Albani Zaria sermons (issue #31), read off scripts/albani/generator.py.
    # Added with the generator, before a CI regeneration proved them — a wrong
    # row fails the next data build loudly, which is the safe way.
    "albani-sermons/metadata.json":   ("totals", "recordings", "params"),
    "albani-sermons/vocabulary.json": ("scopes",),
    "albani-sermons/lexicon.json":    ("themes", "entries", "by_recording"),
    "albani-sermons/collocates.json": ("scopes",),
    "albani-sermons/network.json":    ("scopes",),
    "albani-sermons/overlap.json":    ("scopes",),
    "albani-sermons/keyness.json":    ("by_recording", "period", "by_mode"),
    "albani-sermons/entities.json":   ("entities",),
    "albani-sermons/rhetoric.json":   ("devices", "scopes", "passages"),
    "albani-sermons/concordance-youth.json":    ("items", "rows", "counts"),
    "albani-sermons/concordance-politics.json": ("items", "rows", "counts"),
    # Presence-only until issue #60: in REQUIRED_FILES but never opened, so
    # a generator that wrote one without its data still published. Read off
    # each generator's payload dict and its golden output (tests/golden/).
    "compare-newspapers/index.json":  ("subsets",),
    "keyword-explorer-spatial.json":  ("years", "top_keywords", "global_series", "by_country"),
    "keyword-explorer-subjects.json": ("years", "top_keywords", "global_series", "by_country"),
    "index-overview-table.json":      ("index_table",),
    "on-this-day/metadata.json":      ("rich",),
    "scary-terms-countries.json":     (),          # a bare country -> slice map
    "scary-terms-global.json":        ("data",),
    "scary-terms-cooccurrence.json":  ("terms", "global", "countries"),
    "scary-terms-trends.json":        ("years", "families", "global", "by_country"),
    "scary-terms-places.json":        ("families", "places"),
    "scary-terms-wordcloud.json":     ("global", "by_family", "by_country", "by_year_bucket"),
    # The two hand-curated sidecars (COMMITTED): the trends charts read both
    # lists, and a hand edit that dropped one would leave the overlay blank.
    "scary-terms-events.json":        ("point_events", "period_events"),
    "laicite-events.json":            ("point_events", "period_events"),
}

#: Nested figures a consumer OUTSIDE this module reads, keyed by
#: (bundle, parent key) → (required keys, optional keys).
#:
#: IWAC-theme's helper/BannerStats.php reads these from collection-overview's
#: `summary` for the homepage banner (its SUMMARY_KEYS). It is a
#: cross-repository contract nothing asserted: a renamed key would silently
#: drop a figure from the banner, with every check in both repositories green.
#: `total_pages` is optional because the generator emits it only when the
#: dataset carries a pages column — and the banner already tolerates that —
#: but when it IS present it must be a number, like the rest.
NESTED_FIGURES: Dict[Tuple[str, str], Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    ("collection-overview.json", "summary"): (
        ("newspapers", "references_count", "total_words", "unique_sources",
         "document_types", "audiovisual_minutes", "languages"),
        ("total_pages",),
    ),
}

#: Keys one level down: bundle → {top-level key: keys that object must
#: carry}. The top-level key is also listed in REQUIRED_KEYS; this says what
#: the panel reads inside it. The laicite research cells moved INTO
#: laicite-trends.json (the separate laicite-research.json is no longer
#: written) and are now that bundle's only content: the timeline draws
#: nothing without them, and suppresses a cell below ``minimum_cell``.
NESTED_KEYS: Dict[str, Dict[str, Tuple[str, ...]]] = {
    "laicite-trends.json": {"research": ("cells", "minimum_cell")},
    # generate_template_summary.SUBSETS, each of which the resource-page
    # dashboards read for their context panels.
    "template-summary.json": {"subsets": ("audiovisual", "documents", "images")},
}

#: Keys whose value is a NUMBER, not a container — the small-cell
#: suppression threshold the laicite panels print beside a rate. Every other
#: required key must be an object or an array.
SCALAR_KEYS = ("minimum_cell",)


def _shape_problem(where: str, key: str, value: Any) -> Optional[str]:
    """Why ``value`` is the wrong shape for ``key``, or None."""
    if key in SCALAR_KEYS:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return f"{where} must be a number"
        return None
    if not isinstance(value, (dict, list)):
        return f"{where} must be an object or array"
    return None

#: Bundles whose metadata is INLINE at the top level — `generated_at` beside
#: the data rather than inside a `metadata` block. Four idioms coexist (P10);
#: this validator accepts all of them rather than forcing a payload change
#: that every consuming panel would have to be re-read for. What it will not
#: accept is a bundle with no timestamp at all, or one in the `+00:00` form
#: three fan-outs emitted until this tier.

#: Bundles that are a bare map — `{"1961": {...}, "1962": {...}}` — and so
#: have nowhere to put a timestamp that would not read as another entry.
#: Their provenance lives in the sibling metadata bundle the same block
#: fetches; the exemption is named rather than inferred, so a bundle that
#: grows an envelope loses the exemption by being deleted from this list.
NO_ENVELOPE = (
    "scary-terms-temporal.json",
    "scary-terms-countries.json",
    # Written without one by their generators; the block reads provenance
    # from the metadata bundle it fetches beside them
    # (keyword-explorer-metadata.json, scary-terms-metadata.json).
    "keyword-explorer-spatial.json",
    "keyword-explorer-subjects.json",
    "scary-terms-global.json",
    "scary-terms-cooccurrence.json",
    "scary-terms-trends.json",
    # Hand-curated, committed: their provenance is the git history.
    "scary-terms-events.json",
    "laicite-events.json",
)

#: The per-item fan-outs: directory → the fewest JSON files it may hold.
#: About 85% of the 2026-12 build (16,715 / 3,695 / 3,191 / 1,501 / 1,241 /
#: 727 / 25 / 70), so ordinary growth or a cleanup of the catalogue passes and
#: a run over half a subset does not. "Any file at all" accepted one.
REQUIRED_FANOUT: Dict[str, int] = {
    "article-dashboards": 14000, "person-dashboards": 3000, "entity-dashboards": 2600,
    "publication-dashboards": 1250, "reference-dashboards": 1000, "on-this-day": 600,
    "term-trends": 20, "compare-newspapers": 55,
}

#: The share of a fan-out's files in which a section must hold data.
#:
#: A column renamed or cleared upstream empties one panel on every page while
#: each file stays valid: stripping ``related_scholarship`` and
#: ``semantic_neighbors`` from all 16,715 article dashboards passed every
#: check here. The floors sit well under the live share (in the comments), as
#: a missing embedding is ordinary and only a collapse is a fault. ``by_role``
#: sections are read at ``all``; a dotted key goes one level down.
COVERAGE: Dict[str, Dict[str, float]] = {
    "article-dashboards": {
        "entities": 0.9, "related_by_entities": 0.9,             # 0.997
        "semantic_neighbors": 0.9, "related_scholarship": 0.9,   # 0.997
        "article.lda_label": 0.85,                               # 0.993
        "spatial": 0.8,                                          # 0.959
    },
    "person-dashboards": {
        "summary": 0.9, "timeline": 0.85, "newspapers": 0.85,    # 0.98 and up
        "cooccurrence": 0.8, "locations": 0.8, "topics": 0.6,    # 0.96, 0.97, 0.79
    },
    "entity-dashboards": {
        "summary": 0.8, "timeline": 0.8, "newspapers": 0.8,      # 0.91
        "cooccurrence": 0.8, "locations": 0.75, "topics": 0.65,  # 0.92, 0.91, 0.85
    },
    "publication-dashboards": {
        "wordcloud": 0.8, "run": 0.9, "semantic_neighbors": 0.6,  # 0.97, 1.0, 0.79
    },
    "reference-dashboards": {
        "semantic_neighbors": 0.45, "press_neighbors": 0.45,      # 0.59: those with an abstract
    },
}

#: The two hand-curated sidecars ride in from the checkout, not a generator.
COMMITTED = ("scary-terms-events.json", "laicite-events.json")

#: The shape of the data the shipped JavaScript reads, written into
#: manifest.json as ``dataContract``. The module declares the contract it
#: reads (``Data\Manifest::DATA_CONTRACT``) and its sync refuses an archive of
#: another, leaving the active data live; tests/php/run.php fails when the two
#: numbers disagree. Bump both in one commit when a generator changes a JSON
#: shape in a way the previous module release cannot read (a key renamed,
#: retyped or newly required, a different id scheme). An optional key the old
#: JavaScript ignores is not a contract change.
DATA_CONTRACT = 1

# Every aggregate and index required for publication; formerly duplicated in CI shell.
REQUIRED_FILES = (
    "albani-sermons/collocates.json",
    "albani-sermons/concordance-politics.json",
    "albani-sermons/concordance-youth.json",
    "albani-sermons/entities.json",
    "albani-sermons/keyness.json",
    "albani-sermons/lexicon.json",
    "albani-sermons/metadata.json",
    "albani-sermons/network.json",
    "albani-sermons/overlap.json",
    "albani-sermons/vocabulary.json",
    "audiovisual-overview.json",
    "collection-map.json",
    "collection-overview.json",
    "collection-wordcloud.json",
    "compare-newspapers/index.json",
    "corpus-health.json",
    "entity-networks-global.json",
    "entity-networks-spatial.json",
    "index-overview-table.json",
    "index-overview.json",
    "keyness.json",
    "keyword-explorer-metadata.json",
    "keyword-explorer-spatial.json",
    "keyword-explorer-subjects.json",
    "laicite-actors.json",
    "laicite-arenas.json",
    "laicite-bylines.json",
    "laicite-circulation.json",
    "laicite-collocates.json",
    "laicite-concordance.json",
    "laicite-corpora.json",
    "laicite-documents.json",
    "laicite-events.json",
    "laicite-implicit.json",
    "laicite-metadata.json",
    "laicite-places.json",
    "laicite-references.json",
    "laicite-seasonality.json",
    "laicite-semantic.json",
    "laicite-sentiment.json",
    "laicite-trends.json",
    "lexical-metrics.json",
    "on-this-day/metadata.json",
    "org-cooccurrence.json",
    "periodicals-landscape.json",
    "periodicals-overview.json",
    "press-bylines.json",
    "press-reprints.json",
    "references-overview.json",
    "scary-terms-cooccurrence.json",
    "scary-terms-countries.json",
    "scary-terms-events.json",
    "scary-terms-global.json",
    "scary-terms-metadata.json",
    "scary-terms-places.json",
    "scary-terms-temporal.json",
    "scary-terms-trends.json",
    "scary-terms-wordcloud.json",
    "semantic-landscape.json",
    "sentiment-atlas.json",
    "spatial-exploration.json",
    "template-summary.json",
    "term-trends-index.json",
    "topic-explorer.json",
)

TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T[\d:.]+Z$")


def metadata_of(payload: Any) -> Optional[dict]:
    """The payload's metadata block under either of the two names it uses."""
    if not isinstance(payload, dict):
        return None
    for key in ("metadata", "_meta"):
        block = payload.get(key)
        if isinstance(block, dict):
            return block
    return None


def timestamp_of(payload: Any) -> Optional[str]:
    """The payload's generation timestamp, under any of the four idioms.

    `create_metadata_block` writes `metadata.generatedAt`; the entity
    networks, on-this-day and spatial bundles use `_meta`; thirteen
    generators write `generated_at` inline at the top level. All three are
    accepted — forcing one shape would mean re-reading every consuming panel
    — but a bundle with no timestamp at all is not.
    """
    if not isinstance(payload, dict):
        return None
    block = metadata_of(payload)
    if block:
        stamp = block.get("generatedAt") or block.get("generated_at")
        if stamp:
            return str(stamp)
    stamp = payload.get("generatedAt") or payload.get("generated_at")
    return str(stamp) if stamp else None


def check_payload(name: str, payload: Any) -> List[str]:
    """Problems with one parsed bundle. Empty list means it passes."""
    problems: List[str] = []

    if payload is None or payload == {} or payload == []:
        problems.append(f"{name}: parsed as an empty payload")
        return problems

    stamp = timestamp_of(payload)
    if stamp is None and name not in NO_ENVELOPE:
        problems.append(f"{name}: no generation timestamp anywhere in the payload")
    elif stamp is not None:
        if not TIMESTAMP.match(str(stamp)):
            problems.append(
                f"{name}: generatedAt {stamp!r} is not the Z form "
                "iwac_utils.generate_timestamp() produces"
            )

    for key in REQUIRED_KEYS.get(name, ()):
        if not isinstance(payload, dict) or key not in payload:
            problems.append(f"{name}: missing top-level {key!r}, which the block reads")
        else:
            wrong = _shape_problem(f"{name}: {key!r}", key, payload[key])
            if wrong:
                problems.append(wrong)
    for parent, keys in NESTED_KEYS.get(name, {}).items():
        block = payload.get(parent) if isinstance(payload, dict) else None
        if not isinstance(block, dict):
            continue  # already reported above as a missing / wrong top-level key
        for key in keys:
            if key not in block:
                problems.append(f"{name}: missing {parent}.{key!r}, which the block reads")
            else:
                wrong = _shape_problem(f"{name}: {parent}.{key!r}", key, block[key])
                if wrong:
                    problems.append(wrong)

    for (bundle, parent), (required, optional) in NESTED_FIGURES.items():
        # A missing or malformed parent is already reported above.
        if bundle != name or not isinstance(payload, dict) or not isinstance(payload.get(parent), dict):
            continue
        figures = payload[parent]
        for key in required + optional:
            if key not in figures:
                if key in required:
                    problems.append(f"{name}: {parent}.{key} is missing - IWAC-theme's BannerStats reads it")
                continue
            value = figures[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                problems.append(f"{name}: {parent}.{key} must be a number - IWAC-theme's BannerStats reads it")
            elif key in required and not value > 0:
                # Zero is "a number", and it is what a figure reads when its
                # subset failed to load: an audiovisual total of 0.0 passed
                # this check and would have printed "0 minutes" on the
                # homepage banner (V-05). Every banner figure is a count of
                # something the collection has.
                problems.append(f"{name}: {parent}.{key} is {value!r} - a banner figure must be positive")
    return problems


def hollow(value: Any) -> bool:
    """Whether a value carries nothing: null, zero, blank, or a container of
    such values (``{"years": [], "series": {}}`` parses and draws nothing)."""
    if isinstance(value, dict):
        return all(hollow(v) for v in value.values())
    if isinstance(value, list):
        return all(hollow(v) for v in value)
    return not value


def check_content(name: str, payload: Any) -> List[str]:
    """Required containers that are present and empty.

    Separate from :func:`check_payload`, which is about shape: every bundle in
    ``REQUIRED_KEYS`` is an aggregate over the whole collection, so none of
    its required keys is legitimately empty in a build.
    """
    if not isinstance(payload, dict):
        return []
    problems = [
        f"{name}: {key!r} is empty"
        for key in REQUIRED_KEYS.get(name, ())
        if key in payload and key not in SCALAR_KEYS and hollow(payload[key])
    ]
    for parent, keys in NESTED_KEYS.get(name, {}).items():
        block = payload.get(parent)
        problems += [
            f"{name}: {parent}.{key!r} is empty"
            for key in keys
            if isinstance(block, dict) and key in block
            and key not in SCALAR_KEYS and hollow(block[key])
        ]
    return problems


def filled_sections(fanout: str, payload: Any) -> List[str]:
    """The ``COVERAGE`` keys of one fan-out that hold data in this file."""
    out = []
    for key in COVERAGE.get(fanout, ()):
        value = payload
        for part in key.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        if isinstance(value, dict) and "by_role" in value:
            value = value["by_role"].get("all")
        if not hollow(value):
            out.append(key)
    return out


def check_coverage(files: Dict[str, int], filled: Dict[str, Counter]) -> List[str]:
    """Fan-outs with too few files, or a section empty in too many of them."""
    problems = []
    for fanout, floor in REQUIRED_FANOUT.items():
        n = files.get(fanout, 0)
        if n < floor:
            problems.append(f"{fanout}/: {n} JSON files, expected at least {floor}")
        for key, share in COVERAGE.get(fanout, {}).items():
            got = filled.get(fanout, Counter())[key]
            if n and got < share * n:
                problems.append(
                    f"{fanout}/: {key} holds data in {got} of {n} files "
                    f"({got / n:.0%}), expected at least {share:.0%}")
    return problems


def read_json(path: Path) -> Any:
    def invalid(value):
        raise ValueError(f"Non-finite JSON number: {value}")
    return json.loads(path.read_text(encoding="utf-8"), parse_constant=invalid)


def reference_population(sources: dict) -> tuple:
    by_subset = {name: {str(i) for i in subset["ids"]} for name, subset in sources.items()}
    return (set().union(*by_subset.values()),
            {str(i) for subset in sources.values() for i in subset["publicOcrIds"]}, by_subset)


# On This Day row type flag -> source subset (generate_on_this_day.SOURCES).
ON_THIS_DAY_TYPES = {"a": "articles", "p": "publications", "v": "audiovisual",
                     "d": "documents", "i": "images"}


def check_references(name: str, payload: Any, sources: dict, population=None) -> List[str]:
    """Validate public-text gates and links against the pinned source population."""
    errors = []
    all_ids, public_ids, by_subset = population if population is not None else reference_population(sources)

    # Item identity is a contract too: a valid JSON for the wrong item is still wrong.
    match = re.fullmatch(r"(article|person|entity|publication|reference)-dashboards/([0-9]+)\.json", name)
    if match:
        kind, item_id = match.groups()
        header = payload.get(kind, {}) if kind in ("article", "person", "entity") and isinstance(payload, dict) else payload
        if not isinstance(header, dict) or str(header.get("o_id")) != item_id:
            errors.append(f"{name}: item header does not match filename")
        subset = {"person": "index", "entity": "index"}.get(kind, kind + "s")
        if item_id not in by_subset.get(subset, set()):
            errors.append(f"{name}: item is not in the {subset} source population")

    def walk(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key in ("o_id", "o:id"):
                    # Semantic landscapes use columnar arrays; dashboards use scalars.
                    for item_id in child if isinstance(child, list) else [child]:
                        if item_id is not None and str(item_id) not in all_ids:
                            errors.append(f"{name}: unknown item {item_id}")
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)
    walk(payload)
    if re.fullmatch(r"on-this-day/(?:h/)?[0-9]{2}-[0-9]{2}\.json", name):
        if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
            return errors + [f"{name}: missing calendar items array"]
        for row in payload["items"]:
            if not isinstance(row, list) or len(row) < 7:
                errors.append(f"{name}: invalid day row")
            else:
                subset = ON_THIS_DAY_TYPES.get(row[4]) if isinstance(row[4], str) else None
                if subset is None or str(row[1]) not in by_subset.get(subset, set()):
                    errors.append(f"{name}: unknown calendar item {row[1]}")
                # Articles and documents cut their excerpt from OCR.
                if row[4] in ("a", "d") and row[6] and str(row[1]) not in public_ids:
                    errors.append(f"{name}: non-public OCR excerpt for {row[1]}")
    if name.startswith("laicite-concordance-") and isinstance(payload, dict):
        items, rows = payload.get("items"), payload.get("rows")
        if not isinstance(items, list) or not isinstance(rows, list):
            return errors + [f"{name}: missing concordance items or rows array"]
        for item in items:
            if not isinstance(item, dict) or str(item.get("o")) not in all_ids:
                errors.append(f"{name}: unknown concordance item")
        for row in rows:
            index = row.get("i") if isinstance(row, dict) else None
            if type(index) is not int or not 0 <= index < len(items) or not isinstance(items[index], dict):
                errors.append(f"{name}: invalid concordance item index")
            elif row.get("d") == "OCR" and str(items[index].get("o")) not in public_ids:
                errors.append(f"{name}: non-public OCR concordance")
    if name == "laicite-circulation.json" and isinstance(payload, dict):
        # Verbatim OCR: each listed pair's text_check may carry a 700-char
        # excerpt of either side, which only a public text may supply.
        for pair in payload.get("pairs") or []:
            check = pair.get("text_check") if isinstance(pair, dict) else None
            if not isinstance(check, dict):
                continue
            for side in ("a", "b"):
                item = pair.get(side) if isinstance(pair.get(side), dict) else {}
                if check.get(f"excerpt_{side}") and str(item.get("o_id")) not in public_ids:
                    errors.append(f"{name}: non-public OCR excerpt for {item.get('o_id')}")
    return errors


# ---------------------------------------------------------------------------
# The public projection, checked on the output (issue #55)
# ---------------------------------------------------------------------------
#
# The loader drops non-public rows and blanks private cells
# (iwac_utils.apply_public_projection). This pass checks the result rather
# than trusting it: run_all builds the index below from a RAW load, and the
# manifest step refuses a published item id of a non-public row, or a
# published string equal to a private cell. Private values travel as
# digests, never as text, so .iwac-build/provenance.json holds none.

#: Content columns: aggregate use of private text is accepted, and every
#: verbatim use has its own OCR_is_public check above.
PRIVACY_EXEMPT_COLUMNS = frozenset({"OCR", "lemma_text", "lemma_nostop",
                                    "item_is_public", "private_fields"})
#: Shorter strings collide with ordinary values (a year, a code).
PRIVATE_MIN_LENGTH = 4
#: Keys that carry an item id in the bundles (``o`` in the concordances).
ID_KEYS = ("o_id", "o:id", "o", "id", "item_id")


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def _private_cells(value: Any) -> set:
    """A ``private_fields`` cell (array, list, pipe string, empty) as a set."""
    if value is None or isinstance(value, float):
        return set()
    if isinstance(value, str):
        return {v.strip() for v in value.split("|") if v.strip()}
    try:
        return {str(v).strip() for v in value if str(v).strip()}
    except TypeError:
        return set()


def _cell_values(value: Any) -> set:
    """A cell and, for a pipe list, each part: the forms a generator publishes."""
    if value is None or (isinstance(value, float) and value != value):
        return set()
    text = str(value).strip()
    if not text:
        return set()
    return {text} | {p.strip() for p in text.split("|") if p.strip()}


def build_privacy_index(frames: Dict[str, Any]) -> Dict[str, Any]:
    """Non-public ids and private strings, from RAW subset frames.

    A private value the same column also holds publicly on another row is no
    secret, so it is left out: the string check fires only on values the
    public projection really withholds. Linked columns (``spatial`` /
    ``spatial_ids`` and the like) are left out entirely: their values are
    authority labels and ids that the ``index`` subset publishes anyway, so
    what is private is the link on that row, which the loader blanks and no
    string comparison can see.
    """
    hidden: set = set()
    private: set = set()
    for frame in frames.values():
        if frame is None or "o:id" not in frame:
            continue
        ids = [str(v) for v in frame["o:id"]]
        if "item_is_public" in frame:
            # The loader's rule: only a real boolean True is public.
            hidden.update(i for i, flag in zip(ids, frame["item_is_public"])
                          if type(flag).__name__ not in ("bool", "bool_")
                          or not flag)
        if "private_fields" not in frame:
            continue
        named = [_private_cells(c) for c in frame["private_fields"]]
        columns = set().union(*named) - PRIVACY_EXEMPT_COLUMNS if named else set()
        for column in sorted(columns):
            linked = column.endswith("_ids") or f"{column}_ids" in columns
            if column not in frame or linked:
                continue
            secret: set = set()
            public: set = set()
            for names, cell in zip(named, frame[column]):
                (secret if column in names else public).update(_cell_values(cell))
            private.update(v for v in secret - public if len(v) >= PRIVATE_MIN_LENGTH)
    return {"hidden_ids": hidden, "private_strings": private,
            "digests": {_digest(v) for v in private},
            "lengths": {len(v) for v in private}}


def privacy_to_json(index: Dict[str, Any]) -> Dict[str, Any]:
    """The provenance form: ids and digests, never the private text."""
    return {"hiddenIds": sorted(index["hidden_ids"]),
            "privateDigests": sorted(index["digests"]),
            "privateLengths": sorted(index["lengths"])}


def privacy_from_json(data: Optional[dict]) -> Dict[str, Any]:
    data = data or {}
    return {"hidden_ids": set(data.get("hiddenIds", [])),
            "digests": set(data.get("privateDigests", [])),
            "lengths": set(data.get("privateLengths", []))}


def scan_privacy(name: str, payload: Any, privacy: Dict[str, Any]) -> List[str]:
    """No item id of a non-public row, no string equal to a private cell.

    Cheap by construction: a string is hashed only when some private value
    has its length, and the id test is a set lookup on the id-carrying keys
    (plus the fan-out filename and On This Day's row id).
    """
    hidden, digests, lengths = privacy["hidden_ids"], privacy["digests"], privacy["lengths"]
    if not hidden and not digests:
        return []
    errors: List[str] = []
    leaked: List[str] = []
    match = re.search(r"/([0-9]+)\.json$", name)
    if match and match.group(1) in hidden:
        errors.append(f"{name}: a fan-out file for non-public item {match.group(1)}")

    # Iterative and path-free: this runs over every published file.
    stack = [payload]
    while stack:
        value = stack.pop()
        if isinstance(value, dict):
            for key, child in value.items():
                if hidden and key in ID_KEYS:
                    for item_id in child if isinstance(child, list) else [child]:
                        if item_id is not None and str(item_id) in hidden:
                            errors.append(f"{name}: non-public item {item_id}")
                if len(key) in lengths and _digest(key.strip()) in digests:
                    leaked.append(key.strip())
                stack.append(child)
        elif isinstance(value, list):
            stack.extend(value)
        elif isinstance(value, str):
            text = value.strip()
            if len(text) in lengths and _digest(text) in digests:
                leaked.append(text)

    if re.fullmatch(r"on-this-day/(?:h/)?[0-9]{2}-[0-9]{2}\.json", name) and isinstance(payload, dict):
        for row in payload.get("items") or []:
            if isinstance(row, list) and len(row) > 1 and str(row[1]) in hidden:
                errors.append(f"{name}: non-public calendar item {row[1]}")
    if leaked:
        # Name the value only where the caller holds it in clear (tests);
        # the manifest step has digests and reports a count.
        shown = f": {leaked[0][:60]!r}" if leaked[0] in privacy.get("private_strings", ()) else ""
        errors.append(f"{name}: {len(leaked)} string(s) equal to a private cell{shown}")
    return errors


# ---------------------------------------------------------------------------
# A null rendered as text (issue #53)
# ---------------------------------------------------------------------------
#
# ``str(NaN)`` is "nan" and ``str(pd.NA)`` "<NA>": a generator that casts a
# null cell with str() publishes it as a word. read_json already refuses a
# bare NaN/Infinity number. Albani's Hausa transcripts are exempt: "nan"
# ("here") is an ordinary Hausa word there.
NULL_TEXT = frozenset({"nan", "<na>", "nat"})
NULL_TEXT_EXEMPT = ("albani-sermons/",)


def null_text_problems(name: str, payload: Any) -> List[str]:
    if name.startswith(NULL_TEXT_EXEMPT):
        return []
    hits: List[str] = []
    stack = [payload]
    while stack:                       # iterative and path-free, as above
        value = stack.pop()
        if isinstance(value, dict):
            for key, child in value.items():
                if len(key) <= 5 and key.strip().lower() in NULL_TEXT:
                    hits.append(f"key {key!r}")
                if isinstance(child, str):
                    if len(child) <= 5 and child.strip().lower() in NULL_TEXT:
                        hits.append(f"key {key!r}")
                else:
                    stack.append(child)
        elif isinstance(value, list):
            for child in value:
                if isinstance(child, str):
                    if len(child) <= 5 and child.strip().lower() in NULL_TEXT:
                        hits.append("a list item")
                else:
                    stack.append(child)
    if not hits:
        return []
    return [f"{name}: {len(hits)} null cell(s) published as text, e.g. at {hits[0]}"]


def write_manifest(data_dir: Path, provenance: Path) -> None:
    proof = read_json(provenance)
    from run_all import GENERATORS
    if set(proof["outputs"]) != set(GENERATORS):
        raise ValueError("Publication requires a complete generator run")
    expected = {name for names in proof["outputs"].values() for name in names} | set(COMMITTED)
    actual = {p.relative_to(data_dir).as_posix() for p in data_dir.rglob("*.json")
              if p.name != "manifest.json"}
    if expected != actual:
        raise ValueError(f"Output receipts differ: missing={sorted(expected - actual)}, unexpected={sorted(actual - expected)}")
    files = {}
    population = reference_population(proof["sources"])
    # Absent from a provenance written before issue #55: nothing to compare.
    privacy = privacy_from_json(proof.get("privacy"))
    for name in sorted(expected):
        path = data_dir / name
        payload = read_json(path)
        errors = check_references(name, payload, proof["sources"], population)
        errors += scan_privacy(name, payload, privacy)
        if errors:
            raise ValueError("\n".join(errors))
        files[name] = {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                       "bytes": path.stat().st_size, "schema": name.split("/")[0],
                       "records": len(payload) if isinstance(payload, list) else None}
    manifest = {"schemaVersion": 1, "dataContract": DATA_CONTRACT,
                "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "buildId": os.environ.get("GITHUB_SHA", "local"),
                "sourceRevisions": proof["revisions"], "configuration": proof["configuration"],
                "generators": proof["outputs"], "files": files}
    (data_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, sort_keys=True), encoding="utf-8")


def check_timelines(data_dir: Path) -> List[str]:
    """The catalogue and every bilingual exhibit must agree before publication."""
    from iwac_timeline import IDENTIFIER, validate_timeline
    errors = []
    try:
        index = read_json(data_dir / "timelines/index.json")
        if index.get("schemaVersion") != 1 or not isinstance(index.get("timelines"), list) or not index["timelines"]:
            raise ValueError("Invalid timeline catalogue")
        expected = {"index.json"}
        slugs = set()
        for entry in index["timelines"]:
            slug = entry["slug"]
            if not IDENTIFIER.fullmatch(slug) or slug in slugs or not entry["locales"]:
                raise ValueError("Invalid/duplicate catalogue entry")
            slugs.add(slug)
            for locale, detail in entry["locales"].items():
                name = f"{slug}.{locale}.json"
                if locale not in {"en", "fr"} or detail["file"] != name:
                    raise ValueError("Invalid catalogue filename")
                expected.add(name)
                payload = read_json(data_dir / "timelines" / name)
                validate_timeline(payload)
                errors.extend(check_payload("timelines/" + name, payload))
                if (payload["slug"] != slug or payload["locale"] != locale
                        or len(payload["events"]) != detail["eventCount"]
                        or payload["title"]["headline"] != detail["title"]):
                    raise ValueError(f"Catalogue disagrees with {name}")
        if {p.name for p in (data_dir / "timelines").glob("*.json")} != expected:
            raise ValueError("Orphan timeline bundle")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        errors.append(f"timelines: {exc}")
    return errors


def validate(data_dir: Path) -> List[str]:
    problems: List[str] = []
    seen = set()
    files: Counter = Counter()
    filled: Dict[str, Counter] = defaultdict(Counter)

    # All sidecars and all per-item files must parse, not just named aggregates.
    for path in data_dir.rglob("*.json"):
        name = path.relative_to(data_dir).as_posix()
        seen.add(name)
        try:
            value = read_json(path)
            if not isinstance(value, (dict, list)):
                problems.append(f"{path}: expected an object or array")
            problems.extend(null_text_problems(name, value))
            if name in REQUIRED_KEYS:
                problems.extend(check_payload(name, value))
                problems.extend(check_content(name, value))
            fanout = name.split("/")[0]
            files[fanout] += 1
            filled[fanout].update(filled_sections(fanout, value))
        except (ValueError, UnicodeError) as exc:
            problems.append(f"{path}: invalid JSON ({exc})")

    for name in sorted(set(REQUIRED_FILES) | set(REQUIRED_KEYS)):
        if name not in seen:
            problems.append(f"{name}: missing")

    # The per-subset concordance files are named by their index, not by a
    # fixed list: the subsets that have rows are the generator's to decide,
    # but a file the index points the block at must exist.
    index = data_dir / "laicite-concordance.json"
    if index.is_file():
        try:
            by_subset = read_json(index).get("by_subset")
        except (ValueError, UnicodeError, AttributeError):
            by_subset = None  # already reported as invalid JSON or a shape problem
        for subset, entry in (by_subset.items() if isinstance(by_subset, dict) else ()):
            target = entry.get("file") if isinstance(entry, dict) else None
            if not isinstance(target, str) or not target:
                problems.append(f"laicite-concordance.json: by_subset.{subset} names no file")
            elif target not in seen:
                problems.append(f"{target}: missing (named by laicite-concordance.json)")

    for name in COMMITTED:
        path = data_dir / name
        if not path.is_file() or path.stat().st_size == 0:
            problems.append(f"{name}: missing or empty (committed sidecar)")

    problems.extend(check_coverage(files, filled))
    problems.extend(check_timelines(data_dir))
    return problems


def self_test() -> List[str]:
    """Prove the checks can fail — the same contract check-*.js scripts keep."""
    failures: List[str] = []

    banner = {"newspapers": 41, "references_count": 1200, "total_words": 9_000_000,
              "unique_sources": 88, "document_types": 7, "audiovisual_minutes": 1234,
              "languages": 5}
    good = {"metadata": {"generatedAt": "2026-09-07T05:00:00Z"}, "summary": banner,
            "timeline": {}, "countries": [], "treemap": {}}
    if check_payload("collection-overview.json", good):
        failures.append("a well-formed payload was rejected")

    cases = [
        ("an empty payload", {}),
        ("no metadata block", {k: v for k, v in good.items() if k != "metadata"}),
        ("a +00:00 timestamp", {**good, "metadata": {"generatedAt": "2026-09-07T05:00:00+00:00"}}),
        ("no generatedAt", {**good, "metadata": {"totalRecords": 1}}),
        ("a missing required key", {k: v for k, v in good.items() if k != "timeline"}),
        ("a banner figure the theme reads, missing",
         {**good, "summary": {k: v for k, v in banner.items() if k != "total_words"}}),
        ("a banner figure that is not a number", {**good, "summary": {**banner, "languages": "5"}}),
        ("an optional banner figure of the wrong type", {**good, "summary": {**banner, "total_pages": None}}),
        ("a banner figure of zero (a subset that failed to load)",
         {**good, "summary": {**banner, "audiovisual_minutes": 0.0}}),
    ]
    for label, payload in cases:
        if not check_payload("collection-overview.json", payload):
            failures.append(f"{label} was accepted")

    # A nested contract: laicite-trends carries the research cells and the
    # small-cell threshold they were suppressed at.
    trends = {"generated_at": "2026-09-07T05:00:00Z",
              "research": {"cells": [], "minimum_cell": 5}}
    if check_payload("laicite-trends.json", trends):
        failures.append("a well-formed laicite-trends payload was rejected")
    for label, research in (("research without cells", {"minimum_cell": 5}),
                            ("research.cells not an array", {"cells": 3, "minimum_cell": 5}),
                            ("research without minimum_cell", {"cells": []}),
                            ("a non-numeric minimum_cell", {"cells": [], "minimum_cell": "5"})):
        if not check_payload("laicite-trends.json", {**trends, "research": research}):
            failures.append(f"laicite-trends with {label} was accepted")
    if not check_payload("laicite-trends.json",
                         {k: v for k, v in trends.items() if k != "research"}):
        failures.append("laicite-trends without research was accepted")

    # A scalar top-level key: seasonality's threshold is a number.
    seasonality = {"generated_at": "2026-09-07T05:00:00Z", "by_subset": {}, "minimum_cell": 5}
    if check_payload("laicite-seasonality.json", seasonality):
        failures.append("a well-formed laicite-seasonality payload was rejected")
    if not check_payload("laicite-seasonality.json", {**seasonality, "minimum_cell": {}}):
        failures.append("laicite-seasonality with an object minimum_cell was accepted")

    # The template summary must carry every subset the dashboards read.
    summary_ok = {"metadata": {"generatedAt": "2026-09-07T05:00:00Z"},
                  "subsets": {"audiovisual": {}, "documents": {}, "images": {}}}
    if check_payload("template-summary.json", summary_ok):
        failures.append("a well-formed template-summary payload was rejected")
    if not check_payload("template-summary.json",
                         {**summary_ok, "subsets": {"audiovisual": {}, "documents": {}}}):
        failures.append("a template-summary missing a subset was accepted")

    # `_meta` is the other spelling and must pass.
    if check_payload("entity-networks-global.json",
                     {"_meta": {"generatedAt": "2026-09-07T05:00:00Z"},
                      "nodes": [], "edges": []}):
        failures.append("the `_meta` spelling was rejected")

    # A bundle that was presence-only until issue #60, and a bare map that
    # carries no envelope.
    places = {"generated_at": "2026-09-07T05:00:00Z", "families": [], "places": []}
    if check_payload("scary-terms-places.json", places):
        failures.append("a well-formed scary-terms-places payload was rejected")
    if not check_payload("scary-terms-places.json", {k: v for k, v in places.items() if k != "places"}):
        failures.append("scary-terms-places without places was accepted")
    if check_payload("scary-terms-countries.json", {"Bénin": {"data": []}}):
        failures.append("the bare scary-terms-countries map was rejected")

    with tempfile.TemporaryDirectory() as tmp:
        if not validate(Path(tmp)):
            failures.append("an empty directory was accepted")
        # A per-subset concordance file the index names must exist.
        Path(tmp, "laicite-concordance.json").write_text(json.dumps(
            {"by_subset": {"articles": {"file": "laicite-concordance-articles.json"}}}))
        if not any("laicite-concordance-articles.json: missing" in p for p in validate(Path(tmp))):
            failures.append("a concordance file named by the index but absent was accepted")

    # A required container that is there and empty.
    if check_content("scary-terms-places.json", {**places, "families": ["x"], "places": [{"n": 1}]}):
        failures.append("a filled scary-terms-places payload was rejected")
    for label, bundle, payload in (
        ("an empty list", "scary-terms-places.json", {**places, "families": ["x"]}),
        ("a timeline of empty arrays", "collection-overview.json",
         {**good, "timeline": {"years": [], "series": {}}}),
        ("empty research cells", "laicite-trends.json", trends),
    ):
        if not check_content(bundle, payload):
            failures.append(f"{label} was accepted as content")

    # The fan-outs: enough files, and each section filled in enough of them.
    full = {name: Counter({key: floor for key in COVERAGE.get(name, ())})
            for name, floor in REQUIRED_FANOUT.items()}
    if check_coverage(dict(REQUIRED_FANOUT), full):
        failures.append("complete fan-outs were rejected")
    if not check_coverage({**REQUIRED_FANOUT, "article-dashboards": 9000}, full):
        failures.append("half an article fan-out was accepted")
    full["article-dashboards"]["semantic_neighbors"] = 0
    if len(check_coverage(dict(REQUIRED_FANOUT), full)) != 1:
        failures.append("article dashboards that all lost their neighbours were accepted")
    if filled_sections("person-dashboards", {
        "timeline": {"by_role": {"all": {"years": [], "series": {}}, "subject": {"years": [1]}}},
        "summary": {"by_role": {"all": {"total_mentions": 3}}},
    }) != ["summary"]:
        failures.append("a person section is not read at by_role.all")

    if not null_text_problems("x.json", {"items": [{"title": "nan"}]}):
        failures.append("a null published as 'nan' was accepted")
    if null_text_problems("x.json", {"items": [{"title": "Nana Benz"}]}):
        failures.append("an ordinary word containing 'nan' was rejected")

    sources = {"articles": {"ids": ["1", "2"], "publicOcrIds": ["1"]}}
    circulation = {"pairs": [{"a": {"o_id": 1}, "b": {"o_id": 2},
                              "text_check": {"excerpt_a": "x", "excerpt_b": "y"}}]}
    if not check_references("laicite-circulation.json", circulation, sources):
        failures.append("a non-public circulation excerpt was accepted")

    privacy = privacy_from_json(privacy_to_json(build_privacy_index({"articles": {
        "o:id": ["1", "9"], "item_is_public": [True, False],
        "private_fields": [["title"], []], "title": ["Titre retenu", "x"]}})))
    if not scan_privacy("x.json", {"o_id": 9}, privacy):
        failures.append("a non-public item id was accepted")
    if not scan_privacy("x.json", {"t": ["Titre retenu"]}, privacy):
        failures.append("a private cell value was accepted")

    return failures


def main() -> int:
    # The tick and cross below are UTF-8; a Windows console defaults to cp1252
    # and raises on them, which would turn a PASSING check into a traceback.
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass


    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dir", default="asset/data",
                        help="Directory to validate (default: %(default)s)")
    parser.add_argument("--self-test", action="store_true",
                        help="Check that the checks can fail, and exit")
    parser.add_argument("--write-manifest", action="store_true")
    parser.add_argument("--provenance", default=".iwac-build/provenance.json")
    args = parser.parse_args()

    failures = self_test()
    if failures:
        print("✗ validate_data: self-test failed — the checks cannot be trusted\n")
        for f in failures:
            print(f"  {f}")
        return 1
    if args.self_test:
        print("✓ validate_data: self-test passed")
        return 0

    problems = validate(Path(args.dir))
    if problems:
        print(f"\n✗ validate_data: {len(problems)} problem(s) in {args.dir}\n")
        for p in problems:
            print(f"  {p}")
        print(
            "\n  The front end reads these keys; a bundle that parses but has "
            "lost one\n  renders an empty panel with no error. Nothing is "
            "published until this passes.\n"
        )
        return 1

    if args.write_manifest:
        write_manifest(Path(args.dir), Path(args.provenance))
    print(f"✓ validate_data: {len(REQUIRED_KEYS)} bundles, "
          f"{len(REQUIRED_FANOUT)} fan-outs, metadata and required keys present")
    return 0


if __name__ == "__main__":
    sys.exit(main())
