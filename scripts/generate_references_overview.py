#!/usr/bin/env python3
"""
generate_references_overview.py
================================

Generate ``asset/data/references-overview.json`` for the IwacVisualizations
module's References Overview page block.

Replaces the old client-side path that paged through the Hugging Face
datasets-server ``/rows`` endpoint at runtime — every visit triggered ~9
parallel HTTP fetches and a full client-side aggregation pass over 864 rows.
The block now loads a single precomputed JSON instead, and the block JS
just renders the panels.

Payload shape (top-level keys):

    metadata                   — standard provenance block
    summary                    — counts + time span + author / publisher / etc.
    timeline                   — references per year, stacked by type
    types                      — top-N type histogram (English-translatable
                                 keys; the JS calls P.t('ref_type_<x>') so
                                 the labels switch with the active locale)
    languages                  — top-N language histogram (raw French keys
                                 so the JS can call P.t('lang_<x>'))
    countries                  — top-N country histogram
    authors                    — top-N author histogram
    publishers                 — top-N publisher histogram (all types)
    venues                     — where the works appeared, split by kind
                                 of publication: {journals, books,
                                 institutions}, each a top-N ranking of
                                 the ``publisher`` field (which holds the
                                 JOURNAL for a journal article)
    subjects                   — top-N subject histogram
    language_timeline          — references per decade × primary language
    author_lifelines           — the most prolific authors, each with the
                                 years they published in
    subject_trends             — top subjects × publication period, with
                                 each period's total (share = count/total)
    fulltext                   — OCR / embedding / topic coverage +
                                 OCR_is_public count + word totals +
                                 per-type OCR coverage. The denominators
                                 for every semantic panel below.
    topics                     — LDA topic mixtures (lda_topic_topk)
                                 **per model**: {models: [{model,
                                 language, n_docs, n_topics,
                                 captured_mass, mean_dominant_prob,
                                 topics: [{topic_id, label, mass, share,
                                 docs, dominant_count, items}]}]}. references
                                 is modelled twice (French + English)
                                 over the same lda_* columns, so the
                                 grouping key is (lda_model_name,
                                 lda_topic_id) — see compute_topics.
    semantic_landscape         — 2-D UMAP projection of the references
                                 that carry an ``embedding_abstract``
                                 (title + abstract), in the columnar
                                 {types, countries, decades, points,
                                 meta} shape. Covers only the works with
                                 an abstract (727 of 1,241) and says so in
                                 ``meta.embedded`` / ``meta.total``.
                                 Degrades to an empty-state contract when
                                 umap-learn is absent or the subset is
                                 too small to project honestly.
    provenance_map             — geocoded reference-origin points
    subject_cooccurrence       — { nodes, edges, meta } subject graph
    author_collaborations      — { nodes, edges } graph of co-authoring +
                                 author-editor links, used by the new
                                 ``Author collaborations`` network panel

Usage
-----
    python scripts/generate_references_overview.py
    python scripts/generate_references_overview.py --output asset/data/references-overview.json
    python scripts/generate_references_overview.py --top-n 15

Environment
-----------
    HF_TOKEN   Hugging Face access token — required, the default dataset
               is the private full mirror (see iwac_utils.DATASET_ID).
"""
from __future__ import annotations

import argparse
import hashlib
import logging
import os
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from iwac_embeddings import EMBEDDING_COLUMNS, EMBEDDING_MODEL, coerce_embedding
from iwac_stats import build_timeline_series
from iwac_utils import (
    add_standard_args,
    parse_standard_args,
    build_entity_index,
    canonicalize_country_field,
    clean_float,
    clean_known_str,
    clean_values,
    create_metadata_block,
    extract_year,
    is_public_flag,
    lda_topic_id,
    load_dataset_safe,
    normalize_location_name,
    parse_pipe_separated,
    parse_topk,
    reference_type,
    save_json,
    top_n_pipe,
)

SUBSET = "references"

# Top-N caps for the various ranking panels. Match the historical numbers
# the block JS used so the output is visually identical to the old live-fetch.
TOP_N_AUTHORS = 15
TOP_N_SUBJECTS = 15
TOP_N_LANGUAGES = 10
TOP_N_COUNTRIES = 10
TOP_N_TYPES = 10
TOP_N_PUBLISHERS = 15
TOP_N_LIFELINES = 20
TOP_N_SUBJECT_TRENDS = 15

# Subject-trend periods: five-year bins from TREND_START, with everything
# earlier pooled. The bibliography holds 47 works dated before 1980 across
# seventy years (as of 2026-11), so five-year bins there would be one or two
# works each and every share a coin toss.
TREND_START = 1980
TREND_WIDTH = 5

# Venue groups, keyed on the reference's resource class. `publisher` holds
# the journal for a journal article and the publishing house for a book, so
# one undivided ranking set "Cahiers d'études africaines" beside "Karthala".
VENUE_GROUPS: Dict[str, Tuple[str, ...]] = {
    "journals":     ("Article de revue", "Compte rendu"),
    "books":        ("Livre", "Chapitre", "Ouvrage collectif"),
    "institutions": ("Thèse", "Rapport", "Communication", "Article de blog"),
}

# Network filter — only keep authors who appear in at least this many edges.
# 864 rows produces a long tail of one-off co-authors that bloats the graph
# without adding any analytical value. Tunable via --network-min-degree.
DEFAULT_NETWORK_MIN_DEGREE = 2

# Subject co-occurrence edge filter. The references subset is small, so the
# default keeps one-off pairings visible; consumers can tune upward.
DEFAULT_SUBJECT_NETWORK_MIN_WEIGHT = 1

PROVENANCE_PUBLICATION_LIMIT = 50
PROVENANCE_COLUMNS = ("provenance", "Provenance", "place", "Place", "lieu", "Lieu")

# Representative references kept per LDA topic (highest share of that topic).
TOPIC_ITEMS_PER_TOPIC = 5

# The references' vector column. Since 2026-10-13 it embeds title +
# abstract (`embedding_abstract`); the full-text `embedding_OCR` is gone.
EMBEDDING_COLUMN = EMBEDDING_COLUMNS[SUBSET]

# Semantic landscape (UMAP over embedding_abstract). The bibliography is two
# orders of magnitude smaller than the article corpus, so the default
# neighbourhood shrinks with it — 15 neighbours over ~400 points smooths
# away the local structure the map exists to show. Below LANDSCAPE_MIN_POINTS
# the projection says more about UMAP than about the literature, so the
# panel renders its empty state instead.
DEFAULT_LANDSCAPE_N_NEIGHBORS = 10
DEFAULT_LANDSCAPE_MIN_DIST = 0.15
LANDSCAPE_MIN_POINTS = 30
LANDSCAPE_TITLE_LEN = 70

# A negative topic id (LDA has no -1 outlier topic, so it would be an
# upstream convention change) is excluded from the topic panel, as
# everywhere else in the module — iwac_utils.lda_topic_id rejects it.

# A topic model's language is read off the rows it labelled — the
# majority of their `language` values — never off `lda_model_name`. The
# name used to be the preset directory (`lda_model_references`,
# `lda_model_references_en`) and a lookup table keyed on it; in 2026-10
# upstream switched to bundle identities (`lda-legacy-sha256:…`,
# `lda-sha256:…`) that change with every refit, and the French panel lost
# its heading overnight. The rows' own language survives any renaming.
# A model whose rows agree on no language below this share is shown
# without one rather than with a guess.
MODEL_LANGUAGE_MIN_SHARE = 0.5


# Local alias for the shared iwac_utils.is_unknown (call sites keep the short name).


def _clean_unique_list(values: List[str]) -> List[str]:
    seen: set = set()
    result: List[str] = []
    for value in clean_values(values):
        if value not in seen:
            seen.add(value)
            result.append(value)
    return result


def _topic_prob(value: Any) -> Optional[float]:
    """``clean_float``, then None for anything outside [0, 1]."""
    prob = clean_float(value)
    return prob if prob is not None and 0.0 <= prob <= 1.0 else None


# The type rule is shared with the Collection Introduction's bibliography
# chapter (generate_collection_overview.compute_references_section).
_ref_type = reference_type


def _reference_id(row: pd.Series, fallback_index: Any) -> str:
    for field in ("o:id", "identifier", "id"):
        value = clean_known_str(row.get(field))
        if value:
            return value
    return f"ref:{fallback_index}"


def _reference_title(row: pd.Series) -> str:
    for field in ("title", "o:title"):
        value = clean_known_str(row.get(field))
        if value:
            return value
    return "Untitled"


def _first_pipe_value(row: pd.Series, field: str) -> str:
    values = _clean_unique_list(parse_pipe_separated(row.get(field)))
    return values[0] if values else ""


def _subject_id(label: str) -> str:
    digest = hashlib.sha1(label.encode("utf-8")).hexdigest()[:10]
    return f"subject:{digest}"


def _publication_record(row: pd.Series, fallback_index: Any) -> Dict[str, Any]:
    record: Dict[str, Any] = {
        "id": _reference_id(row, fallback_index),
        "title": _reference_title(row),
        "type": _ref_type(row),
    }
    o_id = clean_known_str(row.get("o:id"))
    if o_id:
        record["o_id"] = o_id
    date = clean_known_str(row.get("pub_date"))
    if date:
        record["date"] = date
    publisher = _first_pipe_value(row, "publisher")
    if publisher:
        record["publisher"] = publisher
    authors = _clean_unique_list(parse_pipe_separated(row.get("author")))
    if authors:
        record["authors"] = authors[:5]
    return record


# ---------------------------------------------------------------------------
#  Aggregations
# ---------------------------------------------------------------------------

def compute_summary(rows: pd.DataFrame) -> Dict[str, Any]:
    authors: set = set()
    publishers: set = set()
    languages: set = set()
    countries: set = set()
    types: set = set()
    year_min: Optional[int] = None
    year_max: Optional[int] = None

    for _, row in rows.iterrows():
        for a in clean_values(parse_pipe_separated(row.get("author"))):
            authors.add(a)
        for p in clean_values(parse_pipe_separated(row.get("publisher"))):
            publishers.add(p)
        for l in clean_values(parse_pipe_separated(row.get("language"))):
            languages.add(l)
        for c in clean_values(parse_pipe_separated(row.get("country"))):
            countries.add(c)
        types.add(_ref_type(row))
        year = extract_year(row.get("pub_date"))
        if year is not None:
            year_min = year if year_min is None else min(year_min, year)
            year_max = year if year_max is None else max(year_max, year)

    return {
        "total":      int(len(rows)),
        "authors":    len(authors),
        "publishers": len(publishers),
        "languages":  len(languages),
        "countries":  len(countries),
        "types":      len(types),
        "year_min":   year_min,
        "year_max":   year_max,
    }


def compute_timeline(rows: pd.DataFrame) -> Dict[str, Any]:
    """Per-year × type matrix shaped to feed C.timeline directly.

    Note: the type names are kept *raw* (French source values like
    "Article de revue"). The JS panel translates them via
    ``P.t('ref_type_' + name)`` at render time so the labels track the
    active locale. The "countries" key in the returned dict is
    misleadingly named — C.timeline expects the field to hold the
    stack-series categories, which here are reference types.
    """
    pairs: List[Tuple[int, str]] = []
    for _, row in rows.iterrows():
        year = extract_year(row.get("pub_date"))
        if year is None:
            continue
        pairs.append((year, _ref_type(row)))
    # Types by total count desc, first-seen tie-break; "countries" holds
    # the types — the key C.timeline reads.
    return build_timeline_series(pairs, order="most_common")


def compute_type_distribution(rows: pd.DataFrame, n: int) -> List[Dict[str, Any]]:
    counter: Counter = Counter()
    for _, row in rows.iterrows():
        counter[_ref_type(row)] += 1
    return [
        {"name": name, "count": int(count)}
        for name, count in counter.most_common(n)
    ]


def compute_fulltext_coverage(rows: pd.DataFrame) -> Dict[str, Any]:
    """How much of the bibliography actually has machine-readable text.

    The 2026-07 pipeline began extracting ``OCR`` for references, so the
    semantic panels below cover a *subset* of the bibliography rather
    than all of it. Publishing the denominators is not decoration: a
    topic distribution over 640 of 1,241 references is a claim about the
    digitised half, and a reader who takes it for the whole corpus draws
    the wrong conclusion about what the collection holds.

    ``OCR_is_public`` is reported separately and means something quite
    different: it is not *our* coverage but what islam.zmo.de exposes
    publicly. This module reads the private full mirror, so every panel
    here is computed over all available text regardless of that flag —
    the count is published so the difference from the public dataset is
    visible rather than implicit.
    """
    total = int(len(rows))
    ocr = rows.get("OCR")
    # Counts abstract vectors, not full-text ones: since 2026-10 the
    # references embed title + abstract, so this is no longer a subset of
    # `with_ocr` — a work with an abstract and no digitised text has one.
    embedding = rows.get(EMBEDDING_COLUMN)
    topic_ids = rows.get("lda_topic_id")
    public_flags = rows.get("OCR_is_public")
    words = rows.get("nb_mots")

    def _has_text(value: Any) -> bool:
        return bool(clean_known_str(value))

    with_ocr = int(sum(1 for v in ocr if _has_text(v))) if ocr is not None else 0

    with_embedding = 0
    if embedding is not None:
        for value in embedding:
            vec = coerce_embedding(value)
            if vec is not None:
                with_embedding += 1

    with_topic = 0
    if topic_ids is not None:
        for value in topic_ids:
            topic_id = lda_topic_id(value)
            if topic_id is not None:
                with_topic += 1

    public_content = 0
    if public_flags is not None:
        public_content = int(sum(1 for v in public_flags if is_public_flag(v)))

    word_values: List[int] = []
    if words is not None:
        for value in words:
            try:
                count = int(value)
            except (TypeError, ValueError):
                continue
            if count > 0:
                word_values.append(count)

    # Per-type coverage: which genres of scholarship are digitised.
    # Theses are long and often born-digital; communications rarely are.
    by_type: Dict[str, Dict[str, int]] = {}
    for _, row in rows.iterrows():
        bucket = by_type.setdefault(_ref_type(row), {"total": 0, "with_ocr": 0})
        bucket["total"] += 1
        if _has_text(row.get("OCR")):
            bucket["with_ocr"] += 1

    types_sorted = sorted(
        (
            {"name": name, "total": v["total"], "with_ocr": v["with_ocr"]}
            for name, v in by_type.items()
        ),
        key=lambda entry: (-entry["total"], entry["name"]),
    )

    return {
        "total":          total,
        "with_ocr":       with_ocr,
        "with_embedding": with_embedding,
        "with_topic":     with_topic,
        "public_content": public_content,
        "words_total":    int(sum(word_values)),
        "words_median":   int(sorted(word_values)[len(word_values) // 2]) if word_values else 0,
        "by_type":        types_sorted,
    }


def compute_topics(rows: pd.DataFrame, items_per_topic: int) -> Dict[str, Any]:
    """LDA topic **mixtures** of the references, grouped per model.

    **This reads ``lda_topic_topk``, not only the dominant topic.**
    References are long documents (books, theses, articles) and the model
    rarely gives one topic most of a reference: mean ``lda_topic_prob`` is
    about 0.6, and the top three topics carry about 0.88 of the mass
    (2026-11). Grouping on the dominant topic alone threw away close to
    half of what the model says. Every topic in a reference's top-k scores
    its own share, as on the periodicals panel
    (``generate_periodicals_overview.compute_topics``).

    Per topic, three quantities kept apart:

    ``mass`` / ``share``   summed probability mass, and that sum over the
                           model's modelled references: how much of the
                           corpus's attention went to this topic. The
                           ranking key. **Not renormalised**: only the top
                           k=3 are on the Hub, so a model's shares sum to
                           its ``captured_mass``, below 1.0 (see
                           ``iwac_utils.aggregate_prevalence`` for why).
    ``docs``               references carrying the topic anywhere in
                           their top-k.
    ``dominant_count``     references where it is the single best label.

    **The grouping key is ``(lda_model_name, topic id)``, never the id
    alone.** ``references`` is topic-modelled twice, once over the French
    texts and once over the English ones, and both write the *same*
    ``lda_topic_*`` columns. The model names are opaque bundle identities
    (``lda-legacy-sha256:…``) since 2026-10, so the panel's language comes
    from the rows (``_model_language``). Topic 3 therefore exists twice
    with unrelated meanings.

    A row whose ``lda_topic_topk`` is empty but whose dominant topic is set
    (a snapshot predating the mixture column) contributes its dominant
    topic at ``lda_topic_prob`` (none on the 2026-11 mirror: every modelled
    reference carries its mixture). Rows with no topic at all (no extracted
    text) are excluded; the coverage panel reports how many that is.
    ``items`` are a topic's most representative references, ranked by the
    topic's share in each (``prob``), so a reference where it runs a strong
    second can surface.
    """
    if "lda_topic_id" not in rows.columns and "lda_topic_topk" not in rows.columns:
        return {"models": []}

    has_model_column = "lda_model_name" in rows.columns
    has_topk = "lda_topic_topk" in rows.columns

    # model → topic_id → accumulator
    models: Dict[str, Dict[int, Dict[str, Any]]] = defaultdict(dict)
    model_totals: Counter = Counter()
    model_mass: Dict[str, float] = defaultdict(float)
    model_dominant_probs: Dict[str, List[float]] = defaultdict(list)
    model_languages: Dict[str, Counter] = defaultdict(Counter)
    labels: Dict[Tuple[str, int], str] = {}

    for position, (_, row) in enumerate(rows.iterrows()):
        dominant_id = lda_topic_id(row.get("lda_topic_id"))
        prob = _topic_prob(row.get("lda_topic_prob"))
        pairs = parse_topk(row.get("lda_topic_topk")) if has_topk else []
        if not pairs and dominant_id is not None:
            # No probability either: the row still counts as modelled and
            # for docs / dominant_count, with no mass to add.
            pairs = [(dominant_id, prob if prob is not None else 0.0)]
        if not pairs:
            continue
        model_name = clean_known_str(row.get("lda_model_name")) if has_model_column else ""
        model_name = model_name or "unknown"

        model_totals[model_name] += 1
        if prob is not None and dominant_id is not None:
            model_dominant_probs[model_name].append(prob)
        for language in set(clean_values(parse_pipe_separated(row.get("language")))):
            model_languages[model_name][language] += 1

        # lda_topic_label rides on the dominant assignment, so a topic that
        # never wins a reference arrives without one.
        label = clean_known_str(row.get("lda_topic_label"))
        if label and dominant_id is not None:
            labels.setdefault((model_name, dominant_id), label)

        record = _publication_record(row, position)
        for topic_id, topic_prob in pairs:
            bucket = models[model_name].setdefault(
                topic_id,
                {"topic_id": topic_id, "mass": 0.0, "docs": 0, "dominant": 0, "items": []},
            )
            bucket["mass"] += topic_prob
            bucket["docs"] += 1
            model_mass[model_name] += topic_prob
            if topic_id == dominant_id:
                bucket["dominant"] += 1
            bucket["items"].append({**record, "prob": round(topic_prob, 4)})

    out_models: List[Dict[str, Any]] = []
    for model_name, topics in models.items():
        n_docs = model_totals[model_name]
        topic_list: List[Dict[str, Any]] = []
        for bucket in topics.values():
            items = sorted(bucket["items"], key=lambda entry: -entry["prob"])[:items_per_topic]
            topic_list.append({
                "topic_id":       bucket["topic_id"],
                "label":          labels.get((model_name, bucket["topic_id"]), ""),
                "mass":           round(bucket["mass"], 4),
                "share":          round(bucket["mass"] / n_docs, 4) if n_docs else 0.0,
                "docs":           bucket["docs"],
                "dominant_count": bucket["dominant"],
                "items":          items,
            })
        topic_list.sort(key=lambda entry: (-entry["mass"], entry["topic_id"]))
        dominant_probs = model_dominant_probs[model_name]
        out_models.append({
            "model":              model_name,
            "language":           _model_language(model_languages[model_name], n_docs),
            "n_docs":             n_docs,
            "n_topics":           len(topic_list),
            # The shortfall the un-normalised shares leave, and the number
            # that makes the mixture reading necessary: both stated.
            "captured_mass":      round(model_mass[model_name] / n_docs, 4) if n_docs else None,
            "mean_dominant_prob": (
                round(sum(dominant_probs) / len(dominant_probs), 4) if dominant_probs else None
            ),
            "topics":             topic_list,
        })

    # Largest corpus first, so the French model leads on a French-majority
    # bibliography without hardcoding which model that is.
    out_models.sort(key=lambda entry: -entry["n_docs"])
    return {"models": out_models}


def _model_language(languages: Counter, n_docs: int) -> str:
    """The language most of a topic model's rows are in, or ``""``.

    See ``MODEL_LANGUAGE_MIN_SHARE``: upstream fits one model per language,
    so a clear majority is expected, and a split means the rows cannot say.
    """
    if not languages or not n_docs:
        return ""
    language, count = languages.most_common(1)[0]
    return language if count / n_docs > MODEL_LANGUAGE_MIN_SHARE else ""


def _empty_landscape(reason: str, embedded: int = 0, total: int = 0) -> Dict[str, Any]:
    """Empty-state contract, same shape as a populated bundle.

    Follows ``_empty_provenance_map``: the panel is optional, so an
    absent projection must be a rendered explanation rather than a
    crashed build. UMAP is the only optional dependency in this script,
    and a bibliography refresh should not fail because it is missing.
    """
    return {
        "types": [],
        "countries": [],
        "decades": [],
        "points": {
            "o_id": [], "x": [], "y": [], "title": [], "author": [],
            "type": [], "country": [], "decade": [], "year": [],
        },
        "meta": {
            "embedded": int(embedded),
            "total": int(total),
            "reason": reason,
            "umap": None,
        },
    }


def compute_semantic_landscape(
    rows: pd.DataFrame,
    n_neighbors: int,
    min_dist: float,
    max_title_len: int,
) -> Dict[str, Any]:
    """2-D UMAP projection of the references that carry an embedding.

    Same recipe as ``generate_semantic_landscape.py`` (cosine metric over
    L2-normalised vectors, fixed ``random_state``). Both are
    ``google/embeddinggemma-2`` at 768 dims, but the two maps are not
    co-registered — each UMAP fit has its own axes — and here a point is a
    work's title + abstract, not its text.

    **Read the coverage before reading the map.** Only the references
    with an abstract have an embedding — roughly half — and that half is
    not a random sample. It is a different skew from the digitised half
    the Gemini-era map covered: which works carry an abstract depends on
    their genre and on how they were catalogued, not on what they argue.
    It is a map of the abstracted bibliography, never of the field. ``meta.embedded`` /
    ``meta.total`` carry the denominators so the panel can say so out
    loud.

    Neighbourhood size is deliberately smaller than the 12k-article
    landscape's default: at a few hundred points, ``n_neighbors=15``
    starts smoothing away exactly the local structure that makes a small
    map worth drawing. It is also clamped to ``len(vectors) - 1``, since
    UMAP cannot ask for more neighbours than the set contains.
    """
    total = int(len(rows))
    if EMBEDDING_COLUMN not in rows.columns:
        return _empty_landscape("missing_embedding_column", 0, total)

    try:
        import umap  # type: ignore
    except ImportError:
        logging.getLogger(__name__).warning(
            "umap-learn is not installed — the semantic landscape panel will "
            "render its empty state (pip install umap-learn)"
        )
        return _empty_landscape("umap_not_installed", 0, total)

    vectors: List[Any] = []
    records: List[Dict[str, Any]] = []
    dim: Optional[int] = None

    for _, row in rows.iterrows():
        vec = coerce_embedding(row.get(EMBEDDING_COLUMN))
        if vec is None:
            continue
        if dim is None:
            dim = len(vec)
        elif len(vec) != dim:
            continue

        # `o:id` specifically, not `_reference_id`: every point is a
        # click-through to /item/<id>, so a row without an Omeka id has
        # nowhere to link and is better left off the map.
        try:
            o_id = int(clean_known_str(row.get("o:id")))
        except (TypeError, ValueError):
            continue

        title = clean_known_str(row.get("title"))
        if len(title) > max_title_len:
            title = title[: max_title_len - 1].rstrip() + "…"

        authors = _clean_unique_list(parse_pipe_separated(row.get("author")))
        year = extract_year(row.get("pub_date"))

        vectors.append(vec)
        records.append({
            "o_id":    o_id,
            "title":   title,
            # One name is enough for a tooltip; "et al." signals the rest.
            "author":  (authors[0] + " et al." if len(authors) > 1 else authors[0]) if authors else "",
            "type":    _ref_type(row),
            "country": clean_known_str(canonicalize_country_field(row.get("country"))),
            "year":    year,
            "decade":  f"{(year // 10) * 10}s" if year is not None else "",
        })

    embedded = len(vectors)
    if embedded < LANDSCAPE_MIN_POINTS:
        return _empty_landscape("too_few_embeddings", embedded, total)

    X = np.vstack(vectors)
    norms = np.linalg.norm(X, axis=1, keepdims=True)
    X = X / np.where(norms == 0.0, 1.0, norms)

    neighbors = max(2, min(n_neighbors, embedded - 1))
    logging.getLogger(__name__).info(
        "  running UMAP over %d reference embeddings "
        "(n_neighbors=%d, min_dist=%s, metric=cosine)",
        embedded, neighbors, min_dist,
    )
    reducer = umap.UMAP(
        n_components=2,
        n_neighbors=neighbors,
        min_dist=min_dist,
        metric="cosine",
        random_state=42,
    )
    coords = reducer.fit_transform(X)

    # Categorical index tables — the columnar shape the landscape block
    # already consumes, so 400-odd points stay a few KB. Types ship as
    # raw French: translation is the front end's job (P.t('ref_type_*')),
    # exactly as the type histogram does.
    def _index_table(key: str, sort_key: Any) -> Tuple[List[str], Dict[str, int]]:
        names = sorted({r[key] for r in records if r[key]}, key=sort_key)
        return names, {name: i for i, name in enumerate(names)}

    type_names, type_index = _index_table("type", lambda v: v.lower())
    country_names, country_index = _index_table("country", lambda v: v.lower())
    decade_names, decade_index = _index_table("decade", lambda v: v)

    points: Dict[str, List[Any]] = {
        "o_id": [], "x": [], "y": [], "title": [], "author": [],
        "type": [], "country": [], "decade": [], "year": [],
    }
    for i, record in enumerate(records):
        points["o_id"].append(record["o_id"])
        points["x"].append(round(float(coords[i, 0]), 2))
        points["y"].append(round(float(coords[i, 1]), 2))
        points["title"].append(record["title"])
        points["author"].append(record["author"])
        points["type"].append(type_index.get(record["type"], -1))
        points["country"].append(country_index.get(record["country"], -1))
        points["decade"].append(decade_index.get(record["decade"], -1))
        points["year"].append(record["year"])

    return {
        "types":     type_names,
        "countries": country_names,
        "decades":   decade_names,
        "points":    points,
        "meta": {
            "embedded": embedded,
            "total":    total,
            "reason":   "",
            "embedding": {"model": EMBEDDING_MODEL, "column": EMBEDDING_COLUMN},
            "umap": {
                "n_neighbors":  neighbors,
                "min_dist":     min_dist,
                "metric":       "cosine",
                "random_state": 42,
            },
        },
    }


def compute_publisher_rankings(
    rows: pd.DataFrame,
    n: int,
    country_filter: Optional[str] = None,
    types: Optional[Tuple[str, ...]] = None,
) -> List[Dict[str, Any]]:
    """Top publishers, optionally limited to a country tag or to resource classes."""
    publisher_refs: Dict[str, set] = defaultdict(set)
    publisher_types: Dict[str, Counter] = defaultdict(Counter)
    publisher_years: Dict[str, List[int]] = defaultdict(list)

    for fallback_index, row in rows.iterrows():
        if country_filter:
            countries = set(_clean_unique_list(parse_pipe_separated(row.get("country"))))
            if country_filter not in countries:
                continue
        if types is not None and _ref_type(row) not in types:
            continue

        publishers = _clean_unique_list(parse_pipe_separated(row.get("publisher")))
        if not publishers:
            continue

        ref_id = _reference_id(row, fallback_index)
        ref_type = _ref_type(row)
        year = extract_year(row.get("pub_date"))
        for publisher in publishers:
            if ref_id in publisher_refs[publisher]:
                continue
            publisher_refs[publisher].add(ref_id)
            publisher_types[publisher][ref_type] += 1
            if year is not None:
                publisher_years[publisher].append(year)

    entries: List[Dict[str, Any]] = []
    for publisher, ref_ids in publisher_refs.items():
        years = publisher_years.get(publisher, [])
        entry: Dict[str, Any] = {
            "name":  publisher,
            "count": int(len(ref_ids)),
            "types": [
                {"name": name, "count": int(count)}
                for name, count in publisher_types[publisher].most_common()
            ],
        }
        if years:
            entry["earliest_year"] = int(min(years))
            entry["latest_year"] = int(max(years))
        entries.append(entry)

    entries.sort(key=lambda item: (-item["count"], item["name"]))
    return entries[:n]


def compute_venues(rows: pd.DataFrame, n: int) -> Dict[str, List[Dict[str, Any]]]:
    """Top venues per kind of publication (``VENUE_GROUPS``).

    A group with no rows comes back as an empty list, never missing, so the
    front end can drop its tab rather than guess.
    """
    return {
        key: compute_publisher_rankings(rows, n, types=types)
        for key, types in VENUE_GROUPS.items()
    }


def _primary_language(row: pd.Series) -> str:
    """The FIRST listed language — the convention of the dataset's own
    language filter. Counting every listed language would stack a bilingual
    work twice and make a decade look larger than it is."""
    return _first_pipe_value(row, "language")


def compute_language_timeline(rows: pd.DataFrame) -> Dict[str, Any]:
    """References per decade, stacked by primary language.

    Shaped for ``C.stackedBar``: ``categories`` are decade starts (every
    decade between the first and the last, empty ones included, so the axis
    is continuous), ``stackKeys`` the raw French language labels by total
    (the JS translates them with ``lang_<name>``), ``series`` one count list
    per language aligned with ``categories``.
    """
    pairs: Counter = Counter()
    totals: Counter = Counter()
    for _, row in rows.iterrows():
        year = extract_year(row.get("pub_date"))
        language = _primary_language(row)
        if year is None or not language:
            continue
        decade = (year // 10) * 10
        pairs[(decade, language)] += 1
        totals[language] += 1
    if not pairs:
        return {"categories": [], "stackKeys": [], "series": {}}
    decades = [d for d, _ in pairs]
    categories = list(range(min(decades), max(decades) + 1, 10))
    keys = [name for name, _ in sorted(totals.items(), key=lambda kv: (-kv[1], kv[0]))]
    return {
        "categories": categories,
        "stackKeys":  keys,
        "series": {
            key: [int(pairs.get((decade, key), 0)) for decade in categories]
            for key in keys
        },
    }


def compute_author_lifelines(rows: pd.DataFrame, n: int) -> Dict[str, Any]:
    """The ``n`` most prolific authors and the years they published in.

    Ranked by works in the bibliography (dated or not), then by name; listed
    by first year, so the chart reads as a succession of generations rather
    than a second copy of the top-authors bar. Undated works count towards
    ``count`` but have no point on the line, and ``dated`` says how many do.
    """
    works: Counter = Counter()
    years: Dict[str, Counter] = defaultdict(Counter)
    for _, row in rows.iterrows():
        year = extract_year(row.get("pub_date"))
        for author in _clean_unique_list(parse_pipe_separated(row.get("author"))):
            works[author] += 1
            if year is not None:
                years[author][year] += 1

    ranked = sorted(works.items(), key=lambda kv: (-kv[1], kv[0]))[:n]
    authors = []
    for name, count in ranked:
        by_year = years.get(name, Counter())
        if not by_year:
            continue
        authors.append({
            "name":  name,
            "count": int(count),
            "dated": int(sum(by_year.values())),
            "first": int(min(by_year)),
            "last":  int(max(by_year)),
            "years": [[int(y), int(c)] for y, c in sorted(by_year.items())],
        })
    authors.sort(key=lambda a: (a["first"], -a["count"], a["name"]))
    all_years = [y for a in authors for y, _ in a["years"]]
    return {
        "authors":  authors,
        "year_min": min(all_years) if all_years else None,
        "year_max": max(all_years) if all_years else None,
    }


def _trend_period(year: int, start: int, width: int) -> int:
    """Index of ``year``'s period: 0 is everything before ``start``."""
    if year < start:
        return 0
    return 1 + (year - start) // width


def compute_subject_trends(
    rows: pd.DataFrame,
    n: int,
    start: int = TREND_START,
    width: int = TREND_WIDTH,
) -> Dict[str, Any]:
    """The top ``n`` subjects across publication periods.

    ``periods`` are labels (``"–1979"``, ``"1980–1984"`` … the last one open,
    ``"2025–"``, while it is still running); ``totals`` the dated references
    in each period, ``cells`` sparse ``[periodIdx, subjectIdx, count]``. The
    front end colours a cell by count / total — the share of that period's
    works carrying the subject — because the bibliography grows tenfold
    across the axis and raw counts would only ever say "more, recently".
    """
    subject_totals: Counter = Counter()
    for value in rows.get("subject", []):
        for subject in _clean_unique_list(parse_pipe_separated(value)):
            subject_totals[subject] += 1
    subjects = [s for s, _ in sorted(subject_totals.items(), key=lambda kv: (-kv[1], kv[0]))[:n]]
    index = {s: i for i, s in enumerate(subjects)}

    years = [y for y in (extract_year(v) for v in rows.get("pub_date", [])) if y is not None]
    if not years or not subjects:
        return {"periods": [], "subjects": subjects, "totals": [], "cells": []}
    year_max = max(years)
    last = _trend_period(year_max, start, width)
    totals = [0] * (last + 1)
    counts: Counter = Counter()
    for _, row in rows.iterrows():
        year = extract_year(row.get("pub_date"))
        if year is None:
            continue
        period = _trend_period(year, start, width)
        totals[period] += 1
        for subject in _clean_unique_list(parse_pipe_separated(row.get("subject"))):
            if subject in index:
                counts[(period, index[subject])] += 1

    labels = [f"\u2013{start - 1}"]
    for p in range(1, last + 1):
        lo = start + (p - 1) * width
        hi = lo + width - 1
        labels.append(f"{lo}\u2013" if hi > year_max else f"{lo}\u2013{hi}")
    if totals[0] == 0:
        labels, totals = labels[1:], totals[1:]
        counts = Counter({(p - 1, s): c for (p, s), c in counts.items()})
    cells = [[p, s, int(c)] for (p, s), c in sorted(counts.items())]
    return {"periods": labels, "subjects": subjects, "totals": [int(t) for t in totals], "cells": cells}


# ---------------------------------------------------------------------------
#  Provenance map
# ---------------------------------------------------------------------------

def _empty_provenance_map(reason: str, source_field: Optional[str] = None) -> Dict[str, Any]:
    return {
        "locations": [],
        "bounds": None,
        "meta": {
            "totalLocations": 0,
            "totalPublications": 0,
            "matchedPublications": 0,
            "maxCount": 0,
            "sourceField": source_field,
            "reason": reason,
        },
    }


def build_coordinate_lookup(index_rows: Optional[pd.DataFrame]) -> Dict[str, Dict[str, Any]]:
    """Normalized place title / alias → the geocoded ``Lieux`` record.

    Through ``iwac_utils.build_entity_index`` (places only), so a
    provenance label matches its authority exactly as a tag does in every
    other block — NFC, case and whitespace folded on both sides
    (``normalize_location_name``). Look a label up with that function.
    This used to lowercase and collapse whitespace without NFC, admitted
    authority placeholders, and let any type with a coordinate in.
    """
    if index_rows is None or index_rows.empty:
        return {}
    try:
        places, _, coords = build_entity_index(index_rows, types=["Lieux"])
    except RuntimeError:
        return {}

    lookup: Dict[str, Dict[str, Any]] = {}
    entries: Dict[int, Dict[str, Any]] = {}
    for key, info in places.items():
        o_id = info["o_id"]
        if o_id not in coords:
            continue
        entry = entries.get(o_id)
        if entry is None:
            lat, lng = coords[o_id]
            entry = entries[o_id] = {
                "name": info["title"],
                "lat": float(lat),
                "lng": float(lng),
                # A string, as the payload has always carried it.
                "o_id": str(o_id),
                "type": info["type"],
            }
        lookup[key] = entry
    return lookup


def compute_provenance_map(
    rows: pd.DataFrame,
    coord_lookup: Dict[str, Dict[str, Any]],
    source_field: Optional[str],
    publication_limit: int = PROVENANCE_PUBLICATION_LIMIT,
) -> Dict[str, Any]:
    if not source_field:
        return _empty_provenance_map("missing_provenance_field")
    if not coord_lookup:
        return _empty_provenance_map("missing_coordinate_lookup", source_field)

    aggregates: Dict[str, Dict[str, Any]] = {}
    total_with_provenance = 0
    matched_publications: set = set()
    unmatched: Counter = Counter()

    for fallback_index, row in rows.iterrows():
        places = _clean_unique_list(parse_pipe_separated(row.get(source_field)))
        if not places:
            continue

        total_with_provenance += 1
        ref_id = _reference_id(row, fallback_index)
        publication = _publication_record(row, fallback_index)
        ref_type = _ref_type(row)
        year = extract_year(row.get("pub_date"))
        matched_row = False

        for place in places:
            match = coord_lookup.get(normalize_location_name(place))
            if not match:
                unmatched[place] += 1
                continue

            matched_row = True
            key = match["name"]
            aggregate = aggregates.setdefault(key, {
                "name": match["name"],
                "lat": match["lat"],
                "lng": match["lng"],
                "o_id": match.get("o_id"),
                "_pub_ids": set(),
                "_types": Counter(),
                "_years": [],
                "publications": [],
            })
            if ref_id not in aggregate["_pub_ids"]:
                aggregate["_pub_ids"].add(ref_id)
                aggregate["_types"][ref_type] += 1
                if year is not None:
                    aggregate["_years"].append(year)
                if len(aggregate["publications"]) < publication_limit:
                    aggregate["publications"].append(publication)

        if matched_row:
            matched_publications.add(ref_id)

    if not aggregates:
        result = _empty_provenance_map("no_matching_coordinates", source_field)
        result["meta"]["totalPublications"] = int(total_with_provenance)
        result["meta"]["unmatchedLocations"] = [
            {"name": name, "count": int(count)}
            for name, count in unmatched.most_common(20)
        ]
        return result

    locations: List[Dict[str, Any]] = []
    for aggregate in aggregates.values():
        years = aggregate["_years"]
        location: Dict[str, Any] = {
            "name": aggregate["name"],
            "lat": aggregate["lat"],
            "lng": aggregate["lng"],
            "count": int(len(aggregate["_pub_ids"])),
            "types": [
                {"name": name, "count": int(count)}
                for name, count in aggregate["_types"].most_common()
            ],
            "publications": aggregate["publications"],
        }
        if aggregate.get("o_id"):
            location["o_id"] = aggregate["o_id"]
        if years:
            location["earliestYear"] = int(min(years))
            location["latestYear"] = int(max(years))
        locations.append(location)

    locations.sort(key=lambda item: (-item["count"], item["name"]))
    max_count = max(location["count"] for location in locations)
    for location in locations:
        location["countNorm"] = round(location["count"] / max_count, 4) if max_count else 0

    bounds = {
        "north": max(location["lat"] for location in locations),
        "south": min(location["lat"] for location in locations),
        "east": max(location["lng"] for location in locations),
        "west": min(location["lng"] for location in locations),
    }

    return {
        "locations": locations,
        "bounds": bounds,
        "meta": {
            "totalLocations": int(len(locations)),
            "totalPublications": int(total_with_provenance),
            "matchedPublications": int(len(matched_publications)),
            "maxCount": int(max_count),
            "sourceField": source_field,
            "unmatchedLocations": [
                {"name": name, "count": int(count)}
                for name, count in unmatched.most_common(20)
            ],
        },
    }


# ---------------------------------------------------------------------------
#  Subject co-occurrence network
# ---------------------------------------------------------------------------

def compute_subject_cooccurrence(rows: pd.DataFrame, min_weight: int) -> Dict[str, Any]:
    subject_counts: Counter = Counter()
    edge_weights: Dict[Tuple[str, str], int] = defaultdict(int)
    edge_refs: Dict[Tuple[str, str], List[str]] = defaultdict(list)

    for fallback_index, row in rows.iterrows():
        subjects = _clean_unique_list(parse_pipe_separated(row.get("subject")))
        if not subjects:
            continue

        ref_id = _reference_id(row, fallback_index)
        for subject in subjects:
            subject_counts[subject] += 1

        for source, target in combinations(sorted(subjects), 2):
            key = (source, target)
            edge_weights[key] += 1
            if len(edge_refs[key]) < 100:
                edge_refs[key].append(ref_id)

    degree: Counter = Counter()
    strength: Counter = Counter()
    filtered_edges = {
        key: weight
        for key, weight in edge_weights.items()
        if weight >= min_weight
    }
    for (source, target), weight in filtered_edges.items():
        degree[source] += 1
        degree[target] += 1
        strength[source] += weight
        strength[target] += weight

    participating_subjects = set(degree)
    sorted_subjects = sorted(
        participating_subjects,
        key=lambda subject: (-strength[subject], -subject_counts[subject], subject),
    )
    id_by_subject = {subject: _subject_id(subject) for subject in sorted_subjects}

    nodes = [
        {
            "id": id_by_subject[subject],
            "type": "subject",
            "label": subject,
            "name": subject,
            "count": int(subject_counts[subject]),
            "value": int(subject_counts[subject]),
            "degree": int(degree[subject]),
            "strength": int(strength[subject]),
            "labelPriority": int(index),
        }
        for index, subject in enumerate(sorted_subjects)
    ]

    edges = [
        {
            "source": id_by_subject[source],
            "target": id_by_subject[target],
            "sourceLabel": source,
            "targetLabel": target,
            "type": "subject-subject",
            "weight": int(weight),
            "referenceIds": edge_refs[(source, target)],
        }
        for (source, target), weight in filtered_edges.items()
        if source in id_by_subject and target in id_by_subject
    ]
    edges.sort(key=lambda edge: (-edge["weight"], edge["sourceLabel"], edge["targetLabel"]))

    return {
        "nodes": nodes,
        "edges": edges,
        "meta": {
            "totalSubjects": int(len(subject_counts)),
            "totalNodes": int(len(nodes)),
            "totalEdges": int(len(edges)),
            "minWeight": int(min_weight),
            "maxWeight": int(max(filtered_edges.values()) if filtered_edges else 0),
        },
    }


# ---------------------------------------------------------------------------
#  Author collaboration network
# ---------------------------------------------------------------------------

#: Hard ceiling on the collaboration graph's node count.
#:
#: ``min_degree`` bounds how *connected* a node must be, not how many nodes
#: survive — a denser dataset raises every degree and keeps MORE of them. The
#: front end draws this graph with ``layoutAnimation: false``, which runs the
#: whole force simulation once, SYNCHRONOUSLY, on the main thread, so an
#: unbounded node count is an unbounded freeze on the reader's browser.
#: Nodes are already ordered by record count, so the cut keeps the most
#: prolific authors and the payload says how many it dropped.
MAX_COLLABORATION_NODES = 400


def compute_author_collaborations(
    rows: pd.DataFrame,
    min_degree: int,
    max_nodes: int = MAX_COLLABORATION_NODES,
) -> Dict[str, Any]:
    """Build a co-authorship + author-editor graph.

    Two edge types:
      - ``coauthor``   between every pair of authors that appear in the
                       same ``author`` field (pipe-separated)
      - ``author_editor`` between every author and every editor that
                       appear together on the same record (when the
                       record has both ``author`` and ``editor``)

    Edges are merged across records: weight = number of co-occurring
    references, with a per-edge ``types`` set so a single pair that
    collaborates as both co-authors and as author/editor surfaces the
    dual relationship.

    To keep the graph readable we drop nodes whose total degree (number
    of distinct collaborators) is strictly below ``min_degree``.

    Returned shape (consumed by a new C.collaborationNetwork panel in
    chart-options.js):

        {
            "nodes": [
                { "id": str, "name": str, "value": int, "kind": "author" }
            ],
            "edges": [
                { "source": str, "target": str, "weight": int,
                  "type": "coauthor" | "author_editor" | "both" }
            ]
        }
    """
    # Use a tuple key (sorted pair) so we don't duplicate (a,b)/(b,a).
    edge_weights: Dict[Tuple[str, str], int] = defaultdict(int)
    edge_types: Dict[Tuple[str, str], set] = defaultdict(set)
    node_records: Counter = Counter()  # count of references each person appears on

    for _, row in rows.iterrows():
        authors = clean_values(parse_pipe_separated(row.get("author")))
        editors = clean_values(parse_pipe_separated(row.get("editor")))

        # One reference counts once per person and once per pair: a person
        # who is both author and editor of a row, or a pair who are both
        # co-authors and author/editor on it, would otherwise be counted
        # twice, and the chart sizes, ranks and labels by these counts.
        for person in set(authors) | set(editors):
            node_records[person] += 1

        row_types: Dict[Tuple[str, str], set] = defaultdict(set)
        # Co-author pairs (i < j to keep edges undirected).
        for a, b in combinations(sorted(set(authors)), 2):
            row_types[(a, b)].add("coauthor")

        # Author-editor pairs — every author × every editor on the same row.
        # Skip self-loops where the same person is both author and editor.
        for a in set(authors):
            for e in set(editors):
                if a == e:
                    continue
                row_types[tuple(sorted((a, e)))].add("author_editor")

        for key, types in row_types.items():
            edge_weights[key] += 1
            edge_types[key] |= types

    # Degree-based pruning — drop low-connectivity nodes after edges are
    # built so we don't accidentally orphan their collaborators.
    degree: Counter = Counter()
    for (a, b) in edge_weights:
        degree[a] += 1
        degree[b] += 1
    keep = {n for n, d in degree.items() if d >= min_degree}

    # `keep` is a set, whose order follows the string hash seed: with only
    # the record count as the key, ties kept that order, so three runs under
    # three PYTHONHASHSEEDs published three different capped node sets.
    # Degree, then the name, break the ties (V-16).
    ranked = sorted(keep, key=lambda n: (-node_records.get(n, 0), -degree[n], n))
    dropped = 0
    if max_nodes and len(ranked) > max_nodes:
        dropped = len(ranked) - max_nodes
        logging.getLogger(__name__).info(
            "Collaboration network: %d nodes over the %d cap, keeping the most "
            "prolific (the front end lays this graph out synchronously)",
            dropped, max_nodes,
        )
        ranked = ranked[:max_nodes]
    keep = set(ranked)

    nodes = [
        {
            "id":    name,
            "name":  name,
            "value": int(node_records.get(name, 0)),
            "kind":  "author",
        }
        for name in ranked
    ]
    edges = []
    for (a, b), weight in edge_weights.items():
        if a not in keep or b not in keep:
            continue
        types = edge_types[(a, b)]
        if "coauthor" in types and "author_editor" in types:
            edge_type = "both"
        elif "coauthor" in types:
            edge_type = "coauthor"
        else:
            edge_type = "author_editor"
        edges.append({
            "source": a,
            "target": b,
            "weight": int(weight),
            "type":   edge_type,
        })

    edges.sort(key=lambda e: (-e["weight"], e["source"], e["target"]))

    return {"nodes": nodes, "edges": edges, "dropped_nodes": int(dropped)}


# ---------------------------------------------------------------------------
#  Top-level builder
# ---------------------------------------------------------------------------

def build_references_overview(
    repo_id: str,
    token: Optional[str],
    top_n_authors: int,
    top_n_subjects: int,
    top_n_publishers: int,
    top_n_languages: int,
    top_n_countries: int,
    top_n_types: int,
    network_min_degree: int,
    subject_network_min_weight: int,
    topic_items: int = TOPIC_ITEMS_PER_TOPIC,
    landscape_n_neighbors: int = DEFAULT_LANDSCAPE_N_NEIGHBORS,
    landscape_min_dist: float = DEFAULT_LANDSCAPE_MIN_DIST,
    landscape: bool = True,
    top_n_lifelines: int = TOP_N_LIFELINES,
    top_n_subject_trends: int = TOP_N_SUBJECT_TRENDS,
) -> Dict[str, Any]:
    logger = logging.getLogger(__name__)
    logger.info("Loading IWAC references subset from %s", repo_id)

    df = load_dataset_safe(SUBSET, repo_id=repo_id, token=token)
    if df is None or df.empty:
        raise RuntimeError("Failed to load references subset — aborting")

    if "country" in df.columns:
        df["country"] = df["country"].apply(canonicalize_country_field)

    logger.info("  %d reference rows loaded", len(df))

    summary = compute_summary(df)
    timeline = compute_timeline(df)
    types = compute_type_distribution(df, top_n_types)
    languages = top_n_pipe(df, "language", top_n_languages)
    countries = top_n_pipe(df, "country", top_n_countries)
    authors = top_n_pipe(df, "author", top_n_authors)
    publishers = compute_publisher_rankings(df, top_n_publishers)
    venues = compute_venues(df, top_n_publishers)
    subjects = top_n_pipe(df, "subject", top_n_subjects)
    language_timeline = compute_language_timeline(df)
    author_lifelines = compute_author_lifelines(df, top_n_lifelines)
    subject_trends = compute_subject_trends(df, top_n_subject_trends)

    fulltext = compute_fulltext_coverage(df)
    logger.info(
        "  full text: %d/%d with OCR, %d with embeddings, %d with a topic, "
        "%d public on islam.zmo.de",
        fulltext["with_ocr"], fulltext["total"], fulltext["with_embedding"],
        fulltext["with_topic"], fulltext["public_content"],
    )

    topics = compute_topics(df, items_per_topic=topic_items)
    for model in topics["models"]:
        logger.info(
            "  LDA model '%s' (%s): %d topics over %d references",
            model["model"], model["language"] or "language unknown",
            model["n_topics"], model["n_docs"],
        )

    if landscape:
        semantic_landscape = compute_semantic_landscape(
            df,
            n_neighbors=landscape_n_neighbors,
            min_dist=landscape_min_dist,
            max_title_len=LANDSCAPE_TITLE_LEN,
        )
    else:
        semantic_landscape = _empty_landscape("disabled", 0, int(len(df)))
    logger.info(
        "  semantic landscape: %d/%d references projected%s",
        semantic_landscape["meta"]["embedded"],
        semantic_landscape["meta"]["total"],
        f" ({semantic_landscape['meta']['reason']})"
        if semantic_landscape["meta"]["reason"] else "",
    )

    provenance_field = next((field for field in PROVENANCE_COLUMNS if field in df.columns), None)
    coord_lookup: Dict[str, Dict[str, Any]] = {}
    if provenance_field:
        logger.info("Loading IWAC index subset for provenance geocoding")
        index_df = load_dataset_safe("index", repo_id=repo_id, token=token)
        coord_lookup = build_coordinate_lookup(index_df)
        logger.info("  %d geocoded authority labels available", len(coord_lookup))
    else:
        logger.info("No provenance field found in references subset; provenance map will use empty-state contract")
    provenance_map = compute_provenance_map(df, coord_lookup, provenance_field)

    logger.info(
        "Building subject co-occurrence graph (min_weight=%d)",
        subject_network_min_weight,
    )
    subject_cooccurrence = compute_subject_cooccurrence(
        df,
        min_weight=subject_network_min_weight,
    )
    logger.info(
        "  subject graph: %d nodes, %d edges",
        len(subject_cooccurrence["nodes"]),
        len(subject_cooccurrence["edges"]),
    )

    logger.info("Building author collaboration network (min_degree=%d)", network_min_degree)
    collaborations = compute_author_collaborations(df, min_degree=network_min_degree)
    logger.info(
        "  graph: %d nodes, %d edges",
        len(collaborations["nodes"]),
        len(collaborations["edges"]),
    )

    metadata = create_metadata_block(
        total_records=summary["total"],
        data_source=repo_id,
        script="generate_references_overview.py",
        script_version="0.5.0",
    )

    return {
        "metadata":              metadata,
        "summary":               summary,
        "timeline":              timeline,
        "types":                 types,
        "languages":             languages,
        "countries":             countries,
        "authors":               authors,
        "publishers":            publishers,
        "venues":                venues,
        "subjects":              subjects,
        "language_timeline":     language_timeline,
        "author_lifelines":      author_lifelines,
        "subject_trends":        subject_trends,
        "fulltext":              fulltext,
        "topics":                topics,
        "semantic_landscape":     semantic_landscape,
        "provenance_map":         provenance_map,
        "subject_cooccurrence":   subject_cooccurrence,
        "author_collaborations": collaborations,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    add_standard_args(parser, minify_default=True)
    parser.add_argument(
        "--output",
        default="asset/data/references-overview.json",
        help="Output JSON path, relative to the module root",
    )
    parser.add_argument("--top-n-authors",   type=int, default=TOP_N_AUTHORS)
    parser.add_argument("--top-n-subjects",  type=int, default=TOP_N_SUBJECTS)
    parser.add_argument("--top-n-publishers", type=int, default=TOP_N_PUBLISHERS)
    parser.add_argument("--top-n-languages", type=int, default=TOP_N_LANGUAGES)
    parser.add_argument("--top-n-countries", type=int, default=TOP_N_COUNTRIES)
    parser.add_argument("--top-n-types",     type=int, default=TOP_N_TYPES)
    parser.add_argument(
        "--network-min-degree", type=int, default=DEFAULT_NETWORK_MIN_DEGREE,
        help="Drop authors whose total collaborators are below this number",
    )
    parser.add_argument(
        "--subject-network-min-weight",
        type=int,
        default=DEFAULT_SUBJECT_NETWORK_MIN_WEIGHT,
        help="Drop subject co-occurrence edges below this weight",
    )
    parser.add_argument(
        "--topic-items", type=int, default=TOPIC_ITEMS_PER_TOPIC,
        help="Representative references kept per LDA topic (default: %(default)s)",
    )
    parser.add_argument(
        "--landscape-n-neighbors", type=int, default=DEFAULT_LANDSCAPE_N_NEIGHBORS,
        help="UMAP n_neighbors for the semantic landscape (default: %(default)s)",
    )
    parser.add_argument(
        "--landscape-min-dist", type=float, default=DEFAULT_LANDSCAPE_MIN_DIST,
        help="UMAP min_dist for the semantic landscape (default: %(default)s)",
    )
    parser.add_argument(
        "--landscape", action=argparse.BooleanOptionalAction, default=True,
        help="Compute the semantic landscape projection (default: %(default)s). "
             "--no-landscape skips the UMAP pass, which dominates runtime.",
    )
    args = parse_standard_args(parser)

    repo_id = args.repo
    token = os.getenv("HF_TOKEN")

    payload = build_references_overview(
        repo_id=repo_id,
        token=token,
        top_n_authors=args.top_n_authors,
        top_n_subjects=args.top_n_subjects,
        top_n_publishers=args.top_n_publishers,
        top_n_languages=args.top_n_languages,
        top_n_countries=args.top_n_countries,
        top_n_types=args.top_n_types,
        network_min_degree=args.network_min_degree,
        subject_network_min_weight=args.subject_network_min_weight,
        topic_items=args.topic_items,
        landscape_n_neighbors=args.landscape_n_neighbors,
        landscape_min_dist=args.landscape_min_dist,
        landscape=args.landscape,
    )

    output_path = Path(args.output)
    save_json(payload, output_path, minify=args.minify)
    logging.getLogger(__name__).info("Wrote %s", output_path)


if __name__ == "__main__":
    main()
