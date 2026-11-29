#!/usr/bin/env python3
"""IWAC AI sentiment — the model registry and the column resolver.

The model ids come from ``config/sentiment-models.json``; this module turns
them into the Hugging Face columns actually present in a frame and reads the
scored fields (``subjectivite_ordinal`` above all — a label, not a number,
since generation 2).

Split out of ``iwac_utils.py`` (issue #47), which re-exports every name here.
"""


import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import pandas as pd
except ImportError:
    raise ImportError(
        "Required package not installed. Please run:\n"
        "pip install pandas"
    )


from iwac_cells import find_column


# =============================================================================
# AI sentiment columns
# =============================================================================

# Canonical scale orders. The JS renders stacks and matrix axes in this
# exact order (most positive / most central first), and every generator that
# buckets a sentiment column emits its counts in it. ONE definition: the
# copies that lived in dashboard_aggregator, generate_compare_newspapers and
# generate_sentiment_atlas were identical and had no reason to stay so.
POLARITE_ORDER: Tuple[str, ...] = (
    "Très positif",
    "Positif",
    "Neutre",
    "Négatif",
    "Très négatif",
    "Non applicable",
)
CENTRALITE_ORDER: Tuple[str, ...] = (
    "Très central",
    "Central",
    "Secondaire",
    "Marginal",
    "Non abordé",
)

_SENTIMENT_REGISTRY: Dict[str, Any] = json.loads(
    (Path(__file__).resolve().parents[1] / "config/sentiment-models.json").read_text(encoding="utf-8")
)

SENTIMENT_MODELS: Tuple[str, ...] = tuple(model["id"] for model in _SENTIMENT_REGISTRY["active"])
"""Canonical model ids the whole module keys on.

The id **is** the Hugging Face column prefix, and it names the exact model
that produced the annotation. It is also the key in every generated JSON
payload, in the block JS and i18n catalogs, and — camel-cased — in the
Omeka properties ``SentimentExtractor.php`` reads (``iwac:gpt56Luna*``,
``iwac:mistralSmall2603*``, ``iwac:deepseekV4Flash0731*``,
``iwac:gemma431bIt*``, ``iwac:qwen3827b*``, ``iwac:claudeHaiku55*``).

This is a *wish list*, not a promise that the columns exist. A model
joins the panel on Omeka first and reaches Hugging Face only once the
upstream uploader has been taught it, so an id can sit here resolving to
nothing for a while — ``gemma_4_31b_it`` did, and ``qwen3_8_27b`` was
added the same day its columns landed, so neither is waiting now. Every
generator therefore filters this tuple through
:func:`resolve_sentiment_columns` and emits only the models it actually
found — listing an id in a payload's ``models`` array with no data behind
it hands the block a model picker whose entry draws an empty chart, which
reads as breakage rather than as "not yet".

``qwen3_8_27b`` is the one member whose coverage is *expected* to be
short: its full-corpus pass plus three retry rounds reached 12,098 of the
12,251 eligible articles and the remaining 153 were retired deliberately,
so a gap here is a finding about the model rather than a failed run to
repair. Compare models by proportion, never by raw count.

``claude_haiku_5_5`` (2026-10-22) is short the other way: it joined
without a pilot and its 2026-10-23 pass reached more articles than the
rest of the panel, so a share of its rows have no other rater beside
them. Anything computed over "the articles every model rated" therefore
does not grow with it.

This replaced the earlier *vendor slot* ids (``gemini`` / ``chatgpt`` /
``mistral``, resolving to the ``gemini_3_flash_preview`` /  ``gpt_5_mini``
/ ``ministral_14b_2512`` columns of the January–February 2026 generation-1
campaign). Those columns still exist on the Hub but are no longer read
here: the vendor slot recorded which *company* ran, not which model, and
the generation-2 campaign of July–August 2026 does not reuse the same
three vendors.
"""

SENTIMENT_MODEL_NAMES: Dict[str, str] = {
    model["id"]: model["name"] for model in _SENTIMENT_REGISTRY["active"]
}
"""Model id → display name (``active[].name`` in ``config/sentiment-models.json``).

Keyed on exactly :data:`SENTIMENT_MODELS`, so a generator that labels a
model looks its name up here instead of carrying its own (id, label) list
— a hand-kept list is how a retired model turns into a ``KeyError`` in CI
and a new one silently goes missing from the output.
"""

SENTIMENT_FIELD_SUFFIXES: Dict[str, str] = {
    "polarite": "polarite",
    "centralite": "centralite_islam_musulmans",
    "subjectivite": "subjectivite_score",
}
"""Internal field key → HF column suffix, for the scored fields.

Each scored field also has a free-text ``*_justification`` sibling on HF
(e.g. ``gpt_5_6_luna_polarite_justification``). The module does not
aggregate those — the item page renders justifications straight from
Omeka — so they are deliberately absent here.
"""

SUBJECTIVITE_LABELS: Dict[str, int] = {
    "Très objectif": 1,
    "Plutôt objectif": 2,
    "Mixte": 3,
    "Plutôt subjectif": 4,
    "Très subjectif": 5,
}
"""Subjectivité label → ordinal 1-5, matching ``Module::SUBJECTIVITE_ITEMS``.

Generation 2 changed this axis from a NUMBER to a LABEL: the HF column
``{model}_subjectivite_score`` is a string here where generation 1 stored
an ``int64``. Nothing in the column *name* signals that, so every reader
must go through :func:`subjectivite_ordinal` rather than
``pd.to_numeric`` / :func:`clean_float`, which silently coerce the whole
axis to NaN and empty every subjectivity chart in the module.
"""


def subjectivite_ordinal(value: Any) -> Optional[int]:
    """Ordinal 1-5 for a subjectivité value, from a label or a number.

    Accepts the generation-2 French label, the generation-1 numeric score,
    and the empty / NaN values both generations use where the model
    declined to rate (~2-4% of rows even on a "complete" model — never
    infer a score from the presence of a justification).

    Args:
        value: Raw cell from a ``{model}_subjectivite_score`` column

    Returns:
        1 (most objective) … 5 (most subjective), or None

    Examples:
        >>> subjectivite_ordinal("Plutôt objectif")
        2
        >>> subjectivite_ordinal(4)
        4
        >>> subjectivite_ordinal("") is None
        True
    """
    if value is None:
        return None
    if isinstance(value, float) and pd.isna(value):
        return None

    text = str(value).strip()
    if not text or text.lower() == "nan":
        return None

    if text in SUBJECTIVITE_LABELS:
        return SUBJECTIVITE_LABELS[text]

    # Legacy generation-1 numeric score (and the "3" / "3.0" strings a
    # round-tripped JSON cache can produce).
    try:
        level = int(round(float(text)))
    except (TypeError, ValueError):
        return None
    return level if 1 <= level <= 5 else None


def sentiment_columns(model: str, field: str) -> List[str]:
    """Candidate HF column names for one model × field, preferred first.

    Args:
        model: Canonical model id from :data:`SENTIMENT_MODELS`
        field: Field key from :data:`SENTIMENT_FIELD_SUFFIXES`

    Returns:
        Column names to try

    Examples:
        >>> sentiment_columns("gpt_5_6_luna", "polarite")
        ['gpt_5_6_luna_polarite']
    """
    return [f"{model}_{SENTIMENT_FIELD_SUFFIXES[field]}"]


_SENTIMENT_WARNED: set = set()


def resolve_sentiment_columns(
    df: pd.DataFrame,
    models: Optional[Tuple[str, ...]] = None,
    fields: Optional[List[str]] = None,
) -> Dict[str, Dict[str, Optional[str]]]:
    """Resolve the sentiment columns actually present in ``df``.

    A model that resolves to nothing logs a warning rather than failing
    silently — sentiment quietly vanishing from every dashboard is exactly
    how an upstream column rename lands otherwise. Warnings are emitted
    once per process, so this is safe to call inside a per-slice loop.

    Args:
        df: DataFrame to inspect (normally the ``articles`` subset)
        models: Model ids to resolve (default :data:`SENTIMENT_MODELS`)
        fields: Field keys to resolve (default all scored fields)

    Returns:
        ``{model: {field: column_name_or_None}}``

    Examples:
        >>> cols = resolve_sentiment_columns(df)
        >>> cols["gpt_5_6_luna"]["polarite"]
        'gpt_5_6_luna_polarite'
    """
    logger = logging.getLogger(__name__)
    models = models or SENTIMENT_MODELS
    fields = fields or list(SENTIMENT_FIELD_SUFFIXES)

    resolved: Dict[str, Dict[str, Optional[str]]] = {}
    for model in models:
        found = {
            field: find_column(df, sentiment_columns(model, field))
            for field in fields
        }
        if not any(found.values()):
            if model not in _SENTIMENT_WARNED:
                _SENTIMENT_WARNED.add(model)
                logger.warning(
                    f"No sentiment columns found for model '{model}' — tried "
                    f"{[c for f in fields for c in sentiment_columns(model, f)]}. "
                    "Sentiment for this model will be empty in the generated output."
                )
        elif any(v is None for v in found.values()):
            missing = sorted(k for k, v in found.items() if v is None)
            key = (model, tuple(missing))
            if key not in _SENTIMENT_WARNED:
                _SENTIMENT_WARNED.add(key)
                logger.warning(
                    f"Model '{model}' is missing sentiment field(s) {missing}"
                )
        resolved[model] = found
    return resolved


def present_sentiment_models(
    resolved: Dict[str, Dict[str, Optional[str]]],
    models: Optional[Tuple[str, ...]] = None,
) -> List[str]:
    """The models in ``resolved`` that carry at least one real column.

    The counterpart to :func:`resolve_sentiment_columns`, and the thing a
    generator should put in its payload's ``models`` array. Note the trap
    this exists to close: ``resolved[model]`` is a dict of *three None
    values* for a model with no columns, and a non-empty dict is truthy,
    so the obvious ``[m for m in SENTIMENT_MODELS if resolved.get(m)]``
    keeps every model — including the ones with nothing behind them.

    Order follows :data:`SENTIMENT_MODELS`, so the block's model picker
    opens on the same model from one regeneration to the next.

    Args:
        resolved: Output of :func:`resolve_sentiment_columns`
        models: Ids to consider, in order (default :data:`SENTIMENT_MODELS`)

    Returns:
        Model ids with at least one resolved column

    Examples:
        >>> present_sentiment_models({"a": {"polarite": "a_polarite"},
        ...                           "b": {"polarite": None}})
        ['a']
    """
    return [
        model for model in (models or SENTIMENT_MODELS)
        if any((resolved.get(model) or {}).values())
    ]
