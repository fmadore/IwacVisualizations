"""Country-level place tags stay out of the administrative map."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import generate_audiovisual_overview as audiovisual  # noqa: E402
import generate_spatial_exploration as spatial  # noqa: E402
import iwac_utils  # noqa: E402

TOGO = spatial.FOCUS_COUNTRIES.index("Togo")
LOCATIONS = [
    [1, "Togo", 8.62, 0.82, 300, TOGO],      # the centre point, in Sotouboua
    [2, "Lomé", 6.13, 1.22, 40, TOGO],
    [3, "Paris", 48.85, 2.35, 9, -1],
]


class CountryLevelTests(unittest.TestCase):
    def test_a_country_tag_does_not_land_in_the_unit_at_its_centre(self) -> None:
        focus = spatial.build_country_focus(LOCATIONS, ROOT / "scripts/geo/admin-boundaries")
        units = focus["counts"]["Togo"]["prefectures"]
        self.assertEqual(units["countsMentions"], {"Lome Commune": 40})
        self.assertEqual((units["matchedLocations"], units["total"]), (1, 40))

    def test_country_tags_are_stated_apart(self) -> None:
        self.assertEqual(spatial.build_country_level(LOCATIONS), {"Togo": 300})


class EmptySubsetTests(unittest.TestCase):
    def test_no_audiovisual_rows_fail_the_generator(self) -> None:
        """It used to write a bundle with an empty summary and exit 0."""
        class Store:
            def get(self, *_args, **_kwargs):
                return None

        self.addCleanup(iwac_utils.set_frame_store, iwac_utils.set_frame_store(Store()))
        with self.assertRaises(RuntimeError):
            audiovisual.build_audiovisual_overview()


if __name__ == "__main__":
    unittest.main()
