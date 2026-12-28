"""On This Day v2: the day-file row contract and the text rules behind it.

The generator fans out a file per calendar day, so it is not in the golden
run; these tests pin the parts that have regressed or leak: the excerpt's
title-restatement filter and page-marker stripping, the OCR privacy gate
(fail closed), the summary clip, the tag lists, and the 13-field row.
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

import generate_on_this_day as otd  # noqa: E402
import iwac_utils  # noqa: E402
import validate_data as validation  # noqa: E402

LEDE = ("La visite du ministre de l'Enseignement technique et professionnel a permis "
        "de conclure un accord de prêt global avec trois institutions financières, "
        "selon un communiqué publié hier à Abidjan par le cabinet du ministre.")


class ExcerptTitleTests(unittest.TestCase):
    def ocr(self, text, title):
        return otd.excerpt("ocr", text, True, title)

    def test_title_with_different_punctuation_is_dropped(self):
        title = ("Enseignement technique et professionnel. Mission fructueuse du "
                 "ministre Dosso Moussa en Arabie Saoudite : 12 milliards")
        text = ("Enseignement technique et professionnel : Mission fructueuse du "
                "ministre Dosso Moussa en Arabie Saoudite 12 milliards\n" + LEDE)
        self.assertTrue(self.ocr(text, title).startswith("La visite du ministre"))

    def test_markdown_and_split_headline_are_dropped(self):
        title = ("Islam / Yopougon Ananeraie carrefour Sorbonne : 5000 fidèles "
                 "appellent à l'aide")
        text = ("Islam / Yopougon Ananeraie carrefour Sorbonne **5000 fidèles "
                "appellent à l'aide** " + LEDE)
        out = self.ocr(text, title)
        self.assertTrue(out.startswith("La visite"), out)
        self.assertNotIn("**", out)

    def test_deck_after_the_colon_is_dropped(self):
        title = "Pèlerinage 2011 à la Mecque : les premières vagues de pèlerins de retour au pays"
        text = "Les premières vagues de pèlerins de retour au pays " + LEDE
        self.assertTrue(self.ocr(text, title).startswith("La visite"))

    def test_near_match_does_not_eat_the_first_word(self):
        # The OCR dropped a letter of the headline ("départ").
        title = "Hadj 2003 : les premiers départs au compte-gouttes"
        text = "Hadj 2003\nLes premiers départ au compte-gouttes\n\nContrairement à " + LEDE
        self.assertTrue(self.ocr(text, title).startswith("Contrairement à"))

    def test_headline_after_a_kicker_is_dropped(self):
        title = "Tabaski / Abattoir de Port Bouët : le mouton vendu à un prix record"
        text = ("Fête de la tabaski Le mouton plus cher que le bœuf --- Page 2 --- "
                "Tabaski / Abattoir de Port Bouët : le mouton vendu à un prix record "
                + LEDE)
        self.assertTrue(self.ocr(text, title).startswith("La visite"))

    def test_excerpt_that_is_only_the_title_is_empty(self):
        title = "Le Centre Islamique de Lomé désormais opérationnel pour tous les fidèles du pays"
        text = "LE CENTRE ISLAMIQUE DE LOME, désormais opérationnel pour tous les fidèles du pays !"
        self.assertEqual(self.ocr(text, title), "")
        self.assertTrue(otd.restates_title("Le Centre islamique de Lomé désormais opérationnel", title))

    def test_one_letter_opening_word_is_kept(self):
        text = "À trois jours de la fête, " + LEDE
        self.assertTrue(self.ocr(text, "Sans rapport").startswith("À trois jours"))

    def test_excerpt_is_clipped(self):
        out = self.ocr(LEDE * 4, "Sans rapport")
        self.assertLessEqual(len(out), otd.EXCERPT_CHARS + 1)
        self.assertTrue(out.endswith("…"))


class PageMarkerTests(unittest.TestCase):
    def test_page_markers_are_stripped_anywhere(self):
        text = "Premier paragraphe. --- Page 2 --- Suite du texte\n=== Page 13 ===\nfin"
        cleaned = otd.clean_text(text)
        self.assertNotIn("Page", cleaned)
        self.assertEqual(cleaned, "Premier paragraphe. Suite du texte fin")

    def test_no_marker_reaches_an_excerpt(self):
        text = LEDE[:120] + " --- Page 2 --- " + LEDE
        self.assertNotIn("Page 2", otd.excerpt("ocr", text, True, "Sans rapport"))


class PrivacyGateTests(unittest.TestCase):
    def test_gate_fails_closed(self):
        for flag in (None, float("nan"), False, np.False_, "True", 1, pd.NA):
            self.assertEqual(otd.excerpt("ocr", LEDE, flag, "Sans rapport"), "", repr(flag))

    def test_real_true_opens(self):
        for flag in (True, np.True_):
            self.assertTrue(otd.excerpt("ocr", LEDE, flag, "Sans rapport"))

    def test_public_columns_need_no_ocr_flag(self):
        self.assertTrue(otd.excerpt("contents", None, None, "t", contents=LEDE))
        self.assertTrue(otd.excerpt("description", None, None, "t", description=LEDE))

    def test_description_footer_is_cut(self):
        desc = LEDE + "\n------------------------\nFacebook: https://www.facebook.com/x\n#tag"
        out = otd.excerpt("description", None, None, "t", description=desc)
        self.assertNotIn("facebook", out.lower())

    def test_private_fields_cell_shapes(self):
        cells = iwac_utils.private_field_set
        self.assertEqual(cells(np.array(["OCR", "thumbnail"])), {"OCR", "thumbnail"})
        self.assertEqual(cells(None), set())
        self.assertEqual(cells(float("nan")), set())
        self.assertEqual(cells([]), set())
        self.assertEqual(cells("OCR|title"), {"OCR", "title"})


class SummaryTests(unittest.TestCase):
    def test_short_summary_is_untouched(self):
        self.assertEqual(otd.summary("  Une  phrase\ncourte. "), "Une phrase courte.")
        self.assertEqual(otd.summary(None), "")
        self.assertEqual(otd.summary(float("nan")), "")

    def test_clipped_at_a_sentence_end(self):
        first = "Le CERFI a organisé une conférence publique sur la Charte de la transition " \
                "à Bobo-Dioulasso, devant plusieurs centaines de fidèles et de responsables."
        text = first + " " + first + " " + first
        out = otd.summary(text)
        self.assertLessEqual(len(out), otd.SUMMARY_CHARS)
        self.assertTrue(out.endswith("."))
        self.assertGreaterEqual(len(out), otd.SUMMARY_MIN_SENTENCE)

    def test_word_boundary_when_no_sentence_fits(self):
        text = " ".join(["mot"] * 200)
        out = otd.summary(text)
        self.assertTrue(out.endswith("…"))
        self.assertLessEqual(len(out), otd.SUMMARY_CHARS + 1)
        self.assertFalse(out[:-1].endswith(" "))


class TagListTests(unittest.TestCase):
    """TAG RULE: every tag, in the record's order, each name once."""

    def setUp(self):
        index = pd.DataFrame({
            "o:id": ["1", "2", "3", "4", "5", "6"],
            "Titre": ["Paix", "CERFI", "Ahmadiyya", "Ahmadiyya", "Nigéria", "Notice"],
            "Titre alternatif": ["", "Cercle d'études", "", "", "", ""],
            "Type": ["Sujets", "Organisations", "Sujets", "Organisations", "Lieux",
                     iwac_utils.AUTHORITY_PLACEHOLDER_TYPE]})
        self.lookup, self.by_id, _ = iwac_utils.build_entity_index(index)

    def tags(self, labels, ids, skip=""):
        return otd.tag_list(labels, ids, self.lookup, self.by_id, skip=skip)

    def test_all_tags_in_the_record_order(self):
        self.assertEqual(self.tags("CERFI|Paix", "2|1"), [["CERFI", 2], ["Paix", 1]])
        many = [f"Sujet {i}" for i in range(110)]
        self.assertEqual([t[0] for t in self.tags("|".join(many), "")], many)

    def test_a_tag_without_an_index_record_is_named_unlinked(self):
        # A classless stub (99), a placeholder record (6) and free text.
        self.assertEqual(self.tags("Un tel|Notice|CERFI", "99|6|2"),
                         [["Un tel", 0], ["Notice", 0], ["CERFI", 2]])
        self.assertEqual(self.tags("Texte libre|CERFI", "2"),
                         [["Texte libre", 0], ["CERFI", 2]])
        # A row with no ids at all links by title, as every other join does.
        self.assertEqual(self.tags("CERFI", ""), [["CERFI", 2]])

    def test_a_name_is_listed_once_and_linked_if_either_record_is(self):
        self.assertEqual(self.tags("Ahmadiyya|Paix|Ahmadiyya", "4|1|3"),
                         [["Ahmadiyya", 4], ["Paix", 1]])
        self.assertEqual(self.tags("Paix|CERFI|Paix", "99|2|1"), [["Paix", 1], ["CERFI", 2]])
        self.assertEqual(self.tags("Paix|Paix", "1|99"), [["Paix", 1]])

    def test_the_items_own_country_is_left_out_whatever_its_accents(self):
        self.assertEqual(self.tags("Nigéria|Kano", "5|98", skip="Nigeria"), [["Kano", 0]])
        self.assertEqual(self.tags("Nigéria|Kano", "5|98", skip="Bénin"),
                         [["Nigéria", 5], ["Kano", 0]])
        self.assertEqual(self.tags("Nigéria", "5", skip=""), [["Nigéria", 5]])

    def test_empty_cells(self):
        for cell in ("", None, float("nan")):
            self.assertEqual(self.tags(cell, cell), [], repr(cell))


def _frames():
    base = {"o:id": ["10", "11"], "pub_date": ["1997-11-24", "2001"],
            "title": ["Un titre", "Sans date"], "thumbnail":
            ["https://islam.zmo.de/files/medium/" + "a" * 40 + ".jpg", ""],
            "country": ["Benin|Togo", ""],
            "subject": ["Sujet A|Notice", ""], "subject_ids": ["7|8", ""],
            "spatial": ["Bénin|Cotonou|Togo", ""], "spatial_ids": ["17|18|19", ""],
            "item_is_public": [True, True], "private_fields": [np.array([]), np.array([])],
            "hijri_year": [1418.0, None], "hijri_month": [7.0, None], "hijri_day": [23.0, None]}
    articles = pd.DataFrame({**base, "newspaper": ["Togo-Presse", "X"],
                             "OCR": [LEDE, LEDE], "OCR_is_public": [False, True],
                             "descriptionAI": ["Résumé.", ""], "descriptionAI_en": ["Summary.", ""]})
    images = pd.DataFrame({**base, "o:id": ["20", "21", "22"], "creator": ["Photographe", "", "P"],
                           "title": ["Mosquée|Mosque", "x", "Privé"],
                           "description": ["", "", "Légende privée"],
                           "pub_date": ["1997-11-24", "2001", "1997-11-24"],
                           "thumbnail": ["", "", "https://islam.zmo.de/files/medium/" + "b" * 40 + ".jpg"],
                           "country": ["", "", ""],
                           "subject": ["", "", "Sujet A"], "subject_ids": ["", "", "7"],
                           "spatial": ["", "", ""], "spatial_ids": ["", "", ""],
                           "item_is_public": [True, None, True],
                           "private_fields": [np.array([]), np.array([]),
                                              np.array(["title", "thumbnail", "description"])],
                           "hijri_year": [1418.0, None, 1418.0], "hijri_month": [7.0, None, 7.0],
                           "hijri_day": [23.0, None, 23.0]})
    index = pd.DataFrame({"o:id": ["7", "8", "17", "18", "19"],
                          "Titre": ["Sujet A", "Notice", "Bénin", "Cotonou", "Togo"],
                          "Titre alternatif": [""] * 5,
                          "Type": ["Sujets", iwac_utils.AUTHORITY_PLACEHOLDER_TYPE,
                                   "Lieux", "Lieux", "Lieux"]})
    return {"articles": articles, "images": images, "index": index}


class RowContractTests(unittest.TestCase):
    def collect(self, frames=None):
        frames = frames or _frames()

        def fake_load(subset, repo_id=None, columns=None, **_):
            # The loader's projection, as load_dataset_safe applies it: On
            # This Day relies on it rather than masking fields itself.
            frame = iwac_utils.apply_public_projection(frames.get(subset, pd.DataFrame()), subset)
            return frame[[c for c in (columns or frame.columns) if c in frame.columns]]

        sources = [s for s in otd.SOURCES if s[0] in ("articles", "images")]
        with patch.object(otd, "load_dataset_safe", fake_load), \
                patch.object(otd, "SOURCES", sources):
            return otd.collect_days("repo")

    def test_rows_have_thirteen_fields_in_both_fan_outs(self):
        greg, hij, stats = self.collect()
        self.assertEqual(sorted(greg), ["11-24"])
        self.assertEqual(sorted(hij), ["07-23"])
        for row in greg["11-24"] + hij["07-23"]:
            self.assertEqual(len(row), 13)
        article = greg["11-24"][0]
        self.assertEqual(article, [1997, 10, "Un titre", "Togo-Presse", "a", "a" * 40,
                                   "", 1418, "Bénin", "Résumé.", "Summary.",
                                   [["Sujet A", 7], ["Notice", 0]],
                                   [["Cotonou", 18], ["Togo", 19]]])
        self.assertIs(type(article[7]), int)
        self.assertEqual((stats["tags"], stats["unlinked"]), (4, 1))

    def test_private_item_is_dropped_and_image_title_is_one_variant(self):
        greg, _, stats = self.collect()
        image = [r for r in greg["11-24"] if r[4] == "i"]
        self.assertEqual(len(image), 1)
        self.assertEqual(image[0][2], "Mosquée")
        self.assertEqual(image[0][3], "Photographe")
        self.assertEqual(stats["type_i"], 1)

    def test_private_cells_reach_no_day_file(self):
        frames = _frames()
        # An article whose title and OCR are private: no title means no row,
        # and the OCR flag the loader forces False keeps any excerpt out.
        articles = frames["articles"]
        articles.loc[0, "OCR_is_public"] = True
        articles["private_fields"] = [np.array(["OCR"]), np.array([])]
        projected = iwac_utils.apply_public_projection(articles, "articles")
        self.assertFalse(bool(projected["OCR_is_public"].iloc[0]))
        greg, _, _ = self.collect()
        flat = repr(greg)
        self.assertNotIn("Privé", flat)
        self.assertNotIn("Légende privée", flat)
        self.assertNotIn("b" * 40, flat)

    def test_private_tags_reach_no_day_file(self):
        frames = _frames()
        frames["articles"]["private_fields"] = [
            np.array(["subject", "subject_ids", "spatial", "spatial_ids"]), np.array([])]
        greg, _, _ = self.collect(frames)
        article = next(r for r in greg["11-24"] if r[4] == "a")
        self.assertEqual(article[11:], [[], []])
        self.assertNotIn("Cotonou", repr(greg))

    def test_rich_days_are_deterministic(self):
        days = {"01-01": [[1990, 1, "", "", "a", "x", "", 0, "", "", "", []],
                          [2010, 2, "", "", "a", "x", "", 0, "", "", "", []]],
                "01-02": [[1990, 3, "", "", "a", "", "", 0, "", "", "", []]],
                "01-03": [[1990, 4, "", "", "a", "x", "", 0, "", "", "", []]]}
        self.assertEqual(otd.rich_days(days, 0.4), ["01-01", "01-03"])
        self.assertEqual(otd.rich_days(days, 0.4), otd.rich_days(dict(reversed(days.items())), 0.4))


class ValidatorTests(unittest.TestCase):
    sources = {"articles": {"ids": ["1"], "publicOcrIds": ["1"]},
               "audiovisual": {"ids": ["2"], "publicOcrIds": []},
               "documents": {"ids": ["3"], "publicOcrIds": []},
               "images": {"ids": ["4"], "publicOcrIds": []}}

    def check(self, row):
        return validation.check_references("on-this-day/11-24.json", {"items": [row]}, self.sources)

    def test_new_types_resolve_to_their_subsets(self):
        tail = [0, "", "", "", []]
        self.assertFalse(self.check([2020, 2, "t", "s", "v", "", "blurb"] + tail))
        self.assertFalse(self.check([2020, 4, "t", "s", "i", "", ""] + tail))
        self.assertTrue(self.check([2020, 4, "t", "s", "v", "", ""] + tail))

    def test_document_excerpt_needs_public_ocr(self):
        tail = [0, "", "", "", []]
        self.assertTrue(self.check([2020, 3, "t", "s", "d", "", "private text"] + tail))
        self.assertFalse(self.check([2020, 3, "t", "s", "d", "", ""] + tail))


if __name__ == "__main__":
    unittest.main()
