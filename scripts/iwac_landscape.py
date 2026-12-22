"""The 2-D UMAP map of one subset's embeddings, as the landscape blocks read it.

``generate_semantic_landscape.py`` (articles) and
``generate_periodicals_landscape.py`` (publications) were two copies of this
file apart from the subset, the vector column and the topic facet. The
references landscape and the laïcité map share the recipe but not the rows,
so they keep their own.
"""
from __future__ import annotations

import argparse
import logging
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from iwac_embeddings import EMBEDDING_COLUMNS, coerce_embedding
from iwac_utils import (
    add_standard_args,
    canonicalize_country_field,
    clean_str,
    create_metadata_block,
    extract_year,
    iter_records,
    lda_topic_id,
    load_dataset_safe,
    parse_standard_args,
    save_json,
)

DEFAULT_TITLE_LEN = 60


def landscape_parser(description: Optional[str], output: str) -> argparse.ArgumentParser:
    """The options both generators take."""
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--output", default=output,
                        help="Output JSON path, relative to the module root")
    add_standard_args(parser, minify_default=True)
    parser.add_argument("--n-neighbors", type=int, default=15,
                        help="UMAP n_neighbors (default: %(default)s)")
    parser.add_argument("--min-dist", type=float, default=0.1,
                        help="UMAP min_dist (default: %(default)s)")
    parser.add_argument("--max-title-len", type=int, default=DEFAULT_TITLE_LEN,
                        help="Tooltip title truncation (default: %(default)s)")
    return parser


def _topic_facet(rows: List[Dict[str, Any]], top: int):
    """The legend's topics, most used first, and each row's index in them."""
    counts = Counter(r["topic_id"] for r in rows if r["topic_id"] is not None)
    kept = [t for t, _ in counts.most_common(top)]
    labels: Dict[int, str] = {}
    for r in rows:
        if r["topic_id"] in kept:
            labels.setdefault(r["topic_id"], r["topic_label"] or f"Topic {r['topic_id']}")
    index = {t: i for i, t in enumerate(kept)}
    return ([{"id": t, "label": labels[t]} for t in kept],
            [index.get(r["topic_id"], -1) for r in rows])


def run_landscape(parser: argparse.ArgumentParser, subset: str, log_name: str,
                  topics: bool = False) -> int:
    """Project ``subset``'s vectors and write the columnar bundle.

    Args:
        parser: From :func:`landscape_parser`; with ``topics`` it must also
            define ``--top-topics``.
        subset: Also names the vector, through ``EMBEDDING_COLUMNS``.
        topics: Emit the topic facet (articles only, see the periodicals
            generator for why). Without it the bundle records which vector
            placed the points.
    """
    args = parse_standard_args(parser)
    logger = logging.getLogger(log_name)

    # Imported here so `--help` works without the dependency installed.
    try:
        import umap  # type: ignore
    except ImportError:
        logger.error("umap-learn is not installed — pip install umap-learn")
        return 2

    embedding = EMBEDDING_COLUMNS[subset]
    df = load_dataset_safe(subset, repo_id=args.repo)
    if df is None or df.empty:
        raise RuntimeError(f"{subset} subset returned empty — aborting")
    missing = [c for c in ("o:id", embedding) if c not in df.columns]
    if missing:
        raise RuntimeError(f"{subset} subset missing {' and '.join(missing)}")

    vectors: List[np.ndarray] = []
    rows: List[Dict[str, Any]] = []
    for row in iter_records(df):
        vec = coerce_embedding(row.get(embedding))
        if vec is None or (vectors and len(vec) != len(vectors[0])):
            continue
        try:
            o_id = int(row.get("o:id"))
        except (TypeError, ValueError):
            continue
        title = clean_str(row.get("title"))
        if len(title) > args.max_title_len:
            title = title[: args.max_title_len - 1].rstrip() + "…"
        vectors.append(vec)
        rows.append({
            "o_id": o_id,
            "title": title,
            "country": canonicalize_country_field(clean_str(row.get("country"))),
            "year": extract_year(clean_str(row.get("pub_date"))),
            "topic_id": lda_topic_id(row.get("lda_topic_id")) if topics else None,
            "topic_label": clean_str(row.get("lda_topic_label")) if topics else "",
        })
    if not vectors:
        raise RuntimeError("no usable embeddings found")
    dropped = len(df) - len(rows)
    logger.info("%d of %d %s have a vector", len(rows), len(df), subset)

    # Normalised in float32 on purpose (iwac_embeddings' module docstring).
    X = np.vstack(vectors)
    norms = np.linalg.norm(X, axis=1, keepdims=True)
    X = X / np.where(norms == 0.0, 1.0, norms)

    settings = {"n_neighbors": args.n_neighbors, "min_dist": args.min_dist,
                "metric": "cosine", "random_state": 42}
    logger.info("Running UMAP %s...", settings)
    coords = umap.UMAP(n_components=2, verbose=args.verbose, **settings).fit_transform(X)

    countries = sorted({r["country"] for r in rows if r["country"]}, key=str.lower)
    country_index = {name: i for i, name in enumerate(countries)}
    points: Dict[str, List[Any]] = {
        "o_id": [r["o_id"] for r in rows],
        "x": [round(float(x), 2) for x in coords[:, 0]],
        "y": [round(float(y), 2) for y in coords[:, 1]],
        "title": [r["title"] for r in rows],
        "country": [country_index.get(r["country"], -1) for r in rows],
        "year": [r["year"] for r in rows],
    }
    payload: Dict[str, Any] = {
        "metadata": create_metadata_block(
            total_records=len(rows),
            dropped_no_embedding=dropped,
            **({} if topics else {"embedding": embedding}),
            umap=settings,
        ),
        "countries": countries,
    }
    if topics:
        payload["topics"], points["topic"] = _topic_facet(rows, args.top_topics)
    payload["points"] = points

    output_path = Path(args.output)
    if not output_path.is_absolute():
        output_path = Path(__file__).resolve().parent.parent / output_path
    save_json(payload, output_path, minify=args.minify)
    logger.info("Landscape written to %s", output_path)
    return 0
