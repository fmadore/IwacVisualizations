"""The authority join: ``*_ids`` first, the title only where a row has no ids.

Issue #54. Every generator used to split ``subject`` / ``spatial`` /
``author`` and match each label to ``index.Titre``, which merges two
authorities that share a title, hands the items of a classless stub to its
namesake, and cannot tell a literal from a link. These pin the id-first
rule in the shared helper and at each of the join sites that moved onto it,
on synthetic frames shaped like the mirror (2026-11): label and id columns
aligned positionally, an id list shorter than the labels only where a row
mixes links with free-text literals.
"""
from __future__ import annotations

import logging
import sys
import unittest
from collections import Counter
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import dashboard_aggregator  # noqa: E402
import generate_compare_newspapers  # noqa: E402
import generate_keyword_explorer  # noqa: E402
import generate_index_overview  # noqa: E402
import iwac_utils  # noqa: E402
from laicite.actors import ActorsMixin  # noqa: E402
from laicite.places import PlacesMixin  # noqa: E402
from laicite.scan import ItemScan  # noqa: E402


def index_frame() -> pd.DataFrame:
    """Two records titled "Diplomatie", a renamed-looking alias, a place
    pair sharing a title, and an authority placeholder."""
    return pd.DataFrame({
        "o:id": ["10", "11", "20", "30", "31", "40", "50"],
        "Titre": ["Diplomatie", "Diplomatie", "Ahmadiyya", "Borgou", "Borgou",
                  "Moussa Diallo", "Placeholder"],
        "Titre alternatif": ["", "", "Ahmadiyya Muslim Jamaat", "", "", "", ""],
        "Type": ["Sujets", "Sujets", "Organisations", "Lieux", "Lieux",
                 "Personnes", iwac_utils.AUTHORITY_PLACEHOLDER_TYPE],
        "Coordonnées": [None, None, None, "10.0, 2.5", "9.9, 2.6", None, None],
    })


def lookups(**kwargs):
    lookup, by_id, coords = iwac_utils.build_entity_index(index_frame(), **kwargs)
    return lookup, by_id, coords


class ResolveLinkedPairsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.lookup, self.by_id, _ = lookups()

    def ids(self, labels, ids):
        return [
            (label, info["o_id"] if info else None)
            for label, info in iwac_utils.resolve_linked_pairs(labels, ids, self.lookup, self.by_id)
        ]

    def test_homonyms_stay_apart_through_their_ids(self) -> None:
        self.assertEqual(self.ids("Diplomatie", "11"), [("Diplomatie", 11)])
        self.assertEqual(self.ids("Diplomatie", "10"), [("Diplomatie", 10)])
        # The title join could only ever pick the first writer.
        self.assertEqual(self.ids("Diplomatie", None), [("Diplomatie", 10)])

    def test_equal_lengths_pair_positionally(self) -> None:
        self.assertEqual(
            self.ids("Borgou|Ahmadiyya|Diplomatie", "31|20|11"),
            [("Borgou", 31), ("Ahmadiyya", 20), ("Diplomatie", 11)],
        )

    def test_an_id_outside_the_index_is_never_rematched_by_its_label(self) -> None:
        # 999 is a classless stub that happens to share a record's title.
        self.assertEqual(self.ids("Moussa Diallo|Borgou", "999|30"),
                         [("Moussa Diallo", None), ("Borgou", 30)])
        # So is a link to an authority placeholder.
        self.assertEqual(self.ids("Placeholder", "50"), [("Placeholder", None)])

    def test_a_mixed_row_keeps_its_literals_unlinked(self) -> None:
        # "trade" is a literal; the ids list omits it and keeps the order.
        self.assertEqual(
            self.ids("trade|Ahmadiyya|Diplomatie", "20|11"),
            [("trade", None), ("Ahmadiyya", 20), ("Diplomatie", 11)],
        )
        # A literal spelling a title does not link in a row that has ids.
        self.assertEqual(self.ids("Diplomatie|Borgou", "30"),
                         [("Diplomatie", None), ("Borgou", 30)])

    def test_a_duplicated_label_links_once_in_a_mixed_row(self) -> None:
        self.assertEqual(self.ids("Borgou|Ahmadiyya|Borgou", "30|20"),
                         [("Borgou", 30), ("Ahmadiyya", 20), ("Borgou", None)])

    def test_title_fallback_only_where_the_row_has_no_ids(self) -> None:
        self.assertEqual(self.ids("Ahmadiyya Muslim Jamaat|trade", ""),
                         [("Ahmadiyya Muslim Jamaat", 20), ("trade", None)])
        self.assertEqual(self.ids("Ahmadiyya", float("nan")), [("Ahmadiyya", 20)])
        # List cells (laicite and scary-terms keep parsed lists) work too.
        self.assertEqual(self.ids(["Borgou"], ["31"]), [("Borgou", 31)])

    def test_a_type_restricted_index_does_not_fall_back_for_other_types(self) -> None:
        lookup, by_id, _ = lookups(types=["Lieux"])
        pairs = iwac_utils.resolve_linked_pairs("Diplomatie|Borgou", "10|31", lookup, by_id)
        self.assertEqual([(lbl, i["o_id"] if i else None) for lbl, i in pairs],
                         [("Diplomatie", None), ("Borgou", 31)])

    def test_resolve_linked_drops_the_unmatched_and_keeps_duplicates(self) -> None:
        got = iwac_utils.resolve_linked("Borgou|trade|Borgou", "30|31", self.lookup, self.by_id)
        self.assertEqual([i["o_id"] for i in got], [30, 31])

    def test_linked_cells_reads_whatever_the_frame_carries(self) -> None:
        df = pd.DataFrame({"subject": ["A", "B"], "subject_ids": ["1", "2"]})
        self.assertEqual(iwac_utils.linked_cells(df, "subject"), [("A", "1"), ("B", "2")])
        old = pd.DataFrame({"subject": ["A"]})
        self.assertEqual(iwac_utils.linked_cells(old, "subject"), [("A", None)])
        self.assertEqual(iwac_utils.linked_cells(old, None), [(None, None)])


def content_frame() -> pd.DataFrame:
    return pd.DataFrame({
        "o:id": ["1", "2", "3", "4"],
        "title": ["a", "b", "c", "d"],
        "pub_date": ["2001-01-01", "2002-01-01", "2003-01-01", "2004-01-01"],
        "country": ["Bénin", "Bénin", "Togo", "Togo"],
        "newspaper": ["P", "P", "Q", "Q"],
        "subject": ["Diplomatie", "Diplomatie", "Diplomatie|Moussa Diallo", "Diplomatie"],
        "subject_ids": ["10", "11", "11|999", None],
        "spatial": ["Borgou", "Borgou", "Borgou", "Borgou"],
        "spatial_ids": ["30", "31", "31", ""],
    })


class KeywordHomonymTests(unittest.TestCase):
    def test_two_authorities_with_one_title_are_two_keywords(self) -> None:
        payload = generate_keyword_explorer.process_keywords(
            {"articles": content_frame()}, "subject", index_frame())
        totals = {k["keyword"]: k["total"] for k in payload["all_keywords"]}
        # Rows 1 and 4 (no ids: the first writer) are record 10, rows 2 and 3
        # record 11; the tie leaves the lower id its plain label. The classless
        # stub 999 keeps its own.
        self.assertEqual(totals, {"Diplomatie": 2, "Diplomatie (#11)": 2, "Moussa Diallo": 1})

    def test_a_tag_repeated_in_one_record_counts_once(self) -> None:
        frame = content_frame().head(1).assign(subject="Diplomatie|Diplomatie", subject_ids="10|10")
        payload = generate_keyword_explorer.process_keywords({"articles": frame}, "subject", index_frame())
        self.assertEqual(payload["all_keywords"], [{"keyword": "Diplomatie", "total": 1, "articles": 1}])


class TopEntitiesIdJoinTests(unittest.TestCase):
    def test_counts_follow_the_ids_with_the_title_on_rows_without(self) -> None:
        out = iwac_utils.compute_top_entities(index_frame(), {"articles": content_frame()}, top_n=10)
        subjects = {e["o_id"]: e["frequency"] for e in out["Sujets"]}
        # 10: row 1 by id + row 4 by title fallback; 11: rows 2 and 3.
        self.assertEqual(subjects, {10: 2, 11: 2})
        places = {e["o_id"]: e["frequency"] for e in out["Lieux"]}
        self.assertEqual(places, {30: 2, 31: 2})
        # The stub link (999) never reached the person who shares its title.
        self.assertEqual(out["Personnes"], [])


class AggregatorIdJoinTests(unittest.TestCase):
    class MiniAggregator(dashboard_aggregator.DashboardAggregator):
        def _register_item(self, item_key, roles, spatial_pairs):
            self.seen[item_key] = (roles, spatial_pairs)

        def _log_resolve_summary(self):
            pass

    def test_roles_and_spatial_pairs_resolve_ids_first(self) -> None:
        agg = self.MiniAggregator(ROOT, min_cooccurrence=1)
        agg.seen = {}
        agg.index_df = index_frame()
        agg.content_dfs = {"publications": content_frame()}
        agg._is_target = lambda _type: True
        agg._target_label = lambda: "entities"
        agg.build_entity_lookup()
        agg.resolve_items()

        roles = {k: v[0]["subject"] for k, v in agg.seen.items()}
        self.assertEqual(roles, {
            "publications:1": [10], "publications:2": [11],
            "publications:3": [11], "publications:4": [10],
        })
        spatial = {
            k: [(name, info["o_id"] if info else None) for name, info in v[1]]
            for k, v in agg.seen.items()
        }
        self.assertEqual(spatial["publications:2"], [("Borgou", 31)])
        self.assertEqual(spatial["publications:4"], [("Borgou", 30)])


class CompareNewspapersIdJoinTests(unittest.TestCase):
    def test_counters_key_on_the_linked_record(self) -> None:
        lookups_ = generate_compare_newspapers.build_index_lookups(index_frame())
        counter = generate_compare_newspapers._count_linked_field(
            content_frame(), "subject", lookups_["subject_index"])
        self.assertEqual(counter, Counter({
            ("Diplomatie", 10): 2, ("Diplomatie", 11): 2, ("Moussa Diallo", None): 1,
        }))
        places = generate_compare_newspapers._count_linked_field(
            content_frame(), "spatial", lookups_["place_index"])
        self.assertEqual(places, Counter({("Borgou", 30): 2, ("Borgou", 31): 2}))


class IndexOverviewIdJoinTests(unittest.TestCase):
    def test_place_mentions_count_per_record(self) -> None:
        places = [
            {"o_id": 30, "title": "Borgou", "lat": 10.0, "lng": 2.5},
            {"o_id": 31, "title": "Borgou", "lat": 9.9, "lng": 2.6},
        ]
        rows = generate_index_overview.compute_place_mentions({"articles": content_frame()}, places)
        self.assertEqual(sorted((r["lat"], r["count"]) for r in rows), [(9.9, 2), (10.0, 2)])


class LaiciteIdJoinTests(unittest.TestCase):
    """Actors and places use the shared index, ids first (#53, #54)."""

    class Mini(ActorsMixin, PlacesMixin):
        min_actor_items = 1
        min_place_items = 1
        logger = logging.getLogger("test")

        class lex:
            frames = ["f"]

        def __init__(self, scans):
            self._scans = scans

        def scan_all(self):
            return self._scans

        def _index_records(self):
            return index_frame()

    @staticmethod
    def scan(o_id, subjects, subject_ids, spatial, spatial_ids):
        return ItemScan(
            o_id=o_id, subset="articles", title="t", iwac_url="", year=2001,
            countries=["Bénin"], newspaper="P", subjects=subjects, spatial=spatial,
            is_tagged=True, ocr_public=True, nb_mots=10,
            subject_ids=subject_ids, spatial_ids=spatial_ids,
        )

    def test_actors_and_places_join_on_ids(self) -> None:
        gen = self.Mini([
            self.scan("1", ["Ahmadiyya", "Moussa Diallo"], ["20", "999"], ["Borgou"], ["31"]),
            self.scan("2", ["Moussa Diallo", "Placeholder"], [], ["Borgou"], []),
        ])
        actors = gen.build_actors()
        self.assertEqual(sorted((a["o_id"], a["items"]) for a in actors["actors"]),
                         [(20, 1), (40, 1)])
        # The placeholder is skipped like everywhere else, the stub too.
        self.assertEqual(actors["index_records"], 6)
        self.assertEqual({u["name"] for u in actors["unresolved"]}, {"Moussa Diallo", "Placeholder"})

        places = gen.build_places()
        self.assertEqual(sorted((p["o_id"], p["items"]) for p in places["places"]),
                         [(30, 1), (31, 1)])


class ReferencesTopicMixtureTests(unittest.TestCase):
    """Issue #54 part 2: references topics read ``lda_topic_topk``."""

    def frame(self) -> pd.DataFrame:
        fr, en = "lda-sha256:fr", "lda-sha256:en"
        return pd.DataFrame({
            "o:id": ["1", "2", "3", "4", "5"],
            "title": ["A", "B", "C", "D", "E"],
            "language": ["Français", "Français", "Français", "English", ""],
            "lda_model_name": [fr, fr, fr, en, None],
            "lda_topic_id": [3, 5, 3, 3, None],
            "lda_topic_prob": [0.5, 0.6, 0.4, 0.9, None],
            "lda_topic_label": ["islam - soufisme - confrérie", "école - arabe", "islam - soufisme - confrérie",
                                "border - security", None],
            "lda_topic_topk": ["3:0.5|5:0.3|1:0.1", "5:0.6|3:0.35", "", "3:0.9", None],
        })

    def test_every_topic_in_the_mixture_scores_its_share(self) -> None:
        import generate_references_overview as refs
        out = refs.compute_topics(self.frame(), items_per_topic=5)
        fr = next(m for m in out["models"] if m["model"] == "lda-sha256:fr")
        topics = {t["topic_id"]: t for t in fr["topics"]}
        # Row 3 has no topk and falls back to its dominant topic at its prob.
        self.assertAlmostEqual(topics[3]["mass"], 0.5 + 0.35 + 0.4)
        self.assertAlmostEqual(topics[5]["mass"], 0.3 + 0.6)
        self.assertEqual(topics[3]["docs"], 3)
        self.assertEqual(topics[3]["dominant_count"], 2)
        self.assertEqual(topics[5]["dominant_count"], 1)
        # Topic 1 never wins a reference, so it has no label but still counts.
        self.assertEqual(topics[1]["label"], "")
        self.assertEqual(topics[1]["docs"], 1)
        # Ranked by mass; shares are mass over modelled refs, NOT renormalised.
        self.assertEqual([t["topic_id"] for t in fr["topics"]], [3, 5, 1])
        self.assertAlmostEqual(topics[3]["share"], round(1.25 / 3, 4))
        self.assertAlmostEqual(sum(t["share"] for t in fr["topics"]), fr["captured_mass"], places=3)
        self.assertLess(fr["captured_mass"], 1.0)
        self.assertEqual(fr["n_docs"], 3)
        self.assertAlmostEqual(fr["mean_dominant_prob"], 0.5)
        # Items rank by this topic's share in each reference.
        self.assertEqual([i["prob"] for i in topics[5]["items"]], [0.6, 0.3])
        # The English model's topic 3 is a different topic.
        en = next(m for m in out["models"] if m["model"] == "lda-sha256:en")
        self.assertEqual(en["topics"][0]["label"], "border - security")
        self.assertNotIn("words", en["topics"][0])


if __name__ == "__main__":
    unittest.main()
