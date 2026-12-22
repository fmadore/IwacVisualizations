"""Generate the Periodicals Semantic Landscape bundle — a 2-D UMAP
projection of every Islamic-periodical issue's
``embedding_tableOfContents`` (768-dim ``google/embeddinggemma-2``
vectors since 2026-10-13; the coordinates are refit from them on every
run, never carried over from the Gemini-era projection). This is the
``publications``-subset counterpart to the article ``semantic-landscape``:
nearby points are issues whose table of contents is semantically similar,
so clusters read as thematic neighbourhoods of the periodical corpus.

Output: ``asset/data/periodicals-landscape.json`` (one columnar bundle):

    {
      "metadata":  {...},
      "countries": ["Bénin", ...],            # palette/legend order
      "points": {
        "o_id":    [...],                     # Omeka item ids (ints)
        "x":       [...], "y": [...],         # UMAP coords, 2 decimals
        "title":   [...],                     # truncated for tooltips
        "country": [...],                     # index into `countries`
        "year":    [...]                      # int or null
      }
    }

Unlike the article landscape there is **no** topic facet, so points are
coloured by country or decade only. The ``publications`` subset does carry
LDA topics (``lda_topic_topk``, read by generate_periodicals_overview.py),
but they are fitted on the issues' OCR text while this map is placed by
their table of contents, and this generator does not read them. The bundle
deliberately omits a ``topics`` key; the shared ``semantic-landscape.js``
orchestrator degrades to the country/decade facets when it is absent.

The projection uses UMAP with a cosine metric (semantic embeddings →
angular distance) and a fixed ``random_state`` so regenerations are
reproducible. ~1.5k × 768 projects in well under a minute on CPU.

Issues without a usable embedding are dropped (they have no position in
the landscape); the count is logged and recorded in metadata.

Usage
-----
    python scripts/generate_periodicals_landscape.py --minify
    python scripts/generate_periodicals_landscape.py --n-neighbors 30 -v
"""
from __future__ import annotations

from iwac_landscape import landscape_parser, run_landscape


def main() -> int:
    parser = landscape_parser(__doc__, "asset/data/periodicals-landscape.json")
    return run_landscape(parser, "publications", "generate_periodicals_landscape")


if __name__ == "__main__":
    raise SystemExit(main())
