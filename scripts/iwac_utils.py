#!/usr/bin/env python3
"""
IWAC Shared Utilities

Common functions used across IWAC data generation scripts.
This module centralizes duplicated code from the generator scripts. Since
issue #47 several sections live in their own modules — ``iwac_cells`` (cell
primitives), ``iwac_geo``, ``iwac_lda`` and ``iwac_sentiment`` — and are
re-exported here, so every name below still imports from ``iwac_utils``.

Functions:
- canonical_country: Canonical display form for a country name
- canonicalize_country_field: Apply canonical_country to a (possibly
  pipe-separated) DataFrame cell, preserving the original for None/NaN
- normalize_country: Normalize country values (handles |, ,, ; separators)
- first_country: The first (or first known) canonical country of a cell
- extract_year: Extract year from various date formats
- extract_month_num: Pull the 1–12 month number out of a "YYYY-MM[-DD]" date
- read_hijri_month: The row's stored (hijri_year, hijri_month), or None
- read_hijri: The same rule on raw cells, with an optional day
- parse_coordinates: Parse "lat, lng" or "lat lng" strings (or tuple/list)
- normalize_location_name: The one name-matching key (NFC, case, whitespace)
- build_entity_index: The index subset as name / id / coordinate lookups
- resolve_linked / resolve_linked_pairs: A linked cell's index entities,
  through its ``*_ids`` companion first (``linked_cells`` pairs them up)
- place_country_resolver: Place title -> the IWAC country it lies in
  (the ``Partie de`` walk), never the countries it is mentioned in
- compute_top_entities: Entities ranked by subject + place tag memberships
- lda_topic_id: An ``lda_topic_id`` cell as a topic id, or None
- dominant: The most common key of a Counter, ties broken by key
- parse_pipe_separated: Parse multivalue fields
- tokenize: Word-cloud tokenizer (lowercase, strip punctuation, drop
  stopwords and short tokens)
- parse_topk: Parse an "id:prob|id:prob|..." LDA mixture cell
- parse_top_words: Split an lda_topic_label chain into its top words
- aggregate_prevalence: Probability-weighted per-year topic prevalence
  from lda_topic_topk, with the captured mass reported un-normalised
- clean_str: Strip-and-cast a DataFrame cell, treating NaN/None as ""
- clean_float: Cast a DataFrame cell to float, or None for garbage
- load_dataset_safe: Load HuggingFace dataset with error handling
- iter_records: Row-wise iteration as plain dicts (the iterrows replacement)
- find_column: Find first matching column in DataFrame
- sentiment_columns: Candidate HF column names for one model x field
- resolve_sentiment_columns: Map canonical model ids onto the sentiment
  columns actually present, warning when a model resolves to nothing
- present_sentiment_models: The subset of those ids that actually resolved,
  for a payload's `models` array
- subjectivite_ordinal: Subjectivite label (or legacy number) -> 1..5
- save_json: Save JSON with mkdir and optional minification
- configure_logging: Standard logging setup
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import unicodedata
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

try:
    import numpy as np
    import pandas as pd
except ImportError:
    raise ImportError(
        "Required package not installed. Please run:\n"
        "pip install pandas"
    )


# =============================================================================
# Constants
# =============================================================================

DATASET_ID = "fmadore/islam-west-africa-collection-full"
"""Default Hugging Face dataset ID for IWAC.

Since 2026-07 this is the PRIVATE full mirror (it carries the OCR /
lemma_nostop / embedding columns the generators need; the public repo is a
projection without the full-text columns). Reading it requires a Hugging
Face token: `datasets` picks up the ``HF_TOKEN`` environment variable
automatically — set as a repo secret in CI, or locally via
``$env:HF_TOKEN`` / ``hf auth login``.
"""

SUBSETS = ["articles", "audiovisual", "documents", "images", "publications", "references", "index"]
"""Available subsets in the IWAC dataset."""

AUTHORITY_PLACEHOLDER_TYPE = "Notices d'autorité"
"""The index subset flags bibliographic authority placeholders with this
``Type``; entity lookups skip them so they never surface as entities."""


# =============================================================================
# Logging Configuration
# =============================================================================

def configure_logging(level: int = logging.INFO) -> logging.Logger:
    """
    Configure standard logging for IWAC scripts.

    Args:
        level: Logging level (default: logging.INFO)

    Returns:
        Logger instance for the calling module
    """
    logging.basicConfig(
        level=level,
        format='%(asctime)s - %(levelname)s - %(message)s'
    )
    return logging.getLogger(__name__)


# =============================================================================
# Shared CLI plumbing
# =============================================================================

def add_standard_args(
    parser: "argparse.ArgumentParser",
    minify_default: bool = True,
) -> "argparse.ArgumentParser":
    """
    Attach the CLI flags every generator shares: ``--repo``, ``--minify``
    (BooleanOptionalAction) and ``-v/--verbose``. Generator-specific flags
    stay at the call site; pair with :func:`parse_standard_args` to
    collapse the whole copy-pasted prologue.

    Args:
        parser: The generator's ArgumentParser.
        minify_default: Default for ``--minify`` (heavy fan-outs keep True).

    Returns:
        The same parser, for chaining.
    """
    parser.add_argument(
        "--repo",
        default=DATASET_ID,
        help="Hugging Face dataset repository ID (default: %(default)s)",
    )
    parser.add_argument(
        "--minify",
        action=argparse.BooleanOptionalAction,
        default=minify_default,
        help="Produce compact JSON (no indentation) (default: %(default)s)",
    )
    parser.add_argument(
        "-v", "--verbose",
        action="store_true",
        help="Set log level to DEBUG",
    )
    return parser


def parse_standard_args(parser: "argparse.ArgumentParser", with_logger: bool = False) -> Any:
    """``parse_args()`` + ``configure_logging`` keyed on ``-v`` — the
    shared epilogue of every generator's ``main()``.

    Returns the parsed namespace, or ``(args, logger)`` with
    ``with_logger=True`` for a generator that keeps the logger
    ``configure_logging`` returns in a module global.
    """
    args = parser.parse_args()
    logger = configure_logging(logging.DEBUG if args.verbose else logging.INFO)
    return (args, logger) if with_logger else args


# =============================================================================
# Re-exports from the split helper modules (issue #47)
# =============================================================================
#
# iwac_utils.py was 2,155 lines. Its cell primitives, geography, LDA and
# sentiment sections now live in their own modules, layered so that none of
# them imports this one: iwac_cells at the bottom, iwac_geo / iwac_lda /
# iwac_sentiment on top of it, and this module over all four. Every name is
# re-exported (the ``x as x`` form is the explicit re-export ruff honours), so
# ``from iwac_utils import …`` and ``iwac_utils.x`` are unchanged for every
# generator and test.

from iwac_cells import (  # noqa: E402
    FULL_DATE_RE as FULL_DATE_RE,
    _ISO_YEAR_RE as _ISO_YEAR_RE,
    extract_year as extract_year,
    _MONTH_NUM_PATTERN as _MONTH_NUM_PATTERN,
    extract_month_num as extract_month_num,
    HIJRI_COLUMNS as HIJRI_COLUMNS,
    read_hijri_month as read_hijri_month,
    read_hijri as read_hijri,
    parse_pipe_separated as parse_pipe_separated,
    clean_str as clean_str,
    clean_float as clean_float,
    clean_int as clean_int,
    _ISO8601_DURATION_RE as _ISO8601_DURATION_RE,
    _HMS_DURATION_RE as _HMS_DURATION_RE,
    parse_duration_seconds as parse_duration_seconds,
    row_duration_seconds as row_duration_seconds,
    is_unknown as is_unknown,
    clean_known_str as clean_known_str,
    clean_values as clean_values,
    reference_type as reference_type,
    top_n_pipe as top_n_pipe,
    find_column as find_column,
    is_public_flag as is_public_flag,
    fold_plain as fold_plain,
)
from iwac_geo import (  # noqa: E402
    IWAC_COUNTRIES as IWAC_COUNTRIES,
    COUNTRY_DISPLAY_OVERRIDES as COUNTRY_DISPLAY_OVERRIDES,
    canonical_country as canonical_country,
    canonicalize_country_field as canonicalize_country_field,
    parse_country_list as parse_country_list,
    normalize_country as normalize_country,
    first_country as first_country,
    _WHITESPACE_RUN as _WHITESPACE_RUN,
    normalize_location_name as normalize_location_name,
    _COORD_PATTERN as _COORD_PATTERN,
    parse_coordinates as parse_coordinates,
    MAX_PARTIE_DE_DEPTH as MAX_PARTIE_DE_DEPTH,
    build_partie_de_lookup as build_partie_de_lookup,
    resolve_focus_country as resolve_focus_country,
    place_country_resolver as place_country_resolver,
)
from iwac_lda import (  # noqa: E402
    lda_topic_id as lda_topic_id,
    parse_topk as parse_topk,
    parse_top_words as parse_top_words,
    aggregate_prevalence as aggregate_prevalence,
)
from iwac_sentiment import (  # noqa: E402
    POLARITE_ORDER as POLARITE_ORDER,
    CENTRALITE_ORDER as CENTRALITE_ORDER,
    _SENTIMENT_REGISTRY as _SENTIMENT_REGISTRY,
    SENTIMENT_MODELS as SENTIMENT_MODELS,
    SENTIMENT_MODEL_NAMES as SENTIMENT_MODEL_NAMES,
    SENTIMENT_FIELD_SUFFIXES as SENTIMENT_FIELD_SUFFIXES,
    SUBJECTIVITE_LABELS as SUBJECTIVITE_LABELS,
    subjectivite_ordinal as subjectivite_ordinal,
    sentiment_columns as sentiment_columns,
    _SENTIMENT_WARNED as _SENTIMENT_WARNED,
    resolve_sentiment_columns as resolve_sentiment_columns,
    present_sentiment_models as present_sentiment_models,
)


# =============================================================================
# Entity index
# =============================================================================

ENTITY_TYPE_ORDER: Tuple[str, ...] = (
    "Personnes",
    "Organisations",
    "Lieux",
    "Sujets",
    "Événements",
)
"""The five explorable index ``Type`` values, in the module's default order.

The order the shared entities panel (``shared/entities-panel.js``
``DEFAULT_ORDER``) and the dashboards' type filter use. A payload keyed by
type is emitted in this order so two generators feeding the same panel
cannot disagree about it; a block that wants another tab order (the index
overview puts places second) sets it on the client.
"""


def build_entity_index(
    df: Any,
    *,
    types: Optional[Iterable[str]] = None,
    aliases: bool = True,
    keep_row: bool = False,
    on_entity: Optional[Any] = None,
) -> Tuple[Dict[str, Dict[str, Any]], Dict[int, Dict[str, Any]], Dict[int, Tuple[float, float]]]:
    """The index subset as three lookups: name → entity, id → entity, Lieux coordinates.

    The one index lookup. Every generator that joins a tag, a byline or a
    provenance label to its authority record goes through here, so they
    all agree on which names match: four hand-written copies normalised
    keys four ways (raw and case-sensitive, lowercase without NFC, …) and
    the same tag linked in one block and not in the next.

    A name key is ``normalize_location_name`` of the title and, with
    ``aliases``, of every ``Titre alternatif``. **Titles are registered
    before any alias**, so another record's alias can never shadow a
    title; among titles, and among aliases, the first writer wins.
    Authority placeholders (``AUTHORITY_PLACEHOLDER_TYPE``) and rows
    without an id or a title are skipped; a ``Lieux`` row with parseable
    coordinates is recorded for the maps.

    ``types`` keeps only those ``Type`` values (a places-only join passes
    ``{"Lieux"}`` so a person's alias cannot capture a place name).

    The index's ``countries`` column is "countries this entity has been
    MENTIONED in", not "country this place is located in", so no country
    is recorded for a place — see :func:`place_country_resolver`.

    ``keep_row`` keeps the DataFrame row on the info dict (the aggregator's
    header builders read more columns later); ``on_entity(info)`` is called
    for every entity kept, so a caller can pick its targets in the same
    pass. Raises ``RuntimeError`` when the id / title / type columns are
    missing.

    Returns ``(entity_lookup, id_to_entity, lieux)`` — the last keyed by
    o_id with ``(lat, lng)`` values.
    """
    id_col = find_column(df, ["o:id", "id"])
    title_col = find_column(df, ["Titre", "dcterms:title"])
    type_col = find_column(df, ["Type"])
    if not (id_col and title_col and type_col):
        raise RuntimeError(
            f"index subset missing required columns: id={id_col}, title={title_col}, type={type_col}"
        )
    alt_col = find_column(df, ["Titre alternatif", "dcterms:alternative"]) if aliases else None
    coord_col = find_column(df, ["Coordonnées", "coordinates"])
    wanted = (
        {unicodedata.normalize("NFC", t) for t in types} if types is not None else None
    )

    entity_lookup: Dict[str, Dict[str, Any]] = {}
    id_to_entity: Dict[int, Dict[str, Any]] = {}
    lieux: Dict[int, Tuple[float, float]] = {}
    pending_aliases: List[Tuple[Any, Dict[str, Any]]] = []

    for _, row in df.iterrows():
        o_id = row.get(id_col)
        try:
            o_id = int(o_id)
        except (TypeError, ValueError):
            continue

        entity_type = unicodedata.normalize("NFC", clean_str(row.get(type_col)))
        if not entity_type or entity_type == AUTHORITY_PLACEHOLDER_TYPE:
            continue
        if wanted is not None and entity_type not in wanted:
            continue

        title = clean_str(row.get(title_col))
        if not title:
            continue

        info: Dict[str, Any] = {"o_id": o_id, "title": title, "type": entity_type}
        if keep_row:
            info["row"] = row

        key = normalize_location_name(title)
        if key:
            entity_lookup.setdefault(key, info)
        if alt_col:
            pending_aliases.append((row.get(alt_col), info))

        id_to_entity[o_id] = info

        if entity_type == "Lieux" and coord_col:
            coords = parse_coordinates(row.get(coord_col))
            if coords is not None:
                lieux[o_id] = (coords[0], coords[1])

        if on_entity is not None:
            on_entity(info)

    # Second pass, so an alias only ever fills a key no title claimed.
    for raw, info in pending_aliases:
        for alt in parse_pipe_separated(raw):
            alt_key = normalize_location_name(alt)
            if alt_key and alt_key not in entity_lookup:
                entity_lookup[alt_key] = info

    return entity_lookup, id_to_entity, lieux


def ids_column(field: str) -> str:
    """The id companion of a linked label column (``subject`` → ``subject_ids``)."""
    return f"{field}_ids"


def linked_cells(df: Any, field: Optional[str]) -> List[Tuple[Any, Any]]:
    """``(label_cell, ids_cell)`` per row of ``df`` for one linked field.

    Either side is ``None`` where the frame lacks that column (a frame old
    enough to have no ``*_ids``, or a projection that left one out), so the
    pairs feed :func:`resolve_linked` / :func:`resolve_linked_pairs`
    unchanged whatever the frame carries.
    """
    n = len(df)
    if not field:
        return [(None, None)] * n
    labels = df[field].tolist() if field in df.columns else [None] * n
    id_col = ids_column(field)
    ids = df[id_col].tolist() if id_col in df.columns else [None] * n
    return list(zip(labels, ids))


def _cell_ids(ids_cell: Any) -> List[int]:
    out: List[int] = []
    for raw in parse_pipe_separated(ids_cell):
        try:
            out.append(int(raw))
        except (TypeError, ValueError):
            continue
    return out


def resolve_linked_pairs(
    labels_cell: Any,
    ids_cell: Any,
    entity_lookup: Dict[str, Dict[str, Any]],
    id_to_entity: Dict[int, Dict[str, Any]],
) -> List[Tuple[str, Optional[Dict[str, Any]]]]:
    """Each value of one linked cell with the index entity it links to.

    **Ids first.** ``subject_ids`` / ``spatial_ids`` / ``author_ids`` … hold
    the Omeka ids of the linked items, so a value resolves through
    ``id_to_entity`` and two authorities sharing a title stay apart. An id
    that is not in ``id_to_entity`` resolves to ``None``: a classless stub
    outside the ``index`` subset, a placeholder record, or a type the
    caller's index left out. It is **never** re-matched by its label, which
    would hand the stub's items to whichever record happens to share its
    title.

    **Title only where the row has no ids** — a row whose values are all
    free-text literals, or a frame too old to carry the companion. Then
    each label goes through ``entity_lookup`` (``normalize_location_name``,
    titles before aliases), the pre-id behaviour.

    On the mirror (2026-11) the two columns align positionally whenever they
    have the same length: the upload writes both from the same values, and
    no label differed from its record's current title. They differ in
    length only where a row mixes links with free-text literals (the ids
    list then omits the literals and keeps the order). For those rows a
    label is paired with the linked entity whose title it names, and the
    remaining labels are literals (``None``).

    Returns ``[(label, info-or-None), …]`` in the cell's order, duplicates
    kept.
    """
    labels = parse_pipe_separated(labels_cell)
    ids = _cell_ids(ids_cell)
    if not ids:
        return [(label, entity_lookup.get(normalize_location_name(label))) for label in labels]
    if len(ids) == len(labels):
        return [(label, id_to_entity.get(o_id)) for label, o_id in zip(labels, ids)]

    pending = [info for info in (id_to_entity.get(o_id) for o_id in ids) if info is not None]
    pairs: List[Tuple[str, Optional[Dict[str, Any]]]] = []
    for label in labels:
        key = normalize_location_name(label)
        match = next(
            (info for info in pending if normalize_location_name(info["title"]) == key), None,
        )
        if match is not None:
            pending.remove(match)
        pairs.append((label, match))
    # A linked id whose label the cell does not carry still links the item.
    pairs.extend((info["title"], info) for info in pending)
    return pairs


def resolve_linked(
    labels_cell: Any,
    ids_cell: Any,
    entity_lookup: Dict[str, Dict[str, Any]],
    id_to_entity: Dict[int, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """The index entities one linked cell points at, ids first.

    :func:`resolve_linked_pairs` without the unmatched values: encounter
    order, duplicates kept (callers that count an item once per entity
    dedupe on ``o_id``).
    """
    return [
        info
        for _, info in resolve_linked_pairs(labels_cell, ids_cell, entity_lookup, id_to_entity)
        if info is not None
    ]


# =============================================================================
# Top entities by tag membership
# =============================================================================

TAG_FIELDS: Tuple[str, ...] = ("subject", "spatial")
"""The catalogue fields an item is tagged with an index entry through."""


def compute_top_entities(
    index_df: Optional[pd.DataFrame],
    frames: Any,
    top_n: int,
    *,
    types: Iterable[str] = ENTITY_TYPE_ORDER,
    fields: Iterable[str] = TAG_FIELDS,
) -> Dict[str, List[Dict[str, Any]]]:
    """Top ``top_n`` index entries per type, ranked by tagged items.

    ``frequency`` is the number of content items whose ``subject`` or
    ``spatial`` field links the entry — tag membership through the
    ``*_ids`` companions (:func:`resolve_linked`), with a whole-value
    ``index.Titre`` match only on rows that carry no ids. An item counts
    once per entry however many of its fields carry it.

    Not ``index.frequency``: that column counts every role an entity plays
    (``author``, ``creator``, ``publisher`` …), so a journalist ranked on
    their bylines and a newspaper on what it printed, while both panels
    reading this say the counts come from the catalogue's subject and
    place fields. ``first_occurrence`` / ``last_occurrence`` / ``countries``
    describe the same tagged items, so the tooltip and the bar agree.

    ``frames`` is ``{subset: DataFrame}`` (or an iterable of frames); a
    frame without any of ``fields`` contributes nothing. Rows with no
    title never reach the ranking, so ``top_n`` is always ``top_n`` named
    entries. Ties break on the title.

    Returns ``{type: [{o_id, title, frequency, first_occurrence?,
    last_occurrence?, countries?, thumbnail?}, …]}`` in ``types`` order.
    """
    type_order = list(types)
    result: Dict[str, List[Dict[str, Any]]] = {t: [] for t in type_order}
    if index_df is None or index_df.empty:
        return result

    lookup, by_id, _ = build_entity_index(
        index_df, types=type_order, aliases=False, keep_row=True,
    )
    tag_fields = list(fields)
    frame_list = list(frames.values()) if isinstance(frames, dict) else list(frames or [])

    counts: Counter = Counter()
    first: Dict[int, str] = {}
    last: Dict[int, str] = {}
    countries: Dict[int, Counter] = {}

    for df in frame_list:
        if df is None or df.empty:
            continue
        columns = [linked_cells(df, f) for f in tag_fields if f in df.columns]
        if not columns:
            continue
        n = len(df)
        dates = df["pub_date"].tolist() if "pub_date" in df.columns else [None] * n
        cells = df["country"].tolist() if "country" in df.columns else [None] * n

        for i in range(n):
            matched = set()
            for column in columns:
                labels, ids = column[i]
                for info in resolve_linked(labels, ids, lookup, by_id):
                    matched.add(info["o_id"])
            if not matched:
                continue
            date = clean_str(dates[i])[:10]
            dated = extract_year(date) is not None
            item_countries = {
                canonical_country(c) for c in clean_values(parse_pipe_separated(cells[i]))
            }
            for o_id in matched:
                counts[o_id] += 1
                if dated:
                    if o_id not in first or date < first[o_id]:
                        first[o_id] = date
                    if o_id not in last or date > last[o_id]:
                        last[o_id] = date
                if item_countries:
                    countries.setdefault(o_id, Counter()).update(item_countries)

    for entity_type in type_order:
        ranked = sorted(
            (o_id for o_id in counts if by_id[o_id]["type"] == entity_type),
            key=lambda o_id: (-counts[o_id], by_id[o_id]["title"]),
        )[:top_n]
        entries: List[Dict[str, Any]] = []
        for o_id in ranked:
            info = by_id[o_id]
            entry: Dict[str, Any] = {
                "o_id": o_id,
                "title": info["title"],
                "frequency": int(counts[o_id]),
            }
            if o_id in first:
                entry["first_occurrence"] = first[o_id]
                entry["last_occurrence"] = last[o_id]
            if o_id in countries:
                entry["countries"] = [
                    c for c, _ in sorted(countries[o_id].items(), key=lambda kv: (-kv[1], kv[0]))
                ]
            thumb = clean_str(info["row"].get("thumbnail"))
            if thumb:
                entry["thumbnail"] = thumb
            entries.append(entry)
        result[entity_type] = entries
    return result


# =============================================================================
# Small shared parsers
# =============================================================================

def dominant(counter: Any, default: Any = None) -> Any:
    """The most common key of a Counter-like mapping, ties broken by key.

    "Which country is this newspaper from" was ``most_common(1)`` in seven
    places, and ``most_common`` breaks a tie on insertion order — the row
    order of whatever snapshot was loaded — so a periodical split evenly
    between two countries could change country from one regeneration to
    the next. The smallest key (compared as a string, so a None key
    cannot raise) wins a tie here, deterministically. Non-positive counts
    are ignored; nothing left means ``default``.
    """
    best = None
    for key, count in counter.items():
        if count <= 0:
            continue
        if best is None or (-count, str(key)) < (-best[1], str(best[0])):
            best = (key, count)
    return default if best is None else best[0]


# =============================================================================
# Text / Tokenization
# =============================================================================

# Basic French stopwords — keep the list compact but cover the biggest
# high-frequency items. Extend here rather than pulling NLTK to avoid a
# runtime dependency. Shared by every generator that builds word clouds
# (collection-wide and per-issue), so the token vocabulary stays
# consistent across visualizations.
FR_STOPWORDS = set("""
a à ai ainsi ais ait alors après as au aucun aucune aussi autant autre autres
aux avait avant avec avoir ayant c ça car ce ceci cela celle celles celui
cent cependant certain certaine certaines certains ces cet cette ceux chacun
chaque chez ci comme comment d dans de depuis des du deux dès donc dont doux
du durant e elle elles en encore entre es est et étant été être eu eux
fait faire fois font h hors i il ils j je l la là laquelle le lequel les
lesquelles lesquels leur leurs lui m ma mais me même mes mien mienne miennes
miens moi moins mon n ne ni nos notre nous nouveau nouveaux nouvelle nouvelles
o on ont ou où oui par parce pas peu peut peuvent plus plusieurs plutôt pour
pourquoi puis qu quand que quel quelle quelles quels qui quoi s sa sans
se sera serait seront ses si sien sienne siennes siens soi soient sois soit
sommes son sont sous suis sur t ta tandis tant te tel telle telles tels tes
toi ton tous tout toute toutes très trois tu un une vais vas vers voici voilà
vos votre vous y
comme cette dans plus mais tout pour être avoir faire dire voir savoir pouvoir vouloir devoir
""".split())

# Additional IWAC-specific noise words that survived the generic list.
CUSTOM_STOPWORDS = set("""
article journal page pages numero numéro nombre date lieu monsieur madame
selon ainsi cependant effet toutefois outre certes ailleurs notamment
""".split())

STOPWORDS = FR_STOPWORDS | CUSTOM_STOPWORDS

# What STOPWORDS leaves in and ``tokenize`` drops as well: inflected
# auxiliaries, adverbs, prepositions, and the pieces an apostrophe leaves
# ("aujourd'hui", "jusqu'à"). Grammar only, like STOPWORDS: nothing about the
# corpus or about Islam belongs here. A separate set because the laïcité
# collocates and the organisation co-occurrence read STOPWORDS as their
# published definition, where "contre" beside "laïcité" is a finding.
FUNCTION_WORDS = set("""
avais avait avions aviez avaient avons avez aura auras aurons aurez auront
aurait aurais aurions auriez auraient eurent aient ayons ayez
étais était étions étiez étaient furent fussent serai seras serons serez
serais serions seriez seraient sommes êtes soyons soyez
fais faisait faisaient faisant fera feront ferait feraient faites faite fasse fassent
doit dois doivent devons devez devait devaient devra devront devrait devraient
peux pouvons pouvez pouvait pouvaient pourra pourront pourrait pourraient
puisse puissent pourrions pourrons
veut veux veulent voulons voulez voulait voulaient
falloir faut fallait faudra faudrait fallu vont
afin également déjà toujours beaucoup surtout seulement jamais ensuite enfin
bien mieux rien trop assez presque environ souvent parfois plutôt néanmoins
pourtant quant autour partout tellement vraiment
lors lorsque puisque quoique jusque contre devant derrière pendant envers
parmi malgré travers auprès hormis
quelque quelques quelqu chacune aucuns auquel auxquels auxquelles duquel
desquels desquelles nôtre nôtres vôtre vôtres leurs mêmes telles
aujourd jusqu lorsqu puisqu quoiqu presqu
""".split())

_strip_accents = str.maketrans("àâäéèêëîïôöùûüç", "aaaeeeeiioouuuc")

# With and without accents: OCR and capitals lose them ("meme", "etait").
_TOKENIZE_STOPWORDS = {
    form
    for word in STOPWORDS | FUNCTION_WORDS
    for form in (word, word.translate(_strip_accents))
}

# French prints a capital É as E, so one word reached the clouds twice
# ("etat" beside "état"). Only nouns whose unaccented form is no other word.
CAPITAL_E_WORDS = {
    word.translate(_strip_accents): word
    for word in """
        état états église églises école écoles éducation étudiant étudiants
        étudiante étudiantes étude études égypte économie édition éditions
        évangile évangiles émirat émirats énergie élection élections
    """.split()
}

# Unicode letter class — catches all accented Latin letters including
# œ, æ, ÿ, ñ that an ASCII-plus-diacritics class would miss. Common French
# words like cœur, sœur, œuvre, bœuf would otherwise fragment into sub-4-char
# tokens and vanish entirely from the counts.
TOKEN_RE = re.compile(r"[^\W\d_]+", re.UNICODE)


def tokenize(text: Any) -> List[str]:
    """Lowercase, strip punctuation, split on whitespace, drop stopwords
    (``STOPWORDS`` and ``FUNCTION_WORDS``) and short (< 4 char) tokens, and
    restore the accent a capital É lost. Non-string input returns an empty
    list.

    The shared word-cloud tokenizer. Inputs may be raw ``OCR`` (where the
    stopword set does the heavy lifting) or precomputed spaCy lemma
    columns (``lemma_nostop`` / ``lemma_text``), where stopwords are
    already gone and this mostly just splits and length-filters.
    """
    if not isinstance(text, str) or not text:
        return []
    return [
        CAPITAL_E_WORDS.get(tok, tok) for tok in TOKEN_RE.findall(text.lower())
        if len(tok) >= 4 and tok not in _TOKENIZE_STOPWORDS
    ]


# =============================================================================
# Dataset Loading
# =============================================================================

def _load_hf_dataset(**kwargs: Any) -> Any:
    """Import the heavyweight Hugging Face client only at the I/O boundary."""
    try:
        from datasets import load_dataset
    except ImportError as exc:
        raise ImportError(
            "Hugging Face dataset client not installed. Please run:\n"
            "pip install datasets huggingface-hub pyarrow"
        ) from exc
    if "revision" not in kwargs:
        kwargs["revision"] = dataset_revision(kwargs["path"], kwargs.get("token"))
    return load_dataset(**kwargs)


# A process-level memo, installed by ``run_all`` and nothing else. When it is
# None (every direct ``python scripts/generate_x.py`` invocation, and the whole
# test suite) ``load_dataset_safe`` does exactly what it always did: one load
# per call, nothing retained. See ``iwac_frames.FrameStore``.
_FRAME_STORE: Any = None
_DATASET_REVISIONS: Dict[str, str] = {}
_WRITTEN_OUTPUTS: set = set()
_EXPECTED_OUTPUTS: set = set()


def expect_item_outputs(directory: Path, ids: Iterable) -> None:
    """Declare eligible item files before rendering, independently of writes."""
    _EXPECTED_OUTPUTS.update(str((directory / f"{item_id}.json").resolve()) for item_id in ids)


def dataset_revision(repo_id: str, token: Optional[str] = None) -> str:
    """Resolve once per process; every subset and cache widening uses this SHA."""
    if repo_id not in _DATASET_REVISIONS:
        pinned = os.environ.get("IWAC_DATASET_REVISION") if repo_id == DATASET_ID else None
        if pinned:
            if not re.fullmatch(r"[0-9a-fA-F]{40}", pinned):
                raise ValueError("IWAC_DATASET_REVISION must be an immutable 40-hex commit SHA")
            _DATASET_REVISIONS[repo_id] = pinned
        else:
            from huggingface_hub import HfApi
            _DATASET_REVISIONS[repo_id] = HfApi(token=token).dataset_info(repo_id).sha
    return _DATASET_REVISIONS[repo_id]



def set_frame_store(store: Any) -> Any:
    """Install (or, with ``None``, remove) the process-level frame memo.

    Returns the previously installed store so a caller can restore it —
    which is what makes this safe to use from a test.
    """
    global _FRAME_STORE
    previous = _FRAME_STORE
    _FRAME_STORE = store
    return previous


#: When True, a subset that fails to load (or loads empty) raises for EVERY
#: caller, as though each had passed ``required=True``. ``run_all.py
#: --strict`` (what CI runs) turns it on: a generator that tolerates a missing
#: subset by writing an empty section is right for a hand run against a
#: partial mirror and wrong for a publication build, where a transient 5xx on
#: one subset used to produce an archive with seven empty sections that the
#: validator accepted and the data job published (V-05).
#:
#: Strict also makes a projected load raise on a column the subset lacks.
_STRICT_LOADS = False


def set_strict_loads(on: bool) -> bool:
    """Make every subset load ``required``, and every named column with it;
    returns the previous setting."""
    global _STRICT_LOADS
    previous = _STRICT_LOADS
    _STRICT_LOADS = bool(on)
    return previous


def strict_loads() -> bool:
    """Whether a failed subset load, or an absent column, is fatal."""
    return _STRICT_LOADS


# =============================================================================
# Public projection (issue #55)
# =============================================================================
#
# The generators read the PRIVATE mirror, whose rows carry two visibility
# columns the public dataset applies and drops: ``item_is_public`` (the Omeka
# item's own flag) and ``private_fields`` (the flat columns of this row built
# from an Omeka value that is private). Every output under asset/data is
# world-readable, so the loader applies the same projection once, for every
# generator, instead of each one remembering to (only On This Day did).

#: The two per-row visibility columns. The loader reads them alongside any
#: column projection and drops them again unless the caller asked for them.
VISIBILITY_COLUMNS: Tuple[str, ...] = ("item_is_public", "private_fields")

#: Content columns are NOT blanked when ``private_fields`` names them: the
#: generators use private full text for aggregate output (word frequencies,
#: keyness, embeddings neighbours), which is accepted, and every verbatim use
#: is gated per row on ``OCR_is_public``. Naming ``OCR`` there sets that flag
#: False instead, so the gate closes even if the two ever disagree upstream.
CONTENT_COLUMNS = frozenset({"OCR", "lemma_text", "lemma_nostop"})

_PROJECTION_WARNED: set = set()


def private_field_set(value: Any) -> set:
    """A ``private_fields`` cell (numpy array, list, pipe string or empty) as a set."""
    if value is None or isinstance(value, float):
        return set()
    if isinstance(value, str):
        return set(parse_pipe_separated(value))
    try:
        return {clean_str(v) for v in value if clean_str(v)}
    except TypeError:
        return set()


def apply_public_projection(df: pd.DataFrame, subset: str = "") -> pd.DataFrame:
    """Drop non-public rows and blank private cells, as the public dataset does.

    * A row whose ``item_is_public`` is not a real True is dropped (fails
      closed: a null flag is not a permission). Upstream's
      ``references --stale-rows keep`` marks rows that left Omeka this way so
      they are never republished; dropping them here keeps that promise.
    * Each column named in a row's ``private_fields`` is blanked on that row
      (``""`` for text columns, null otherwise), except the content columns.
    * ``"OCR"`` in ``private_fields`` forces ``OCR_is_public`` to False.

    A frame without the visibility columns (an old subset, a test fixture) is
    returned unfiltered, with a warning once per subset.
    """
    if df is None or df.empty:
        return df
    absent = [c for c in VISIBILITY_COLUMNS if c not in df.columns]
    if absent and subset not in _PROJECTION_WARNED:
        _PROJECTION_WARNED.add(subset)
        logging.getLogger(__name__).warning(
            "Subset '%s' carries no %s: its rows cannot be checked against "
            "the public projection.", subset or "?", ", ".join(absent))

    if "item_is_public" in df.columns:
        keep = df["item_is_public"].map(is_public_flag).astype(bool)
        if not keep.all():
            logging.getLogger(__name__).info(
                "Subset '%s': dropped %d non-public row(s)", subset, int((~keep).sum()))
            # Renumbered: every generator treats a loaded frame's labels as
            # its row positions (an embedding row, a ``related_articles``
            # cell), which a gap in the index would silently shift.
            df = df[keep.to_numpy()].reset_index(drop=True)

    if "private_fields" not in df.columns:
        return df
    rows_by_column: Dict[str, List[int]] = {}
    for pos, cell in enumerate(df["private_fields"].to_numpy()):
        for column in private_field_set(cell):
            rows_by_column.setdefault(column, []).append(pos)
    if not rows_by_column:
        return df

    df = df.copy(deep=False)       # copy-on-write: only blanked columns copy
    for column, positions in rows_by_column.items():
        if column in VISIBILITY_COLUMNS:
            continue
        target = "OCR_is_public" if column == "OCR" else column
        if (column in CONTENT_COLUMNS and column != "OCR") or target not in df.columns:
            continue
        hit = np.zeros(len(df), dtype=bool)
        hit[positions] = True
        series = df[target]
        if target == "OCR_is_public":
            df[target] = series.mask(hit, False)
        elif pd.api.types.is_string_dtype(series) or series.dtype == object:
            df[target] = series.mask(hit, "")
        else:
            df[target] = series.mask(hit)      # the dtype's own null
    return df


def load_dataset_safe(
    config_name: str,
    repo_id: str = DATASET_ID,
    token: Optional[str] = None,
    columns: Optional[List[str]] = None,
    required: bool = False,
    raw: bool = False,
    optional: Iterable[str] = (),
) -> Optional[pd.DataFrame]:
    """
    Load a HuggingFace dataset subset with error handling.

    Args:
        config_name: Name of the dataset subset/configuration
        repo_id: HuggingFace dataset repository ID
        token: Optional HuggingFace API token
        columns: Optional column projection. When set, only these columns are
            materialized into the pandas frame — pass it whenever a generator
            needs a handful of scalar fields, so the OCR text and the 768-dim
            embedding columns never get converted to Python objects (the
            pandas conversion, not the download, is where the memory goes).
            A requested column missing from the subset is skipped with a
            warning in a hand run and is an error under
            :func:`set_strict_loads`: a renamed column otherwise publishes an
            empty panel. List it in ``optional`` when the generator is right
            to do without it.
        required: Raise ``RuntimeError`` instead of returning ``None`` (or an
            empty frame) when the subset cannot be loaded. A generator whose
            whole output rests on one subset has nothing sensible to write
            without it — ``generate_wordcloud`` used to write an EMPTY payload
            and exit 0 in that case, which CI would then have published.
        raw: Skip the public projection (:func:`apply_public_projection`):
            keep non-public rows and private cells. Only for callers whose
            output is counts about the mirror itself, never its values
            (``generate_corpus_health``, ``run_all.privacy_evidence``).
        optional: Names in ``columns`` the subset may lack, strict or not.

    The projection is applied here, on every call, and never below: the
    frame store caches the raw frame, so a raw caller and a projected one
    share one conversion. With ``columns``, the two visibility columns are
    read alongside them and dropped again afterwards.

    Returns:
        Pandas DataFrame of the dataset, or None if loading fails and the
        subset is not ``required``

    Examples:
        >>> df = load_dataset_safe("articles")
        >>> df = load_dataset_safe("articles", columns=["o:id", "title", "pub_date"])
        >>> df = load_dataset_safe("index", repo_id="fmadore/islam-west-africa-collection")
    """
    want = columns
    if columns is not None and not raw:
        want = list(columns) + [c for c in VISIBILITY_COLUMNS if c not in columns]
    store = _FRAME_STORE
    if store is not None:
        frame = store.get(
            config_name, repo_id=repo_id, token=token,
            columns=want, required=required,
        )
    else:
        frame = _load_subset_frame(
            config_name, repo_id=repo_id, token=token,
            columns=want, required=required,
        )
    if frame is not None and columns is not None and _STRICT_LOADS:
        # The visibility columns have their own check (run_all.privacy_evidence).
        missing = sorted(
            set(columns) - set(frame.columns) - set(optional) - set(VISIBILITY_COLUMNS))
        if missing:
            raise RuntimeError(
                f"Subset '{config_name}' lacks column(s) this generator reads: {', '.join(missing)}"
            )
    if frame is None or raw:
        return frame
    frame = apply_public_projection(frame, config_name)
    if columns is not None:
        frame = frame[[c for c in columns if c in frame.columns]]
    return frame


def _load_subset_frame(
    config_name: str,
    repo_id: str = DATASET_ID,
    token: Optional[str] = None,
    columns: Optional[List[str]] = None,
    required: bool = False,
) -> Optional[pd.DataFrame]:
    """The unmemoized load — one download, one pandas conversion, nothing kept.

    :func:`load_dataset_safe` is the door every generator uses; this is what
    is behind it when no :class:`iwac_frames.FrameStore` is installed, and
    what the store itself calls on a miss. It returns the RAW frame: the
    public projection is the door's job.
    """
    logger = logging.getLogger(__name__)
    logger.info(f"Loading subset '{config_name}' from {repo_id}...")

    try:
        kwargs = {"path": repo_id, "name": config_name}
        if token:
            kwargs["token"] = token

        dataset = _load_hf_dataset(**kwargs)
        data = dataset["train"]
        if columns:
            keep = [c for c in columns if c in data.column_names]
            # The visibility columns are asked for by the door itself; their
            # absence is reported once by apply_public_projection.
            missing = sorted(set(columns) - set(keep) - set(VISIBILITY_COLUMNS))
            if missing:
                logger.warning(
                    f"Subset '{config_name}' lacks requested column(s): {missing}"
                )
            data = data.select_columns(keep)
        df = data.to_pandas()
        logger.info(f"Loaded {len(df)} records from '{config_name}'")

    except Exception as e:
        logger.error(f"Error loading subset '{config_name}': {e}")
        msg = str(e).lower()
        if any(hint in msg for hint in ("401", "403", "unauthorized", "gated", "authentication")):
            logger.error(
                f"'{repo_id}' is a PRIVATE dataset (since 2026-07) — a missing "
                "or unscoped token surfaces exactly like this. Set the HF_TOKEN "
                "environment variable (or run `hf auth login`) with a token "
                "that can read the private mirror."
            )
        if required or _STRICT_LOADS:
            raise RuntimeError(
                f"Required subset '{config_name}' could not be loaded from {repo_id}: {e}"
            ) from e
        return None

    if (required or _STRICT_LOADS) and df.empty:
        raise RuntimeError(f"Required subset '{config_name}' from {repo_id} is empty.")
    return df


# =============================================================================
# File I/O
# =============================================================================

def save_json(
    data: Any,
    path: Path,
    minify: bool = False,
    log: bool = True
) -> None:
    """
    Save data to JSON file with automatic directory creation.

    Args:
        data: Data to serialize to JSON
        path: Output file path
        minify: If True, produce compact JSON; if False, pretty-print
        log: If True, log the save operation

    Examples:
        >>> save_json({"key": "value"}, Path("output/data.json"))
        >>> save_json(data, Path("output/data.json"), minify=True)
    """
    logger = logging.getLogger(__name__)

    # Ensure parent directory exists
    path.parent.mkdir(parents=True, exist_ok=True)

    # Write JSON
    with path.open("w", encoding="utf-8") as f:
        if minify:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        else:
            json.dump(data, f, ensure_ascii=False, indent=2)

    _WRITTEN_OUTPUTS.add(str(path.resolve()))
    if log:
        try:
            size_kb = path.stat().st_size / 1024
            logger.info(f"Wrote {path} ({size_kb:.1f} KB)")
        except Exception:
            logger.info(f"Wrote {path}")


def iter_records(df: pd.DataFrame) -> List[Dict[str, Any]]:
    """
    Iterate a DataFrame row-wise as plain dicts.

    ``for row in iter_records(df)`` replaces ``for _, row in df.iterrows()``
    with no other change at the call site: a dict answers ``row.get(col)``,
    ``row[col]`` and ``col in row`` exactly as a Series does, and those three
    are all this codebase ever asks of a row.

    WHY, AND WHERE IT IS WORTH IT (Tier 8 / P9)
    -------------------------------------------
    ``iterrows`` builds a fresh ``pd.Series`` per row - an index, a dtype
    negotiation and an object allocation for each of the 12k rows in
    ``articles``. ``to_dict("records")`` does the transpose once in pandas'
    own C loop and hands back ordinary dicts.

    **It is not a free win, and the audit's blanket "replace the 55 sites"
    would have been the wrong change.** Measured on a 12k x 46 frame, the
    answer depends entirely on how many columns the loop body reads per row,
    because ``to_dict`` pays its whole cost up front while ``iterrows``
    amortises the Series across the reads:

        1 column read per row   iterrows 0.26s   records 0.30s   (WORSE)
        5                       iterrows 0.32s   records 0.31s   (a wash)
        15                      iterrows 0.49s   records 0.31s   (64%)
        46                      iterrows 1.89s   records 0.65s   (35%)

    So this is for the wide readers - the dashboard aggregator (11 columns),
    the article fan-out (14), the sentiment atlas (10), the laicite scan
    (every text field, per row). The narrow ones - ``aggregate_prevalence``
    reads two columns, the index-subset scans read two or three - were
    converted and then converted BACK, because there they cost more than
    they saved. Where a narrow loop is genuinely hot, the fix is the
    column-list ``zip`` form (see ``_scan_newspapers`` in
    generate_collection_overview.py, 3.4x on the same data), not this.

    It also removes a correctness trap rather than only a cost. ``iterrows``
    collapses each row to ONE dtype, so a frame with any float column
    returns its int columns as floats too. ``to_dict("records")`` keeps each
    column's own dtype.

    The trade is memory: the whole frame becomes dicts at once instead of one
    row at a time. For these frames - already resident, values shared by
    reference - that is bounded. Do not reach for it on something streamed.
    """
    return df.to_dict("records")


def generate_timestamp() -> str:
    """
    Generate ISO format timestamp for metadata.

    Returns:
        ISO format timestamp string with 'Z' suffix

    Examples:
        >>> generate_timestamp()
        "2023-05-15T10:30:00Z"
    """
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def create_metadata_block(
    total_records: int,
    data_source: str = DATASET_ID,
    **extra_fields: Any
) -> Dict[str, Any]:
    """
    Create a standard metadata block for JSON output files.

    Args:
        total_records: Total number of records processed
        data_source: Data source identifier
        **extra_fields: Additional metadata fields

    Returns:
        Dictionary with metadata

    Examples:
        >>> create_metadata_block(1000, countries=["Benin", "Togo"])
        {"totalRecords": 1000, "dataSource": "...", "generatedAt": "...", "countries": [...]}
    """
    metadata = {
        "totalRecords": total_records,
        "dataSource": data_source,
        "generatedAt": generate_timestamp(),
        **extra_fields
    }
    return metadata
