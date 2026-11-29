#!/usr/bin/env python3
"""IWAC geography — countries, coordinates and the place → country walk.

- ``IWAC_COUNTRIES`` and the country canonicalisation family
  (``canonical_country``, ``canonicalize_country_field``,
  ``parse_country_list``, ``normalize_country``, ``first_country``)
- ``normalize_location_name``: the one name-matching key
- ``parse_coordinates``: ``index.Coordonnées`` cells
- ``build_partie_de_lookup`` / ``resolve_focus_country`` /
  ``place_country_resolver``: the ``Partie de`` walk

Split out of ``iwac_utils.py`` (issue #47), which re-exports every name here.
"""


import re
import unicodedata
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

try:
    import pandas as pd
except ImportError:
    raise ImportError(
        "Required package not installed. Please run:\n"
        "pip install pandas"
    )


from iwac_cells import clean_str, find_column, fold_plain, is_unknown, parse_pipe_separated


# =============================================================================
# Countries the collection covers
# =============================================================================

IWAC_COUNTRIES = ["Bénin", "Burkina Faso", "Côte d'Ivoire", "Niger", "Nigeria", "Togo"]
"""The six countries the collection covers, in the canonical spellings
:func:`canonical_country` produces and ``asset/geo/iwac-countries.geojson``
keys on.

One list: the spatial generator restated it as ``FOCUS_COUNTRIES`` and four
generators counted a raw ``country`` cell without canonicalising at all, so
"Benin", "Bénin" and "benin" could land in three different buckets of the
same chart.
"""


# =============================================================================
# Country/Location Normalization
# =============================================================================

# Canonical spellings for country names that ``str.title()`` would mangle —
# notably anything with apostrophes ("Cote D'Ivoire") or accents we want to
# preserve. Keys are lowercased; values are the desired display form.
COUNTRY_DISPLAY_OVERRIDES: Dict[str, str] = {
    "cote d'ivoire":  "Côte d'Ivoire",
    "côte d'ivoire":  "Côte d'Ivoire",
    "cote divoire":   "Côte d'Ivoire",
    "ivory coast":    "Côte d'Ivoire",
    "burkina faso":   "Burkina Faso",
    "benin":          "Bénin",
    "bénin":          "Bénin",
    "niger":          "Niger",
    "nigeria":        "Nigeria",
    "togo":           "Togo",
}


def canonical_country(name: str) -> str:
    """Apply IWAC display overrides on top of ``str.title()``.

    ``str.title()`` re-capitalizes after every non-letter, so
    ``"côte d'ivoire".title() == "Côte D'Ivoire"`` — ugly. This helper
    returns the canonical IWAC spelling for known names and falls back
    to the title-cased input for anything else.
    """
    s = str(name).strip()
    if not s:
        return s
    key = unicodedata.normalize('NFC', s.lower())
    if key in COUNTRY_DISPLAY_OVERRIDES:
        return COUNTRY_DISPLAY_OVERRIDES[key]
    return s.title()


def canonicalize_country_field(value: Any) -> Any:
    """Map a DataFrame country cell to its canonical form.

    Handles the three shapes the cell can take:
      - None / NaN / empty → returned unchanged (so pandas apply() keeps
        the column dtype sane)
      - Pipe-separated string → canonicalized per segment and rejoined
      - Plain string → canonicalized

    Used by every generator that reads the ``country`` / ``countries``
    columns and wants a stable display form before aggregating.
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return value
    s = str(value)
    if not s.strip():
        return value
    if "|" in s:
        return "|".join(
            canonical_country(p) for p in s.split("|") if p.strip()
        )
    return canonical_country(s)


def parse_country_list(value: Any) -> List[str]:
    """The distinct canonical countries of a pipe-separated cell, in order.

    For the index's computed ``countries`` column, which upstream writes as
    the pipe-join of every country COMBINATION its scan met rather than of
    the countries themselves: an item filed under "Bénin|Burkina Faso" adds
    that pair as one member, so "Burkina Faso" arrives as
    ``Bénin|Bénin|Burkina Faso|Bénin|Burkina Faso|Côte d'Ivoire|…`` — 37
    segments naming six countries, and the Index table printed all 37.

    The six collection countries come first in :data:`IWAC_COUNTRIES` order;
    anything else follows, sorted without regard to accents.
    """
    seen: Dict[str, None] = {}
    for part in parse_pipe_separated(value):
        name = canonical_country(part)
        if name:
            seen.setdefault(name, None)
    rank = {name: i for i, name in enumerate(IWAC_COUNTRIES)}
    return sorted(seen, key=lambda c: (rank.get(c, len(rank)), fold_plain(c)))


def normalize_country(
    value: Any,
    return_list: bool = True,
    unknown_value: str = "Unknown"
) -> Union[List[str], str]:
    """
    Normalize country values to a consistent format.

    Handles:
    - None/NaN values -> returns unknown_value
    - Lists/tuples -> normalizes each element
    - Strings with separators (|, ,, ;, /) -> splits and normalizes

    Args:
        value: The country value to normalize
        return_list: If True, always return a list; if False, return single string
        unknown_value: Value to use for missing/empty data

    Returns:
        List of normalized country names (if return_list=True) or single string

    Examples:
        >>> normalize_country("Benin")
        ["Bénin"]
        >>> normalize_country("benin|togo")
        ["Bénin", "Togo"]
        >>> normalize_country("cote d'ivoire")
        ["Côte d'Ivoire"]
        >>> normalize_country(None)
        ["Unknown"]
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return [unknown_value] if return_list else unknown_value

    if isinstance(value, (list, tuple)):
        countries = [canonical_country(c) for c in value if str(c).strip()]
        result = countries if countries else [unknown_value]
        return result if return_list else (result[0] if len(result) == 1 else ", ".join(result))

    country_str = str(value).strip()
    if not country_str:
        return [unknown_value] if return_list else unknown_value

    # Handle multiple countries separated by common delimiters
    for sep in ["|", ";", ",", "/"]:
        if sep in country_str:
            countries = [canonical_country(c) for c in country_str.split(sep) if c.strip()]
            result = countries if countries else [unknown_value]
            return result if return_list else (result[0] if len(result) == 1 else ", ".join(result))

    result = canonical_country(country_str)
    return [result] if return_list else result


def first_country(value: Any, *, skip_unknown: bool = False) -> str:
    """The canonical first country of a pipe-separated cell, or ``""``.

    Two rules, both deliberate, which is why this is one function with a
    switch rather than two copies that drift:

    * default — the FIRST segment, or ``""`` when that first segment is a
      placeholder (``is_unknown``). An item whose cell opens with
      "Unknown" is filed under no country: the dashboards and the topic /
      template summaries ask "where is this item filed".
    * ``skip_unknown=True`` — the first KNOWN segment. Keyness asks "which
      country corpus does this item join", and an item naming a real
      country after a placeholder joins that country's.

    Splits on ``|`` only — the dataset's one multi-value separator — and
    canonicalises the answer (``canonical_country``), so "Benin" and
    "Bénin" land in one bucket.
    """
    for segment in parse_pipe_separated(value):
        if not is_unknown(segment):
            return canonical_country(segment)
        if not skip_unknown:
            return ""
    return ""


_WHITESPACE_RUN = re.compile(r"\s+")


def normalize_location_name(name: str) -> str:
    """
    The one key every name-to-entity join matches on.

    Applies:
    - Unicode NFC normalization
    - Lowercase conversion
    - Whitespace stripping, and every internal whitespace run collapsed to
      one space

    Both sides of a join must go through this, which is the point of it
    being one function: four generators used to build their own index
    lookups — one raw and case-sensitive, one lowercasing and collapsing
    whitespace without NFC, two through this — so the same tag linked to
    its authority record in one block and not in another.

    Args:
        name: Location name to normalize

    Returns:
        Normalized location name string

    Examples:
        >>> normalize_location_name("  Abidjan  ")
        "abidjan"
        >>> normalize_location_name("Côte d'Ivoire")
        "côte d'ivoire"
        >>> normalize_location_name("Abdoulaye   Wade")
        "abdoulaye wade"
    """
    if not name:
        return ""
    return _WHITESPACE_RUN.sub(" ", unicodedata.normalize('NFC', str(name).strip().lower()))


# =============================================================================
# Coordinate Parsing
# =============================================================================

_COORD_PATTERN = re.compile(r'(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)')


def parse_coordinates(value: Any) -> Optional[Tuple[float, float]]:
    """
    Parse coordinates into a (lat, lng) tuple.

    Accepted input shapes:
      - ``"lat, lng"``  — comma-separated string (with or without space)
      - ``"lat lng"``   — whitespace-separated string
      - ``(lat, lng)`` / ``[lat, lng]`` — 2-element tuple or list

    Returns ``None`` for anything that doesn't parse cleanly, or for
    coordinates outside the valid geographic range (|lat| > 90 or
    |lng| > 180).

    Examples:
        >>> parse_coordinates("12.34, -56.78")
        (12.34, -56.78)
        >>> parse_coordinates("12.34 -56.78")
        (12.34, -56.78)
        >>> parse_coordinates((12.34, -56.78))
        (12.34, -56.78)
        >>> parse_coordinates("invalid")
        None
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None

    if isinstance(value, (tuple, list)) and len(value) == 2:
        try:
            lat = float(value[0])
            lng = float(value[1])
        except (TypeError, ValueError):
            return None
        if -90 <= lat <= 90 and -180 <= lng <= 180:
            return (lat, lng)
        return None

    s = str(value).strip()
    if not s:
        return None

    match = _COORD_PATTERN.search(s)
    if not match:
        return None
    try:
        lat = float(match.group(1))
        lng = float(match.group(2))
    except ValueError:
        return None
    if -90 <= lat <= 90 and -180 <= lng <= 180:
        return (lat, lng)
    return None


# =============================================================================
# Place → country (the ``Partie de`` walk)
# =============================================================================

# ``Partie de`` chains are shallow (place → region → country) but guard
# against cycles / malformed data anyway.
MAX_PARTIE_DE_DEPTH = 6


def build_partie_de_lookup(index_df: Optional[pd.DataFrame]) -> Dict[str, str]:
    """Normalized index title → that record's raw ``Partie de`` cell.

    First writer wins; an index without the column gives an empty map, and
    every place then resolves only if it is itself one of the countries.
    """
    out: Dict[str, str] = {}
    if index_df is None or index_df.empty:
        return out
    title_col = find_column(index_df, ["Titre", "dcterms:title"])
    partie_col = find_column(index_df, ["Partie de"])
    if not title_col or not partie_col:
        return out
    for title, parent in zip(index_df[title_col].tolist(), index_df[partie_col].tolist()):
        title = clean_str(title)
        if title:
            out.setdefault(normalize_location_name(title), clean_str(parent))
    return out


def resolve_focus_country(
    title: str,
    partie_de_by_key: Dict[str, str],
    focus_set: Optional[Dict[str, str]] = None,
) -> Optional[str]:
    """Walk the ``Partie de`` chain until a focus country is reached.

    ``partie_de_by_key`` is :func:`build_partie_de_lookup`'s map;
    ``focus_set`` maps normalized country names to their canonical
    spelling (default: :data:`IWAC_COUNTRIES`). The location's own title
    counts too (the six countries are themselves Lieux entries). None when
    the chain ends, loops or leaves the collection's countries — a place in
    France has no IWAC country, and must not be given one.
    """
    if focus_set is None:
        focus_set = {normalize_location_name(c): c for c in IWAC_COUNTRIES}
    seen = set()
    current = title
    for _ in range(MAX_PARTIE_DE_DEPTH):
        key = normalize_location_name(current)
        if not key or key in seen:
            return None
        seen.add(key)
        canon = focus_set.get(normalize_location_name(canonical_country(current)))
        if canon:
            return canon
        parents = parse_pipe_separated(partie_de_by_key.get(key, ""))
        if not parents:
            return None
        current = parents[0]
    return None


def place_country_resolver(
    index_df: Optional[pd.DataFrame],
    countries: Iterable[str] = IWAC_COUNTRIES,
) -> Any:
    """``country_of(place_title) -> Optional[str]`` over one index snapshot.

    THE place → country lookup. The index's ``countries`` column lists the
    countries whose press MENTIONS an entity, so ``countries[0]`` of a place
    is usually "Bénin" — the most-catalogued press — whatever the place is.
    Three generators read it that way; the index overview had already
    dropped it from its own map for exactly that reason. This resolves the
    country the place is located IN, through ``Partie de``, or None when it
    is not in (or under) one of ``countries``.

    Memoized per normalized title, so it is cheap to call per tag.
    """
    partie = build_partie_de_lookup(index_df)
    focus = {normalize_location_name(c): c for c in countries}
    cache: Dict[str, Optional[str]] = {}

    def country_of(title: Any) -> Optional[str]:
        text = clean_str(title)
        key = normalize_location_name(text)
        if not key:
            return None
        if key not in cache:
            cache[key] = resolve_focus_country(text, partie, focus)
        return cache[key]

    return country_of
