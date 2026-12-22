"""What the scary-terms families count, and what they must not."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import generate_scary_terms as scary  # noqa: E402

PATTERNS = scary._compile_patterns(scary.SCARY_TERMS)


def count(family: str, text: str) -> int:
    return scary.count_family_occurrences(text, PATTERNS[family])


class FamilyMatchTests(unittest.TestCase):
    def test_radical_counts_beside_a_curated_noun(self) -> None:
        for text in (
            "le cause de islam radical mais",
            "un prédicateur radical à maiduguri",
            "des prédicateurs radicaux",
            "les imams radicaux",
            "un courant islamiste radical",
            "la mouvance islamique radicale",
            "des cellules radicales dormantes",
            "une musulmane radicale",
            "le groupe radical tel que boko haram",
            "du radical islamiste",
            "les discours radicaux",
        ):
            self.assertEqual(count("radicalisation", text), 1, text)

    def test_ordinary_radical_is_not_counted(self) -> None:
        for text in (
            "un changement radical de mentalité",
            "une solution radicale",
            "face à opposition radical de le syrie",
            "l'opposition radicale",
            "prise de position radical",
            "modifier radicalement le rapport",
            "un islam qui refuse tout changement radical",
        ):
            self.assertEqual(count("radicalisation", text), 0, text)

    def test_unambiguous_forms_still_count_once_each(self) -> None:
        self.assertEqual(count("radicalisation", "la radicalisation et le radicalisme"), 2)
        self.assertEqual(count("radicalisation", "islam radical, islam radical"), 2)

    def test_extreme_is_not_extremism(self) -> None:
        self.assertEqual(count("extrémisme", "à l'extrême nord, dans une extrême pauvreté"), 0)
        self.assertEqual(count("extrémisme", "l'extrémisme et les extrémistes"), 2)


if __name__ == "__main__":
    unittest.main()
