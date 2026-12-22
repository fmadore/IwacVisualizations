"""Generate the Semantic Landscape bundle — a 2-D UMAP projection of
every article's ``embedding_OCR`` (768-dim ``google/embeddinggemma-2``
vectors since 2026-10-13), the "map of everything" for the IWAC press
corpus. The projection is refit from the current vectors on every run;
coordinates from the Gemini-era vectors must never be mixed with them.

Output: ``asset/data/semantic-landscape.json`` (one bundle, columnar to
keep 12k points compact):

    {
      "metadata":  {...},
      "countries": ["Bénin", ...],            # palette/legend order
      "topics":    [{"id": 4, "label": "..."}, ...],  # top-N + Other
      "points": {
        "o_id":    [...],                     # Omeka item ids (ints)
        "x":       [...], "y": [...],         # UMAP coords, 2 decimals
        "title":   [...],                     # truncated for tooltips
        "country": [...],                     # index into `countries`
        "year":    [...],                     # int or null
        "topic":   [...]                      # index into `topics`,
                                              #   -1 = outlier/other
      }
    }

The projection is computed with UMAP (cosine metric — the vectors are
semantic embeddings, so angular distance is the meaningful one) with a
fixed ``random_state`` so regenerations are reproducible. CPU-only is
fine: ~12k × 768 takes a couple of minutes.

Articles without a usable embedding are dropped (they have no position
in the landscape); the count is logged and recorded in metadata.

Usage
-----
    python scripts/generate_semantic_landscape.py --minify
    python scripts/generate_semantic_landscape.py --n-neighbors 30 -v
"""
from __future__ import annotations

from iwac_landscape import landscape_parser, run_landscape

# Top-N LDA topics get their own legend entry / colour; the long tail
# plus the -1 outliers fold into "Other" so the topic facet stays
# readable (30 topic colours is a legend nobody can use).
DEFAULT_TOP_TOPICS = 12


def main() -> int:
    parser = landscape_parser(__doc__, "asset/data/semantic-landscape.json")
    parser.add_argument("--top-topics", type=int, default=DEFAULT_TOP_TOPICS,
                        help="Topics with their own legend entry (default: %(default)s)")
    return run_landscape(parser, "articles", "generate_semantic_landscape", topics=True)


if __name__ == "__main__":
    raise SystemExit(main())
