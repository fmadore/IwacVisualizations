"""Bundles that cut a list short must still count what they cut.

Compare newspapers showed "not in the other corpus" for a tag that sat below
its top list, and the reprint network was drawn from a capped pair table.
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import generate_compare_newspapers as compare  # noqa: E402
import generate_reprints as reprints  # noqa: E402
import iwac_utils  # noqa: E402


class Store:
    def __init__(self, frames):
        self.frames = frames

    def get(self, name, **_kwargs):
        frame = self.frames.get(name)
        return None if frame is None else frame.copy()


def run(test: unittest.TestCase, frames, action) -> Path:
    tmp = tempfile.TemporaryDirectory()
    test.addCleanup(tmp.cleanup)
    test.addCleanup(iwac_utils.set_frame_store, iwac_utils.set_frame_store(Store(frames)))
    action(Path(tmp.name))
    return Path(tmp.name)


class SharedCountTests(unittest.TestCase):
    def test_a_tag_below_one_top_list_keeps_its_count(self) -> None:
        rows = [("A", "Islam")] * 5 + [("A", "Hadj")] * 2 + [("A", "Rare")] \
            + [("B", "Hadj")] * 4 + [("B", "Islam")] * 1
        articles = pd.DataFrame([
            {"o:id": i, "newspaper": paper, "country": "Bénin", "pub_date": "2001-01-01",
             "subject": subject, "spatial": "Cotonou" if paper == "A" else ""}
            for i, (paper, subject) in enumerate(rows)
        ])
        index = pd.DataFrame([{"o:id": 1, "Titre": "Islam", "Type": "Sujets"}])
        out = run(self, {"articles": articles, "index": index}, lambda tmp: compare.build_all(
            "repo", None, tmp, top_n=1, top_words=5, min_count=2, min_wordcloud_freq=1,
            year_min=1900, year_max=2100, minify=True))
        a, b = (json.loads((out / "articles" / f"newspaper-{n}.json").read_text("utf-8")) for n in "ab")
        self.assertEqual([s["name"] for s in a["subjects"]], ["Islam"])
        self.assertEqual([s["name"] for s in b["subjects"]], ["Hadj"])
        self.assertEqual(a["subject_counts"], {"Hadj": 2, "Islam": 5})
        self.assertEqual(b["subject_counts"], {"Hadj": 4, "Islam": 1})
        # "Rare" tops no list, so no corpus carries it; zero counts are absent.
        self.assertEqual((a["place_counts"], b["place_counts"]), ({"Cotonou": 8}, {}))


class ReprintCapTests(unittest.TestCase):
    def test_the_cap_cuts_the_table_and_nothing_else(self) -> None:
        text = "le conseil supérieur de la communauté appelle au calme avant la fête"
        angle = np.arccos(0.95)        # a lexical-only pair: below 0.97, same words
        vectors = [np.array([1.0, 0, 0, 0]), np.array([1.0, 0, 0, 0]),
                   np.array([0, 0, 1.0, 0]), np.array([0, 0, np.cos(angle), np.sin(angle)])]
        articles = pd.DataFrame({
            "o:id": [1, 2, 3, 4],
            "title": list("abcd"),
            "newspaper": ["P1", "P2", "P3", "P4"],
            "country": ["Bénin", "Togo", "Niger", "Niger"],
            "pub_date": ["2001-01-01", "2001-01-03", "2002-01-01", "2002-01-11"],
            "OCR": [text] * 4,
            "embedding_OCR": vectors,
        })
        out = run(self, {"articles": articles}, lambda tmp: reprints.generate(
            "repo", tmp, threshold=0.97, scan_threshold=0.91, min_jaccard=0.45,
            max_pairs=1, minify=True))
        data = json.loads((out / "press-reprints.json").read_text("utf-8"))
        self.assertEqual((len(data["pairs"]), data["truncated"]), (1, True))
        stats = data["stats"]
        self.assertEqual((stats["pairs_found"], stats["pairs_semantic"], stats["pairs_lexical"]), (2, 1, 1))
        self.assertEqual((stats["published_pairs"], stats["newspapers_involved"], stats["median_day_gap"]),
                         (1, 4, 10))
        self.assertEqual(data["links"], [["P1", "P2", 1], ["P3", "P4", 1]])
        self.assertEqual(len(data["newspapers"]), 4)


if __name__ == "__main__":
    unittest.main()
