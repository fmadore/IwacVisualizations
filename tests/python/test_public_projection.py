"""The loader's public projection (issue #55).

Every generator reads the private mirror and publishes world-readable JSON,
so ``load_dataset_safe`` drops non-public rows and blanks the cells a row's
``private_fields`` names, once, for all of them. These tests drive the real
loader with a synthetic subset: one non-public row, one private field.
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import iwac_frames  # noqa: E402
import iwac_utils  # noqa: E402
import validate_data as validation  # noqa: E402


def _subset() -> pd.DataFrame:
    return pd.DataFrame({
        "o:id": ["1", "2", "3"],
        "title": ["Public", "Titre privé", "Hidden item"],
        "thumbnail": ["https://x/1.jpg", "https://x/2.jpg", "https://x/3.jpg"],
        "nb_mots": pd.array([10, 20, 30], dtype="Int64"),
        "OCR": ["texte un", "texte deux", "texte trois"],
        "OCR_is_public": [True, True, True],
        "item_is_public": [True, True, False],
        "private_fields": [np.array([]), np.array(["title", "nb_mots", "OCR"]), np.array([])],
    })


class _Split:
    def __init__(self, frame: pd.DataFrame):
        self.frame = frame
        self.column_names = list(frame.columns)

    def select_columns(self, columns):
        return _Split(self.frame[list(columns)])

    def to_pandas(self):
        return self.frame.copy()


class LoaderProjectionTests(unittest.TestCase):
    def setUp(self) -> None:
        dataset = {"train": _Split(_subset())}
        patcher = patch.object(iwac_utils, "_load_hf_dataset", return_value=dataset)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(iwac_utils.set_frame_store, iwac_utils.set_frame_store(None))

    def test_non_public_row_is_dropped_and_private_cells_blanked(self) -> None:
        df = iwac_utils.load_dataset_safe("articles")
        self.assertEqual(list(df["o:id"]), ["1", "2"])
        self.assertEqual(list(df["title"]), ["Public", ""])
        self.assertTrue(pd.isna(df["nb_mots"].iloc[1]))
        self.assertEqual(str(df["nb_mots"].dtype), "Int64")   # the dtype survives
        self.assertEqual(df["thumbnail"].iloc[1], "https://x/2.jpg")  # not named

    def test_labels_stay_row_positions_after_a_row_is_dropped(self) -> None:
        """Generators index embeddings and cells with the frame's labels, so a
        hidden row in the middle must not leave a gap in them."""
        hidden_first = _subset()
        hidden_first["item_is_public"] = [False, True, True]
        with patch.object(iwac_utils, "_load_hf_dataset",
                          return_value={"train": _Split(hidden_first)}):
            df = iwac_utils.load_dataset_safe("articles")
        self.assertEqual(list(df["o:id"]), ["2", "3"])
        self.assertEqual(list(df.index), [0, 1])

    def test_private_ocr_stays_for_aggregates_but_closes_the_gate(self) -> None:
        df = iwac_utils.load_dataset_safe("articles", columns=["o:id", "OCR", "OCR_is_public"])
        self.assertEqual(df["OCR"].iloc[1], "texte deux")
        self.assertEqual([iwac_utils.is_public_flag(v) for v in df["OCR_is_public"]], [True, False])

    def test_a_projection_reads_visibility_but_does_not_return_it(self) -> None:
        df = iwac_utils.load_dataset_safe("articles", columns=["title", "o:id"])
        self.assertEqual(list(df.columns), ["title", "o:id"])
        self.assertEqual(list(df["title"]), ["Public", ""])

    def test_a_strict_load_raises_on_an_absent_column(self) -> None:
        """A renamed column used to be a warning and an empty panel."""
        columns = ["o:id", "titre"]
        self.assertEqual(list(iwac_utils.load_dataset_safe("articles", columns=columns)), ["o:id"])
        self.addCleanup(iwac_utils.set_strict_loads, iwac_utils.set_strict_loads(True))
        with self.assertRaisesRegex(RuntimeError, "titre"):
            iwac_utils.load_dataset_safe("articles", columns=columns)
        self.assertEqual(
            list(iwac_utils.load_dataset_safe("articles", columns=columns, optional=["titre"])), ["o:id"])
        # The memo serves a narrow frame the same way.
        iwac_utils.set_frame_store(iwac_frames.FrameStore())
        with patch.object(iwac_utils, "dataset_revision", return_value="r1"), \
                self.assertRaisesRegex(RuntimeError, "titre"):
            iwac_utils.load_dataset_safe("articles", columns=columns)

    def test_raw_opt_out_keeps_everything(self) -> None:
        df = iwac_utils.load_dataset_safe("articles", raw=True)
        self.assertEqual(len(df), 3)
        self.assertEqual(df["title"].iloc[1], "Titre privé")

    def test_the_frame_store_serves_projected_frames(self) -> None:
        with patch.object(iwac_utils, "dataset_revision", return_value="sha"):
            iwac_utils.set_frame_store(iwac_frames.FrameStore())
            iwac_utils.load_dataset_safe("articles", columns=["o:id"])
            df = iwac_utils.load_dataset_safe("articles", columns=["o:id", "title"])
            raw = iwac_utils.load_dataset_safe("articles", raw=True)
        self.assertEqual(list(df["title"]), ["Public", ""])
        self.assertEqual(len(raw), 3)

    def test_frame_without_visibility_columns_passes_through(self) -> None:
        frame = pd.DataFrame({"o:id": ["1"], "title": ["t"]})
        out = iwac_utils.apply_public_projection(frame, "test-no-visibility")
        self.assertEqual(list(out["title"]), ["t"])

    def test_null_item_flag_fails_closed(self) -> None:
        frame = pd.DataFrame({"o:id": ["1", "2"], "item_is_public": [True, None],
                              "private_fields": [None, None]})
        self.assertEqual(list(iwac_utils.apply_public_projection(frame)["o:id"]), ["1"])


class PrivacyIndexTests(unittest.TestCase):
    """The validator's generic pass: no non-public id, no private string."""

    def setUp(self) -> None:
        self.privacy = validation.build_privacy_index({"articles": _subset()})

    def test_index_holds_the_hidden_row_and_the_private_cell(self) -> None:
        self.assertIn("3", self.privacy["hidden_ids"])
        self.assertIn("Titre privé", self.privacy["private_strings"])
        # OCR is a content column: aggregate use is accepted, so it is not
        # listed (its verbatim use has its own OCR_is_public checks).
        self.assertNotIn("texte deux", self.privacy["private_strings"])

    def test_scan_finds_leaks(self) -> None:
        payload = {"items": [{"o_id": 3, "title": "Hidden item"},
                             {"o_id": 2, "title": "Titre privé"},
                             {"o_id": 1, "title": "Public"}]}
        errors = validation.scan_privacy("x.json", payload, self.privacy)
        self.assertTrue(any("Titre privé" in e for e in errors), errors)
        self.assertTrue(any("non-public item 3" in e for e in errors), errors)

    def test_clean_payload_passes(self) -> None:
        payload = {"items": [{"o_id": 1, "title": "Public", "count": 3}]}
        self.assertEqual(validation.scan_privacy("x.json", payload, self.privacy), [])


if __name__ == "__main__":
    unittest.main()
