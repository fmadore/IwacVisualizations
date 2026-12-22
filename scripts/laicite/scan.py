"""The one pass over the five source subsets, and the records it produces.

``ItemScan`` is the shared input every builder in this package reads: one
row of one subset, its occurrences with character offsets, its rights flag,
its frames. ``ScanMixin.scan_all`` fills the list once per run — every
``build_*`` method elsewhere is a pure function of it plus the lexicon.
"""
from __future__ import annotations

import re
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

import pandas as pd

from iwac_utils import (
    SENTIMENT_FIELD_SUFFIXES,
    SENTIMENT_MODELS,
    STOPWORDS,
    clean_float,
    clean_int,
    clean_str,
    extract_month_num,
    extract_year,
    is_public_flag,
    iter_records,
    load_dataset_safe,
    normalize_country,
    parse_pipe_separated,
    resolve_sentiment_columns,
    sentiment_columns,
)

from laicite.lexicon import (
    ASCII_TOKEN_RE, COLLOCATE_WINDOW, MIN_TOKEN_LEN,
    fold_plain, fold_preserving,
)
from laicite.register import _register_add, _register_bucket


# Per-subset text fields, in scan order: (column, is_public_column).
# `is_public_column` False means the field is `OCR` and rides the rights
# gate; True means the column is public on the Hub and is always quotable.
SUBSET_FIELDS: Dict[str, List[Tuple[str, bool]]] = {
    "articles":     [("title", True), ("OCR", False)],
    "publications": [("title", True), ("OCR", False)],
    "documents":    [("title", True), ("OCR", False)],
    "audiovisual":  [("title", True), ("OCR", False)],
    "references":   [("title", True), ("OCR", False)],
}

SENTIMENT_COLUMNS: List[str] = [
    c for m in SENTIMENT_MODELS for f in SENTIMENT_FIELD_SUFFIXES for c in sentiment_columns(m, f)
]

# Columns pulled per subset. Deliberately narrow: the 768-dim embedding
# columns and the sentiment justifications are never materialized (the
# pandas conversion, not the download, is where the memory goes).
SUBSET_COLUMNS: Dict[str, List[str]] = {
    "articles": [
        "o:id", "title", "newspaper", "country", "pub_date", "subject", "spatial",
        "subject_ids", "spatial_ids",
        "language", "OCR", "OCR_is_public", "nb_mots", "descriptionAI",
        "iwac_url", "hijri_month",
        # Bylines: who writes the beat, as against view 7's who it names.
        "author",
        # Register (view 9's second half): Flesch reading-ease and MATTR
        # lexical richness, both precomputed upstream. Two floats per row,
        # so no meaningful memory cost next to the columns above.
        "Lisibilite_OCR", "Richesse_Lexicale_OCR",
        # The per-model AI sentiment (view 9), optional at load, so a
        # snapshot that predates a model swap still projects. `articles` is
        # the only subset carrying these columns.
        *SENTIMENT_COLUMNS,
    ],
    "publications": [
        "o:id", "title", "newspaper", "country", "pub_date", "subject", "spatial",
        "subject_ids", "spatial_ids",
        "language", "OCR", "OCR_is_public", "nb_mots", "tableOfContents",
        "iwac_url", "hijri_month",
    ],
    "documents": [
        "o:id", "title", "author", "country", "pub_date", "subject", "spatial",
        "subject_ids", "spatial_ids",
        "language", "OCR", "OCR_is_public", "nb_mots", "descriptionAI", "iwac_url",
        "type", "nb_pages", "hijri_month",
    ],
    "references": [
        "o:id", "title", "author", "country", "pub_date", "subject", "spatial",
        "subject_ids", "spatial_ids",
        "language", "OCR", "OCR_is_public", "nb_mots", "abstract", "iwac_url",
        "o:resource_class",
    ],
    "audiovisual": [
        "o:id", "title", "country", "pub_date", "subject", "spatial",
        "subject_ids", "spatial_ids",
        "language", "OCR", "OCR_is_public", "nb_mots", "iwac_url",
        "source_type", "hijri_month",
    ],
}

# The instrument version every bundle that reports one cites — the coverage
# cells and the metadata KPIs describe the same scan, so they share it.
# v4 (October 2026): one parse of each row's metadata (no "Unknown" country
# cells, country-less articles never matched), the rights flag read fail-
# closed, per-language collocates, every-frame-first per-item sampling.
METHOD_VERSION = "source-text-v4"

# Smallest eligible population a published rate may rest on. The coverage
# cells, the arenas shares and the seasonality profile all ship it, and the
# client omits any rate below it rather than drawing a percentage of three.
MINIMUM_CELL = 5

# "Near a core hit": an annotation-frame occurrence counts as context for
# laïcité when its first token sits within this many alphabetic tokens of
# the first token of a retained core hit in the SAME field. Defined once,
# here, and carried on each Occurrence as `near_core`: the arenas view, the
# scan's `nearby_frame_counts` and the audit's tier-1 extract all read that
# flag, so the three can no longer disagree at the boundary.
NEARBY_TOKENS = 80

# Evidentiary status, not genre. Press articles, Islamic periodicals and
# archival documents are all PRIMARY SOURCES — they differ in genre, not in
# what they are evidence of. `references` is the odd one out: it is not a
# source but scholarship *about* the others, it is largely anglophone, and
# it is dated by when the analysis was published rather than by the period
# analysed. Pooling its 9,167 occurrences with the sources' 11,530 makes the
# "all together" collocate list half a description of anglophone academic
# prose, which is why the split is offered as its own slicing.
SOURCE_TYPES: Dict[str, str] = {
    "articles": "primary",
    "publications": "primary",
    "documents": "primary",
    "audiovisual": "primary",
    "references": "scholarship",
}

# Per-item snippet caps, by subset. Archival documents are uncapped (26 items,
# the densest and most quotable material in the collection); a periodical
# issue is a whole magazine so it earns more lines than a single article.
PER_ITEM_SNIPPET_CAP: Dict[str, Optional[int]] = {
    "documents": None,
    "publications": 12,
    "articles": 6,
    "references": 4,
    "audiovisual": 6,
}


# -- membership strength ----------------------------------------------------
#
# The four routes an item can take into the dossier, in the order the
# September 2026 relevance audit measured them (97.7% / ~93% / ~76% / 34%
# judged relevant on `articles`). They are emitted as a displayed attribute,
# NOT as a filter: tightening membership to `text>=2` would have dropped 207
# relevant single-hit members to remove 59 false ones, and the `tag-only`
# stratum is precisely where the curator's broader religion–state concept
# exceeds the lexical one. Exposing the route lets a reader weigh a row.
MEMBERSHIP_ROUTES: Tuple[str, ...] = ("tag+text", "text>=2", "text=1", "tag-only")


def membership_route(is_tagged: bool, membership_hits: int) -> str:
    """Which of the four routes carried this item into the dossier."""
    if is_tagged:
        return "tag+text" if membership_hits else "tag-only"
    return "text>=2" if membership_hits >= 2 else "text=1"


# -- bibliography-only hits -------------------------------------------------
#
# Scholarship cites other scholarship, so a `references` item can match the
# core vocabulary only inside its own reference list — the audit found seven
# such false members whose sole hit was a cited title ("voie africaine de la
# laïcité"). Two cheap signals, both computed on the folded OCR:
#
#   1. a heading line that folds to one of BIB_HEADINGS and sits past
#      BIB_HEADING_FRACTION of the text — everything after it is the list;
#   2. failing a usable heading (OCR often loses line breaks), a hit in the
#      last BIB_TAIL_FRACTION of the text with a citation cue — a four-digit
#      year, a `pp. 12` page marker or a `120-134` range — within
#      ±BIB_NEIGHBOURHOOD characters.
#
# Only ever applied to BIB_ONLY_SUBSETS. A press article ends with a date far
# too often for rule 2 to mean anything there, and news copy has no
# bibliography for rule 1 to find.
BIB_ONLY_SUBSETS: Set[str] = {"references"}
BIB_HEADING_FRACTION = 0.60
BIB_TAIL_FRACTION = 0.20
BIB_NEIGHBOURHOOD = 60
BIB_HEADINGS: Set[str] = {
    "bibliographie", "bibliographies", "bibliographie selective",
    "bibliographie sommaire", "references", "reference",
    "references bibliographiques", "bibliography", "select bibliography",
    "works cited", "sources", "sources et bibliographie",
}
# Citation cues, on folded text. The year class is deliberately wide (a
# reference list cites 17th-century editions) but still four digits, so an
# OCR page number cannot pass for one.
BIB_CUE_RE = re.compile(r"\b1[5-9]\d\d\b|\b20[0-4]\d\b|pp?\.\s*\d|\d+[-–—]\d+")
# A heading line, once numbering and decorative punctuation are stripped.
BIB_HEADING_TRIM = " \t\r*.:-–—_|0123456789"


def bibliography_start(folded: str) -> Optional[int]:
    """Character offset where the reference list begins, or ``None``.

    Only a heading past ``BIB_HEADING_FRACTION`` counts: "Sources" as a
    section of an argument, or "References" in a running header on page two,
    is not the end matter.
    """
    if not folded:
        return None
    floor = len(folded) * BIB_HEADING_FRACTION
    for m in re.finditer(r"[^\n]+", folded):
        if m.start() < floor:
            continue
        line = re.sub(r"\s+", " ", m.group(0)).strip(BIB_HEADING_TRIM).strip()
        if line in BIB_HEADINGS:
            return m.start()
    return None


def is_bibliographic(start: int, folded: str, bib_start: Optional[int]) -> bool:
    """Does the hit at ``start`` sit in the end matter rather than the text?"""
    if bib_start is not None and start >= bib_start:
        return True
    if not folded:
        return False
    if start < len(folded) * (1.0 - BIB_TAIL_FRACTION):
        return False
    lo = max(0, start - BIB_NEIGHBOURHOOD)
    hi = min(len(folded), start + BIB_NEIGHBOURHOOD)
    return bool(BIB_CUE_RE.search(folded[lo:hi]))


@dataclass
class Occurrence:
    """One matched form, located in one field of one item."""
    frame: str
    field: str
    start: int
    end: int
    quotable: bool          # False when the field is OCR and rights say no
    #: Within ``NEARBY_TOKENS`` of a retained core hit in the same field. A
    #: core hit is trivially near itself.
    near_core: bool = False


@dataclass
class RowMeta:
    """The metadata of one source row, parsed once.

    Shared by the dossier scan (``ItemScan``) and the whole-population
    coverage record (``ResearchMixin._observe_source``). They used to parse
    the same row twice under different rules — one kept the ``"Unknown"``
    country placeholder, the other dropped it; one de-duplicated bylines, the
    other did not — and every disagreement surfaced as a figure that did not
    reconcile with its neighbour.
    """
    o_id: str
    title: str
    iwac_url: str
    newspaper: str
    year: Optional[int]
    month: Optional[int]
    #: Stored Umm al-Qura month, 1–12, or None — never re-derived.
    hijri_month: Optional[int]
    #: Canonical country names; the ``"Unknown"`` placeholder is dropped,
    #: so an empty list means the row names no country.
    countries: List[str]
    #: Byline names, pipe-split and de-duplicated in order.
    authors: List[str]
    #: Language labels, pipe-split.
    languages: List[str]
    #: ``OCR_is_public`` read through ``is_public_flag`` — fails closed.
    ocr_public: bool


@dataclass
class RowScan:
    """What one pass over one source row yields, member or not."""
    #: The dossier record, or None when the row is not a member.
    rec: Optional["ItemScan"]
    meta: RowMeta
    #: Every core-pattern candidate per field, BEFORE the laity/state
    #: disambiguation — the coverage diagnostic's unvalidated "broad" count.
    broad_hits: Counter = field(default_factory=Counter)


@dataclass
class ItemScan:
    """Per-item intermediate produced by the single corpus scan.

    Extends the ``ArticleScan`` idea from ``generate_scary_terms.py`` with
    the item identity that block needs and this one cannot do without:
    scary-terms bundles are anonymous aggregates, while every panel here
    links back to an item page.
    """
    o_id: str
    subset: str
    title: str
    iwac_url: str
    year: Optional[int]
    countries: List[str]
    newspaper: str
    subjects: List[str]
    spatial: List[str]
    is_tagged: bool
    ocr_public: bool
    nb_mots: int
    #: Occurrences of a `membership_frames` frame — the "said" side of the
    #: tag-vs-text Venn. Hits in annotation-only frames do not count here.
    membership_hits: int = 0
    frame_counts: Dict[str, int] = field(default_factory=dict)
    occurrences: List[Occurrence] = field(default_factory=list)
    laity_demoted: int = 0
    #: The ``subject_ids`` / ``spatial_ids`` companions of ``subjects`` /
    #: ``spatial`` — what the actors and places views join on
    #: (``iwac_utils.resolve_linked_pairs``); empty on a frame without them.
    subject_ids: List[str] = field(default_factory=list)
    spatial_ids: List[str] = field(default_factory=list)
    extra: Dict[str, Any] = field(default_factory=dict)
    #: Content tokens inside ±COLLOCATE_WINDOW of a membership-frame match…
    window_tokens: Counter = field(default_factory=Counter)
    #: …and every other content token in the item. The two partition the
    #: item's vocabulary, which is what makes them a valid keyness pair.
    rest_tokens: Counter = field(default_factory=Counter)
    #: Gregorian and lunar month of publication, for the seasonality view.
    month: Optional[int] = None
    hijri_month: Optional[int] = None
    #: Flesch reading-ease and MATTR lexical richness, for the register
    #: view. `articles` only, and None wherever upstream declined to score
    #: — which it legitimately does for texts under the 50-token MATTR
    #: window and for the non-French items (see build_register).
    readability: Optional[float] = None
    richness: Optional[float] = None
    #: Byline names, pipe-split. `articles` only. Includes press agencies
    #: alongside journalists — these are bylines, not people.
    authors: List[str] = field(default_factory=list)
    #: Unfiltered word tokens in exactly the fields searched, for density.
    analyzed_words: int = 0
    #: Annotation-frame occurrences flagged ``near_core``, per frame — what
    #: the arenas view counts.
    nearby_frame_counts: Dict[str, int] = field(default_factory=dict)
    unresolved_hits: int = 0
    #: Which of ``MEMBERSHIP_ROUTES`` carried this item into the dossier —
    #: a displayed strength attribute, never a filter. See the constant.
    membership_route: str = ""
    #: A membership-frame hit in the TITLE. The strongest single signal the
    #: audit found: all 24 text-only members with one were judged relevant.
    title_hit: bool = False
    #: Text-only member whose every core full-text hit sits in the end
    #: matter — a citation of someone else's title, not a statement. Only
    #: ever computed for ``BIB_ONLY_SUBSETS``.
    bib_only: bool = False

    @property
    def said(self) -> bool:
        """Does the item use the dossier's own vocabulary at all?"""
        return self.membership_hits > 0


class ScanMixin:
    """``LaiciteGenerator``'s scan half. Mixed in by ``laicite.generator``."""


    def scan_all(self) -> List[ItemScan]:
        # A flag, not "is self.scans empty": an empty dossier is a finished
        # scan too, and re-entering would re-append every coverage record.
        if self._scanned:
            return self.scans

        tag_folded = fold_plain(self.lex.authority.get("subject_label", "Laïcité"))
        for subset, fields in SUBSET_FIELDS.items():
            df = load_dataset_safe(
                subset, repo_id=self.repo_id, columns=SUBSET_COLUMNS[subset],
                # A model named here before its columns are uploaded.
                optional=SENTIMENT_COLUMNS,
            )
            if df is None:
                raise RuntimeError(f"Failed to load '{subset}' subset")
            if subset == "audiovisual":
                if "source_type" not in df.columns:
                    raise RuntimeError("YouTube selection requires source_type")
                df = df[df["source_type"] == "youtube"]
            self.subset_totals[subset] = len(df)
            self.subset_fulltext[subset] = int(
                df["OCR"].fillna("").str.strip().ne("").sum()
            ) if "OCR" in df.columns else 0
            # The same fail-closed reading the per-row gate uses: a missing
            # flag is not a published one.
            self.subset_public[subset] = int(
                df["OCR_is_public"].map(is_public_flag).sum()
            ) if "OCR_is_public" in df.columns else 0
            if subset == "articles":
                self._sentiment_cols = resolve_sentiment_columns(df)

            self.logger.info(f"Scanning '{subset}' ({len(df)} rows)…")
            members = 0
            for row in iter_records(df):
                if subset == "articles":
                    self._tally_baseline_sentiment(row)
                scanned = self._scan_row(row, subset, fields, tag_folded)
                self._observe_source(row, subset, scanned)
                if scanned.rec is not None:
                    self.scans.append(scanned.rec)
                    members += 1
            self.logger.info(
                f"  '{subset}': {members} dossier members "
                f"(laity-demoted occurrences: {self.laity_by_subset[subset]}, "
                f"state-kept ambiguous: {self.state_by_subset[subset]})"
            )

        self._scanned = True
        self.logger.info(f"Scan complete: {len(self.scans)} dossier members total")
        return self.scans

    @staticmethod
    def _row_meta(row: Any) -> RowMeta:
        """Parse one row's metadata — the only place it is parsed."""
        year = extract_year(row.get("pub_date"))
        hijri = clean_int(row.get("hijri_month"))
        countries = normalize_country(row.get("country"), return_list=True)
        return RowMeta(
            o_id=clean_str(row.get("o:id")),
            title=clean_str(row.get("title")),
            iwac_url=clean_str(row.get("iwac_url")),
            newspaper=clean_str(row.get("newspaper")),
            year=int(year) if year else None,
            month=extract_month_num(row.get("pub_date")),
            hijri_month=hijri if hijri is not None and 1 <= hijri <= 12 else None,
            countries=[c for c in countries if c and c != "Unknown"],
            authors=list(dict.fromkeys(parse_pipe_separated(row.get("author")))),
            languages=parse_pipe_separated(row.get("language")),
            ocr_public=is_public_flag(row.get("OCR_is_public")),
        )

    def _scan_row(
        self,
        row: Any,
        subset: str,
        fields: List[Tuple[str, bool]],
        tag_folded: str,
    ) -> RowScan:
        meta = self._row_meta(row)
        subjects = parse_pipe_separated(row.get("subject"))
        is_tagged = any(fold_plain(s) == tag_folded for s in subjects)
        core_frames = set(self.lex.membership_frames)

        frame_counts: Dict[str, int] = defaultdict(int)
        occurrences: List[Occurrence] = []
        membership_hits = 0
        laity_demoted = 0
        unresolved_hits = 0
        broad_hits: Counter = Counter()
        texts: Dict[str, str] = {}
        folded_texts: Dict[str, str] = {}
        # Token index of every membership-frame hit, per field, so the
        # collocate windows can be cut after the whole field is scanned.
        hit_token_idx: Dict[str, List[int]] = defaultdict(list)
        field_tokens: Dict[str, List[str]] = {}
        positions = {}

        for column, is_public_column in fields:
            if column not in row:
                continue
            value = row.get(column)
            if not isinstance(value, str) or not value.strip():
                continue
            texts[column] = value
            folded = fold_preserving(value)
            folded_texts[column] = folded
            # One token list per field, plus a char→token index, so the
            # disambiguator can look at neighbours without re-tokenizing
            # per match.
            tokens, token_at = self._tokenize_with_offsets(folded)
            field_tokens[column] = tokens
            positions[column] = token_at
            quotable = is_public_column or meta.ocr_public

            for frame, pattern in self.lex.patterns.items():
                is_core = frame in core_frames
                ambiguous_forms = self.lex.ambiguous.get(frame, set())
                for m in pattern.finditer(folded):
                    if is_core:
                        # Counted before disambiguation: the coverage
                        # diagnostic's unvalidated candidate count.
                        broad_hits[column] += 1
                    span = (m.start(), m.end())
                    # Categories are independent: "école laïque" supplies
                    # both membership and schooling evidence. Suppressing
                    # overlap across categories erased the schooling hit.
                    # finditer still avoids duplicates within one category.
                    surface = m.group(0)
                    if surface in ambiguous_forms:
                        idx = token_at.get(m.start())
                        if idx is not None:
                            sense = self.lex.classify_ambiguous(tokens, idx)
                            if sense == "unresolved":
                                unresolved_hits += 1
                                continue
                            if sense == "laity":
                                laity_demoted += 1
                                self.laity_by_subset[subset] += 1
                                continue
                        self.state_by_subset[subset] += 1
                    frame_counts[frame] += 1
                    occurrences.append(Occurrence(
                        frame=frame, field=column,
                        start=span[0], end=span[1], quotable=quotable,
                    ))
                    if is_core:
                        membership_hits += 1
                        idx = token_at.get(m.start())
                        if idx is not None:
                            hit_token_idx[column].append(idx)

        if not is_tagged and membership_hits == 0:
            return RowScan(rec=None, meta=meta, broad_hits=broad_hits)

        # Proximity to a core hit, measured once and carried on the
        # occurrence. Anchors are sorted per field so each test is a bisect
        # rather than a pass over every core hit in a whole magazine.
        anchors = {col: sorted(idx) for col, idx in hit_token_idx.items()}
        for o in occurrences:
            at = positions[o.field].get(o.start)
            near = anchors.get(o.field) or []
            if at is not None and near:
                i = bisect_left(near, at - NEARBY_TOKENS)
                o.near_core = i < len(near) and near[i] <= at + NEARBY_TOKENS

        core = [o for o in occurrences if o.frame in core_frames]
        title_hit = any(o.field == "title" for o in core)
        route = membership_route(is_tagged, membership_hits)

        # Bibliography-only: a text-only member whose core evidence is
        # entirely somebody else's citation. A title hit or the curator's
        # tag settles the question on its own, so neither is second-guessed.
        bib_only = False
        if subset in BIB_ONLY_SUBSETS and not is_tagged and not title_hit:
            core_ocr = [o for o in core if o.field == "OCR"]
            folded_ocr = folded_texts.get("OCR", "")
            if core_ocr and folded_ocr:
                bib_start = bibliography_start(folded_ocr)
                bib_only = all(
                    is_bibliographic(o.start, folded_ocr, bib_start)
                    for o in core_ocr
                )

        window_tokens, rest_tokens = self._split_window_vocabulary(
            field_tokens, hit_token_idx)

        rec = ItemScan(
            o_id=meta.o_id,
            subset=subset,
            title=meta.title,
            iwac_url=meta.iwac_url,
            year=meta.year,
            countries=meta.countries,
            newspaper=meta.newspaper,
            subjects=subjects,
            spatial=parse_pipe_separated(row.get("spatial")),
            subject_ids=parse_pipe_separated(row.get("subject_ids")),
            spatial_ids=parse_pipe_separated(row.get("spatial_ids")),
            is_tagged=is_tagged,
            ocr_public=meta.ocr_public,
            nb_mots=clean_int(row.get("nb_mots")) or 0,
            membership_hits=membership_hits,
            frame_counts=dict(frame_counts),
            occurrences=occurrences,
            laity_demoted=laity_demoted,
            window_tokens=window_tokens,
            rest_tokens=rest_tokens,
            month=meta.month,
            hijri_month=meta.hijri_month,
            readability=clean_float(row.get("Lisibilite_OCR")),
            richness=clean_float(row.get("Richesse_Lexicale_OCR")),
            authors=meta.authors if subset == "articles" else [],
            analyzed_words=sum(len(tokens) for tokens in field_tokens.values()),
            unresolved_hits=unresolved_hits,
            membership_route=route,
            title_hit=title_hit,
            bib_only=bib_only,
            nearby_frame_counts=dict(Counter(
                o.frame for o in occurrences
                if o.near_core and o.frame not in core_frames)),
        )
        if subset == "documents":
            rec.extra = {
                "author": clean_str(row.get("author")),
                "type": clean_str(row.get("type")),
                "nb_pages": clean_int(row.get("nb_pages")) or 0,
                "description": clean_str(row.get("descriptionAI")),
                "pub_date": clean_str(row.get("pub_date")),
            }
        elif subset == "references":
            rec.extra = {
                "author": clean_str(row.get("author")),
                "resource_class": clean_str(row.get("o:resource_class")),
            }
        elif subset == "articles":
            rec.extra = {"sentiment": self._row_sentiment(row)}
        rec.extra["languages"] = meta.languages
        self.texts[(subset, rec.o_id)] = texts
        return RowScan(rec=rec, meta=meta, broad_hits=broad_hits)

    def _row_sentiment(self, row: pd.Series) -> Dict[str, Any]:
        """Pull the per-model AI sentiment off one `articles` row.

        Only the scored fields; the free-text justifications are never
        aggregated (the item page renders those straight from Omeka).
        Values are the raw French scale labels — the mapping to an ordinal
        belongs in the view, next to the axis it labels, not here.
        """
        out: Dict[str, Any] = {}
        for model, fields in self._sentiment_cols.items():
            entry: Dict[str, Any] = {}
            for key, column in fields.items():
                if not column or column not in row:
                    continue
                value = row.get(column)
                if value is None or (isinstance(value, float) and pd.isna(value)):
                    continue
                text = str(value).strip()
                if text:
                    entry[key] = text
            if entry:
                out[model] = entry
        return out

    def _tally_baseline_sentiment(self, row: pd.Series) -> None:
        """Fold one `articles` row into the corpus-wide sentiment baseline.

        Runs on every row, dossier member or not — that is the point: the
        baseline is what "laïcité coverage is more polemical than the press
        at large" is measured against.
        """
        readability = clean_float(row.get("Lisibilite_OCR"))
        richness = clean_float(row.get("Richesse_Lexicale_OCR"))
        for model, entry in self._row_sentiment(row).items():
            base = self._baseline_sentiment.setdefault(
                model, {"rated": 0, "polarity": Counter(),
                        "subjectivity": Counter(),
                        "register": defaultdict(_register_bucket)})
            base["rated"] += 1
            if entry.get("polarite"):
                base["polarity"][entry["polarite"]] += 1
            level = self._subjectivity_level(entry.get("subjectivite"))
            if level is not None:
                base["subjectivity"][level] += 1
                # The register comparison needs the corpus split by the
                # same subjectivity level as the dossier, not a single
                # corpus mean: the question is whether the polemical
                # register differs from the factual one *within* the
                # press at large too, or only inside this dossier.
                _register_add(base["register"][level], readability, richness)

    def _index_records(self) -> Optional[pd.DataFrame]:
        """The IWAC ``index`` authority file, loaded at most once.

        Three Phase 3 builders join against it (actors, places) and so does
        the collocate name-marking, which used to load it on its own. One
        load, one projection.
        """
        if self._index_loaded:
            return self._index_df
        self._index_loaded = True
        self._index_df = load_dataset_safe(
            "index",
            repo_id=self.repo_id,
            columns=["o:id", "Titre", "Titre alternatif", "Type", "Coordonnées"],
        )
        if self._index_df is None:
            self.logger.warning(
                "index subset unavailable — actors, places and entity-name "
                "marking will be empty")
        return self._index_df

    def _entity_tokens(self) -> Set[str]:
        """Tokens belonging to curated NAMED ENTITIES, from the index subset.

        The IWAC ``index`` is the collection's authority file: 2,843
        ``Personnes``, 686 ``Lieux``, 416 ``Organisations`` and 243
        ``Événements``, each a real catalogued entity. Reading names off it
        beats inferring them from capitalisation, which this generator tried
        first and abandoned — newspaper OCR is full of headings and all-caps
        tables of contents, so a mid-sentence-capitalisation test flagged
        10,514 tokens as names, most of them ordinary words.

        ``Sujets`` are deliberately NOT included: that is the research
        vocabulary (*Laïcité*, *Djihad*, *Charia*, *Excision*), and the
        repo's CLAUDE.md is explicit that it must never be filtered. Tokens
        appearing in a Sujets heading are subtracted even when some
        organisation's name also contains them, so the subject vocabulary
        wins every collision.
        """
        if self._entities is not None:
            return self._entities
        df = self._index_records()
        if df is None:
            self._entities = set()
            return self._entities

        named_types = {"Personnes", "Lieux", "Organisations", "Événements"}
        names: Set[str] = set()
        subjects: Set[str] = set()
        for _, row in df.iterrows():
            title = row.get("Titre")
            if not isinstance(title, str) or not title.strip():
                continue
            tokens = {
                t for t in ASCII_TOKEN_RE.findall(fold_plain(title))
                if len(t) >= MIN_TOKEN_LEN
            }
            kind = str(row.get("Type") or "")
            if kind in named_types:
                names |= tokens
            elif kind == "Sujets":
                subjects |= tokens
        self._entities = names - subjects
        self.logger.info(
            f"  authority names: {len(self._entities)} tokens from the index "
            f"(Sujets research vocabulary preserved)")
        return self._entities

    def _split_window_vocabulary(
        self,
        field_tokens: Dict[str, List[str]],
        hit_token_idx: Dict[str, List[int]],
    ) -> Tuple[Counter, Counter]:
        """Partition an item's content tokens into in-window and out-of-window.

        The two counters are a *partition*, which is what makes them a valid
        pair for a keyness test: every content token lands in exactly one.
        The reference is therefore the rest of the same documents, not the
        whole collection — so a collocate means "sits near the word, more
        than elsewhere in writing already about the word", which is the
        question the view asks. A whole-corpus reference would instead
        rediscover every way laïcité documents differ from the collection at
        large, which the other views already show.

        The lexicon's own surface forms are excluded from both sides: they
        are the selection criterion, so leaving them in would just echo the
        selectors back as their own top collocates.
        """
        window: Counter = Counter()
        rest: Counter = Counter()
        for column, tokens in field_tokens.items():
            hits = hit_token_idx.get(column) or []
            in_window: Set[int] = set()
            for idx in hits:
                lo = max(0, idx - COLLOCATE_WINDOW)
                hi = min(len(tokens), idx + COLLOCATE_WINDOW + 1)
                in_window.update(range(lo, hi))
            for i, token in enumerate(tokens):
                if len(token) < MIN_TOKEN_LEN or token in STOPWORDS:
                    continue
                if token in self.lex.extra_stopwords:
                    continue
                if token in self.lex.all_form_tokens:
                    continue
                (window if i in in_window else rest)[token] += 1
        return window, rest

    @staticmethod
    def _tokenize_with_offsets(folded: str) -> Tuple[List[str], Dict[int, int]]:
        """Token list plus a ``char offset → token index`` map."""
        tokens: List[str] = []
        token_at: Dict[int, int] = {}
        for i, m in enumerate(ASCII_TOKEN_RE.finditer(folded)):
            tokens.append(m.group(0))
            token_at[m.start()] = i
        return tokens, token_at
