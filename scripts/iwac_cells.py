#!/usr/bin/env python3
"""IWAC cell primitives — the bottom layer of the shared helpers.

What every other helper module parses a DataFrame cell with: dates and the
stored Hijri columns, pipe-separated multi-values, the NaN-safe ``clean_*``
casts, the unknown-value test, ``find_column``, the rights flag and the
accent fold. It imports no other ``iwac_*`` module, so ``iwac_geo``,
``iwac_lda`` and ``iwac_sentiment`` can build on it without a cycle.

Split out of ``iwac_utils.py`` (issue #47), which re-exports every name here:
``from iwac_utils import clean_str`` keeps working, and is still the
spelling generators should use.
"""


import math
import numbers
import re
import unicodedata
from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

try:
    import pandas as pd
except ImportError:
    raise ImportError(
        "Required package not installed. Please run:\n"
        "pip install pandas"
    )



# =============================================================================
# Date Extraction
# =============================================================================

FULL_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
"""Strict ISO full date (YYYY-MM-DD, anchored) with year/month/day groups.

Strict: rejects year-only / year-month values and anything with a time
suffix. (corpus-health's coverage metric deliberately keeps its looser
prefix match — see generate_corpus_health.py.)"""


# Nearly every date in this dataset is "YYYY", "YYYY-MM" or "YYYY-MM-DD".
# `pd.to_datetime` on a single scalar is a full parser invocation, and
# `extract_year` is called from ~40 sites, several passes deep over 12k
# rows. Matching the ISO shape first answers the common case in
# microseconds and hands everything else to pandas unchanged, so the
# OUTPUT is identical and only the path taken differs.
_ISO_YEAR_RE = re.compile(r"^(\d{4})(?:-\d{2}(?:-\d{2})?)?$")


def extract_year(
    value: Any,
    min_year: int = 1800,
    max_year: int = 2100
) -> Optional[int]:
    """
    Extract year from various date formats.

    Handles:
    - datetime/Timestamp objects
    - Strings in YYYY-MM-DD, YYYY-MM, or YYYY format
    - Integer/float year values

    Args:
        value: Date value to extract year from
        min_year: Minimum valid year (default: 1800)
        max_year: Maximum valid year (default: 2100)

    Returns:
        Year as integer, or None if extraction fails

    Examples:
        >>> extract_year("2023-05-15")
        2023
        >>> extract_year("2023")
        2023
        >>> extract_year(datetime(2023, 5, 15))
        2023
        >>> extract_year("invalid")
        None
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None

    try:
        # Handle datetime objects
        if isinstance(value, (pd.Timestamp, datetime)):
            year = value.year
            if min_year <= year <= max_year:
                return year
            return None

        # Handle strings
        if isinstance(value, str):
            value = value.strip()
            if not value:
                return None

            # ISO first — see _ISO_YEAR_RE.
            iso = _ISO_YEAR_RE.match(value)
            if iso:
                year = int(iso.group(1))
                return year if min_year <= year <= max_year else None

            # Try pandas datetime parsing
            dt = pd.to_datetime(value, errors='coerce')
            if pd.notna(dt):
                year = dt.year
                if min_year <= year <= max_year:
                    return year

            # Try extracting 4-digit year with regex
            year_match = re.search(r'\b(19|20)\d{2}\b', value)
            if year_match:
                year = int(year_match.group())
                if min_year <= year <= max_year:
                    return year

        # Handle numeric values — any real number, numpy's included.
        # `isinstance(value, (int, float))` missed numpy.int64 (the dtype the
        # pipeline's nullable int64 columns hand back cell by cell), which
        # then fell through to pd.to_datetime below, which reads a bare
        # integer as NANOSECONDS since the epoch: extract_year(np.int64(2020))
        # returned 1970. A number is a year or nothing; it never reaches the
        # datetime fallback.
        elif isinstance(value, numbers.Real) and not isinstance(value, bool):
            number = float(value)
            if math.isnan(number) or math.isinf(number):
                return None
            year = int(number)
            return year if min_year <= year <= max_year else None

        # Try generic datetime conversion
        dt = pd.to_datetime(value, errors='coerce')
        if pd.notna(dt):
            year = dt.year
            if min_year <= year <= max_year:
                return year

    # Narrowed from a bare `except Exception`. What can actually be raised
    # here is a bad value (ValueError), a type pandas will not take
    # (TypeError), or an out-of-range timestamp (OverflowError) — a bare
    # catch also swallowed a KeyboardInterrupt, or a bug in this function,
    # and returned None as though the date were simply unparseable.
    except (ValueError, TypeError, OverflowError):
        pass

    return None


_MONTH_NUM_PATTERN = re.compile(r"^\d{4}-(\d{2})")


def extract_month_num(date_str: Any) -> Optional[int]:
    """Pull a 1–12 month number out of an ISO-ish ``YYYY-MM[-DD]`` date.

    Returns ``None`` for bare year strings (``"1995"``), empty / NaN
    inputs, or anything where the month segment is not a valid 1–12
    integer.
    """
    if date_str is None or (isinstance(date_str, float) and pd.isna(date_str)):
        return None
    s = str(date_str)
    if not s:
        return None
    m = _MONTH_NUM_PATTERN.match(s)
    if not m:
        return None
    try:
        n = int(m.group(1))
    except (TypeError, ValueError):
        return None
    if 1 <= n <= 12:
        return n
    return None


# The Hijri columns the dataset ships beside ``pub_date``, written
# upstream by ``calculate_hijri_dates.py`` from the Umm al-Qura tables.
# Read, never recomputed: the browser's ICU tables disagree with these on
# ~75% of this collection's pre-2000 days, which at a month-granularity
# grid moved 0.78% of items into the wrong lunar month back when the
# client did the conversion itself.
#
# Present on ``articles``, ``publications``, ``documents``,
# ``audiovisual`` and ``images``. ``references`` is excluded upstream on
# purpose — an academic imprint date has no meaningful lunar reading.
HIJRI_COLUMNS = ("hijri_year", "hijri_month", "hijri_day")


def read_hijri_month(row: Any, cols: Dict[str, Optional[str]]
                     ) -> Optional[Tuple[int, int]]:
    """The row's stored ``(hijri_year, hijri_month)``, or None.

    None means the dataset left the conversion empty, which it does for
    every ``pub_date`` that is not a complete ``YYYY-MM-DD`` — the same
    rows a day-precision extractor already drops.

    Goes through ``int()`` inside the guard rather than trusting the
    column dtype. The pipeline stores them nullable ``int64``, but
    revisions published before its canonical types had ``float64`` on
    several subsets. Pandas widens them to float on read anyway wherever
    a partial date leaves a null, and returns numpy ``int64`` where none
    does. ``int(nan)`` raises ``ValueError``, which is caught here.
    """
    y_col, m_col = cols.get("hijri_year"), cols.get("hijri_month")
    if not y_col or not m_col:
        return None
    return read_hijri(row.get(y_col), row.get(m_col))


def read_hijri(year: Any, month: Any, *day: Any) -> Optional[Tuple[int, ...]]:
    """Stored Hijri cells → ``(year, month)`` or, given a day, ``(year,
    month, day)``; None when any cell is empty, garbage or out of range.

    The one rule behind :func:`read_hijri_month` and On This Day's day
    keys: each cell through ``int()`` inside the guard (see
    ``read_hijri_month`` for why the dtype cannot be trusted), year > 0,
    month 1-12, day 1-30.
    """
    try:
        parts = tuple(int(v) for v in (year, month, *day))
    except (TypeError, ValueError):
        return None
    if parts[0] <= 0 or not 1 <= parts[1] <= 12:
        return None
    if len(parts) > 2 and not 1 <= parts[2] <= 30:
        return None
    return parts



# =============================================================================
# Multi-Value Field Parsing
# =============================================================================

def parse_pipe_separated(value: Any) -> List[str]:
    """
    Parse pipe-separated values into a list of trimmed strings.

    Args:
        value: Value to parse (string, list, or None)

    Returns:
        List of trimmed strings (empty list if no valid values)

    Examples:
        >>> parse_pipe_separated("value1|value2|value3")
        ["value1", "value2", "value3"]
        >>> parse_pipe_separated(["a", "b"])
        ["a", "b"]
        >>> parse_pipe_separated(None)
        []
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return []

    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]

    value_str = str(value).strip()
    if not value_str:
        return []

    # Split by pipe and clean
    return [v.strip() for v in value_str.split('|') if v.strip()]


def clean_str(value: Any) -> str:
    """Strip-and-cast a DataFrame cell, treating NaN/None as empty.

    Centralised so every generator agrees on the "empty" rules —
    pandas cells that come back as ``float('nan')`` are common and
    each generator used to reimplement this guard locally.
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return ""
    return str(value).strip()


def clean_float(value: Any) -> Optional[float]:
    """Cast a DataFrame cell to float, or None for NaN / missing / garbage."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def clean_int(value: Any) -> Optional[int]:
    """Cast a DataFrame cell to int, or None for NaN / missing / garbage.

    Integer counterpart of ``clean_float``; several generators carried a
    local ``_int_or_none`` with this exact body.
    """
    try:
        if value is None or (isinstance(value, float) and pd.isna(value)):
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


# Matches ISO 8601 durations like ``PT1H30M15S``, ``PT571M``, ``PT2M34S``.
# ``dcterms:extent`` on the audiovisual subset is written in this form for
# both populations — the deposited recordings (``PT571M``) and the YouTube
# cohort (``PT2M34S``).
_ISO8601_DURATION_RE = re.compile(
    r"^P(?:(?P<days>\d+(?:\.\d+)?)D)?"
    r"(?:T"
    r"(?:(?P<hours>\d+(?:\.\d+)?)H)?"
    r"(?:(?P<minutes>\d+(?:\.\d+)?)M)?"
    r"(?:(?P<seconds>\d+(?:\.\d+)?)S)?"
    r")?$"
)

# Matches ``HH:MM:SS`` or ``MM:SS``.
_HMS_DURATION_RE = re.compile(r"^(?:(\d+):)?(\d{1,2}):(\d{2})$")


def parse_duration_seconds(value: Any) -> Optional[int]:
    """Parse a duration into whole seconds, or None when unparseable.

    Accepts the three shapes the collection actually carries:

    * ISO 8601 — ``PT1H30M15S``, ``PT571M``, ``PT2M34S`` (``dcterms:extent``)
    * ``HH:MM:SS`` / ``MM:SS``
    * a bare number, **read as seconds**

    The bare-number contract is deliberate. An earlier local copy of this
    parser returned numerics unit-agnostically and let the caller guess
    ("median > 500 ⇒ seconds, else minutes"), which turns a corpus of short
    clips into a 60× overcount the moment a numeric column appears: the
    YouTube cohort's median runtime is ~183 s, so that heuristic would have
    read three-minute videos as three-hour ones. Callers that hold a column
    whose unit they know should convert it themselves rather than route it
    through here.

    Returns None (not 0) for garbage, so callers can distinguish "no
    duration recorded" from "zero-length".
    """
    if value is None:
        return None
    try:
        if bool(pd.isna(value)):
            return None
    except (TypeError, ValueError):
        pass

    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(round(float(value))) if value >= 0 else None

    s = str(value).strip()
    if not s:
        return None

    try:
        numeric = float(s)
    except ValueError:
        pass
    else:
        return int(round(numeric)) if numeric >= 0 else None

    m = _ISO8601_DURATION_RE.match(s)
    if m and any(m.group(g) for g in ("days", "hours", "minutes", "seconds")):
        days = float(m.group("days") or 0)
        hours = float(m.group("hours") or 0)
        minutes = float(m.group("minutes") or 0)
        seconds = float(m.group("seconds") or 0)
        return int(round(days * 86400 + hours * 3600 + minutes * 60 + seconds))

    m = _HMS_DURATION_RE.match(s)
    if m:
        hours = float(m.group(1) or 0)
        minutes = float(m.group(2) or 0)
        seconds = float(m.group(3) or 0)
        return int(round(hours * 3600 + minutes * 60 + seconds))

    return None



def row_duration_seconds(
    row: Any,
    dur_col: Optional[str],
    extent_col: Optional[str],
) -> Optional[int]:
    """Runtime of one row in whole seconds, or None when it has none.

    The explicit ``duration_seconds`` column first, ISO 8601 ``extent`` as
    the fallback; either column may be None (absent from the subset). Both
    go through :func:`parse_duration_seconds`, so a fractional cell rounds
    and a zero, negative or unparseable one falls through to ``extent``.
    Per row, not per subset: the two audiovisual populations were mapped
    at different times, so one snapshot can carry seconds for the YouTube
    cohort and nothing but ``extent`` for the deposited one. Callers that
    count a missing runtime as zero apply ``or 0``.
    """
    for col in (dur_col, extent_col):
        if col:
            seconds = parse_duration_seconds(row.get(col))
            if seconds:
                return seconds
    return None

def is_unknown(value: Any) -> bool:
    """True for empty / 'unknown'-like labels (matches the JS-side P.isUnknown).

    Centralises the local ``_is_unknown`` several generators duplicated. The
    membership set covers the FR/EN placeholders the dataset uses for a missing
    value: unknown / inconnu / n/a / na / none / null / em-dash.
    """
    if value is None:
        return True
    try:
        if bool(pd.isna(value)):
            return True
    except (TypeError, ValueError):
        # Non-scalar containers are not valid labels, but they are not an
        # empty/unknown sentinel either; stringify consistently below.
        pass
    normalized = str(value).strip().lower()
    return normalized == "" or normalized in {
        "unknown", "inconnu", "n/a", "na", "none", "null", "—"
    }


def clean_known_str(value: Any) -> str:
    """``clean_str`` that also blanks the dataset's unknown placeholders.

    ``clean_str`` keeps "Unknown" as a string, which is right for a title
    and wrong for a label that will be counted; this is the counting
    variant (the references generator carried it as ``_clean_text``).
    """
    text = clean_str(value)
    return "" if is_unknown(text) else text


def clean_values(values: Any) -> List[str]:
    """Strip a list of labels and drop the empty and unknown ones.

    The usual companion of ``parse_pipe_separated``: the pipe splitter
    keeps every non-empty segment, this drops the ``Unknown`` / ``n/a``
    placeholders a multi-value cell can carry among real values.
    """
    return [v for v in (str(s).strip() for s in (values or [])) if v and not is_unknown(v)]


def reference_type(row: Any) -> str:
    """A reference's bibliographic type: its resource class, else ``type``.

    The raw French label (``Article de revue``, ``Livre``, ``Thèse``…), which
    the front end translates through ``ref_type_<label>``; ``"Unknown"`` when
    neither field is filled. One rule for every block that counts references
    by type — the References Overview and the Collection Introduction's
    bibliography chapter — so the two can never disagree on a count.
    """
    raw = row.get("o:resource_class") or row.get("type") or ""
    raw = str(raw).strip()
    return raw or "Unknown"


def top_n_pipe(rows: Any, field: str, n: Optional[int] = None) -> List[Dict[str, Any]]:
    """Histogram of a pipe-separated column as ``[{name, count}, …]``.

    Every value of every row counts once, unknowns dropped, most common
    first; ``n=None`` keeps every value. Two overview generators carried
    this as ``_top_n_pipe``.
    """
    counter: Counter = Counter()
    for value in rows.get(field, []):
        for v in clean_values(parse_pipe_separated(value)):
            counter[v] += 1
    return [
        {"name": name, "count": int(count)}
        for name, count in counter.most_common(n)
    ]



# =============================================================================
# Column lookup
# =============================================================================

def find_column(
    df: pd.DataFrame,
    candidates: List[str],
    required: bool = False
) -> Optional[str]:
    """
    Find the first matching column name from a list of candidates.

    Args:
        df: DataFrame to search
        candidates: List of possible column names to try
        required: If True, raise ValueError if no column found

    Returns:
        First matching column name, or None if not found

    Raises:
        ValueError: If required=True and no column found

    Examples:
        >>> find_column(df, ["title", "Title", "dcterms:title"])
        "title"
        >>> find_column(df, ["missing"], required=True)
        ValueError: Required column not found
    """
    for col in candidates:
        if col in df.columns:
            return col

    if required:
        raise ValueError(f"Required column not found. Tried: {candidates}")

    return None


# =============================================================================
# Rights flag and accent folding (shared with the Laïcité package)
# =============================================================================
#
# Appended rather than slotted in beside the parsers above: both started life
# in ``scripts/laicite/`` and moved here once a second reader needed them.
# ``laicite.lexicon`` re-exports ``fold_plain`` so its callers are unchanged.

def is_public_flag(value: Any) -> bool:
    """Is this ``OCR_is_public`` cell a published *yes*?

    True only for a real boolean True — Python's or numpy's, which is not a
    subclass of ``bool`` and so fails an ``is True`` test. Everything else is
    False: NaN and None (a missing flag is not a permission), and strings or
    integers, which the column never legitimately holds. The flag gates
    whether private full text may be quoted, so it fails CLOSED: a plain
    ``bool(value)`` would read NaN as public.
    """
    return bool(pd.api.types.is_bool(value) and value)


def fold_plain(text: Any) -> str:
    """Lowercase and strip combining marks — the offset-agnostic fold.

    For lexicon terms, tag comparisons and fingerprints, where only the
    folded string matters. NFD can change the length of the text, so this is
    NOT the fold to cut quotations with; ``laicite.lexicon.fold_preserving``
    keeps a 1:1 character mapping for that. Non-strings fold to ``""``.
    """
    if not isinstance(text, str):
        return ""
    return "".join(
        c for c in unicodedata.normalize("NFD", text.lower())
        if unicodedata.category(c) != "Mn"
    )
