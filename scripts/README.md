# IWAC Visualizations — precompute pipeline

Native timelines: [authoring, data pipeline, editor and migration](../docs/TIMELINES.md).

For the Laïcité generator's source population, text fields, denominators and
validation protocol, see [LAICITE_METHODOLOGY.md](../LAICITE_METHODOLOGY.md).
It searches titles and original full text, including available YouTube
transcripts; descriptions, abstracts and tables of contents are excluded from
lexical counts. `laicite-trends.json` carries only `research`: aggregate coverage
and sensitivity counts for the full population, including records without matches
or transcripts, which is all the timeline draws.
Run `python scripts/run_all.py --only laicite` from the repository root, then
publish and sync the generated bundles through the normal data workflow.
The optional `--validation-output` flag on `generate_laicite.py` creates a
metadata-only human-coding worklist; it does not perform human validation.

`audit_laicite.py` is the separate, manual relevance screen of that dossier —
a language model reading the full text under the written rule sheets in
`laicite/audit/`, as triage ahead of human coding and never as a substitute
for it. It takes three subcommands, all requiring `HF_TOKEN` because they read
the private mirror:

```bash
python scripts/audit_laicite.py extract --work-dir .test-tmp/laicite-audit
python scripts/audit_laicite.py merge --work-dir .test-tmp/laicite-audit --model <id>
python scripts/audit_laicite.py status
```

`extract` writes one batch file per group of unjudged dossier members (tier 2)
and judgeable annotation occurrences (tier 1), plus a manifest; a reader writes
a verdict file per batch; `merge` folds those verdicts into the ledger;
`status` reports coverage, staleness and what is left. Verdicts already in the
ledger are never re-extracted, so a run after new records are ingested judges
only the new material (`--include-stale` re-extracts records whose matched text
has since changed).

Every `extract` is a *run* with its own id (UTC timestamp plus a random tail),
printed, stamped on the manifest and on every batch row. Batch names repeat
from run to run, so `merge` never trusts a file name: a verdict must echo its
row's `run` (and a tier-1 verdict its `fp`) or it is refused, and `merge`
saves nothing when anything is refused. `extract` will not start while
`verdicts/` still holds a previous run's files — merge them first, then pass
`--archive-previous`, which moves that run's batches, verdicts and manifest
under `<work-dir>/archive/<run>/`:

```bash
python scripts/audit_laicite.py extract --work-dir .test-tmp/laicite-audit --archive-previous
```

**The ledger, `laicite/audit_ledger.json`, is committed; the batches and the
raw verdict files are not.** The ledger holds identifiers, verdicts, the date,
the model and a hash of the rule text — no source text and no reader notes,
which can quote private OCR and must stay under the gitignored `.test-tmp`.
`generate_laicite.py` reads the ledger and publishes only the aggregate
`audit_screen` object in `laicite-metadata.json`; a checkout without the ledger
still generates every bundle, with that aggregate empty.

Python scripts that read the Hugging Face dataset
`fmadore/islam-west-africa-collection-full` — the **private** full mirror of
the public [`fmadore/islam-west-africa-collection`](https://huggingface.co/datasets/fmadore/islam-west-africa-collection)
— and write aggregated JSON files into `asset/data/`. Reading it requires an
`HF_TOKEN` with access to the mirror (see below).

**Where the output is served from (issue #7).** `asset/data/` is **not committed
to git** and is **not generated on the production server**. The
`.github/workflows/regenerate-data.yml` workflow runs these generators on a
GitHub runner, validates and zips `asset/data/`, and publishes an immutable
release selected by `data/latest.json`. The Omeka admin **“Pull latest data”**
button verifies the checksum and manifest, then activates a generation directory.
Static map geometry the generators read
as input lives committed under `asset/geo/` (not regenerated here).

This directory is **not touched at runtime** — Omeka never imports Python.
The generators run in CI (or on the curator's machine) whenever the dataset
changes (roughly monthly), or whenever the schema of a generator changes.

## Reproducible publication

`python scripts/run_all.py` resolves one immutable dataset revision per repository
(or uses `IWAC_DATASET_REVISION` for the default mirror) and passes it to every
actual dataset load. The frame cache includes that revision in its key.
A complete default run writes `.iwac-build/provenance.json` with source IDs,
public-OCR permissions and output receipts. Per-item generators declare their
eligible targets before writing. Partial `--only`/`--skip` runs and custom
arguments remain useful locally but do not produce publication evidence.

`--strict` (CI) makes a failed subset load fatal, and an absent column too: a
generator that names a column in `load_dataset_safe(columns=…)` stops the run
when the subset lacks it, where it used to log a warning and publish an empty
panel. A column a generator can do without goes in `optional=` (today the
laïcité scan's sentiment columns).

Run `python scripts/validate_data.py --write-manifest` after the complete run.
It refuses missing/unexpected files, malformed JSON, incompatible aggregate
containers, mismatched per-item filenames, unknown exported item links and
private OCR excerpts in the public concordance/calendar outputs. It also
refuses data that is well-formed and empty: a required container holding
nothing (`check_content`), a per-item directory with fewer files than its
floor (`REQUIRED_FANOUT`, about 85% of the 2026-12 build), and a dashboard
section filled in too few of its files (`COVERAGE`: 90% of articles must have
semantic neighbours, for example). Raise the floors as the collection grows;
lower one only when the source really lost the field. The required
aggregate list lives in the Python validator; CI reuses it without a second
shell-maintained copy. Calendar and term shards declare their expected files
before writing, alongside the five dashboard generators. The manifest records hashes, source revisions,
configuration and per-generator file lists. Full semantic schemas for every
optional panel field are not claimed; add contracts alongside payload changes.

The manifest also carries `dataContract` (`DATA_CONTRACT` in the validator),
and the module refuses to sync an archive whose contract differs from its own
`Data\Manifest::DATA_CONTRACT`. When a generator change renames, retypes or
newly requires a key the JavaScript reads, or changes an id scheme, bump both
numbers in the same commit; the previous module release then keeps its active
data instead of pulling a shape it cannot read. Adding an optional key the old
JavaScript ignores needs no bump. See ARCHITECTURE.md, "The data contract".

## Golden output

`tests/python/test_golden.py` runs 30 generators exactly as `run_all.py` does
(`run_one`, their own CLI) on `tests/python/golden_corpus.py`, a small
synthetic dataset with the real column names and types, and compares every
JSON file they write with `tests/golden/<generator>/`. It is offline (a frame
store serves the corpus instead of Hugging Face), freezes the clock, and runs
in the `Lint (PHP/Python)` workflow with the rest of `tests/python`. Floats
are compared at nine significant digits, so platform noise does not count.

A change to an output fails it. When the change is intended, regenerate and
review the diff in the commit:

```bash
UPDATE_GOLDEN=1 python -m unittest tests/python/test_golden.py
```

Covered: all but Albani, the timelines (other sources) and `on_this_day` (a
file for every day of the year), which have tests and browser fixtures of
their own. UMAP and ForceAtlas2 are replaced by fixed positions
(`stand_ins`), so neither library is needed and no iterative layout has to
agree between platforms. The files carry their published names, so the
browser suite can render blocks from them. The thresholds sized
for the real collection (15 articles per newspaper, 25 per term…) are lowered
through each generator's own flags in `COVERED`, so the small corpus still
fills every section.

The golden run also guards determinism: a generator whose output depends on
the order of a `set` of strings (ties in `most_common()`, cells in insertion
order) changes from one process to the next, because Python randomises string
hashing. The test fails on that, so a rebuild with unchanged data keeps the
same manifest digest.

## Provenance

`iwac_utils.py` and several generators here were originally seeded from the
sibling `iwac-dashboard` SvelteKit project. **That project is deprecated** — this
directory is now the source of truth, and `iwac_utils.py` is fully self-contained:
add and refactor shared helpers freely, with **no** cross-repo sync constraint.
For the HF dataset schema, the `iwac-data` skill is the canonical reference;
model new generators on the existing `generate_*.py` here.

## Quickstart

```bash
# From the module root (one level up from this directory):
cd /path/to/IwacVisualizations

# Create and activate a virtualenv (first time only)
python3 -m venv .venv
source .venv/bin/activate           # Linux/macOS
# .\.venv\Scripts\Activate.ps1       # Windows PowerShell

# Install the direct dependencies
pip install -r scripts/requirements.txt

# Run a generator, or all of them in one process
python3 scripts/generate_collection_overview.py
python3 scripts/run_all.py
python3 scripts/run_all.py --strict   # what CI runs: a subset that fails to load stops the run
```

**Use `requirements.txt` locally, not the lock.** `scripts/requirements.lock`
is compiled for Python 3.12 on x86-64 Linux — the GitHub runner — with a hash
for every artifact, so `pip install --require-hashes` against it *fails* on
3.11, on macOS, on Windows and on arm64: the hashes name wheels for a platform
you are not on. It is CI's environment, and reproducing CI exactly is the only
reason to install it. `scripts/requirements.txt` is the short, human-maintained
list of direct dependencies and resolves anywhere. After changing the input, regenerate it
with the currently verified uv release:

```bash
npm run lock:python
```

The command uses the uv release pinned as `UV_VERSION` in `scripts/python-lock.js` (0.13.5 at the time of writing), resolves for the GitHub runner platform, writes
hashes for every artifact, and records the input-file digest. `npm run lint`
fails if the input and lock drift apart.

Environment variables:

| Variable | Purpose |
|---|---|
| `HF_TOKEN` | Hugging Face access token. **Required** — the default dataset (`fmadore/islam-west-africa-collection-full`) is a private mirror. `datasets` picks the token up from the environment (or `huggingface-cli login`) automatically. In CI it comes from the `HF_TOKEN` repository secret. |

## Available generators

### `generate_collection_overview.py`

Writes `asset/data/collection-overview.json` — the data for the
Collection Overview page block.

```bash
python3 scripts/generate_collection_overview.py
python3 scripts/generate_collection_overview.py --top-n 15
python3 scripts/generate_collection_overview.py --year-min 1980 --year-max 2026
python3 scripts/generate_collection_overview.py --output asset/data/collection-overview.json
python3 scripts/generate_collection_overview.py --minify     # compact JSON
```

**Output structure:**

```json
{
  "metadata": {
    "totalRecords": 19420,
    "dataSource": "fmadore/islam-west-africa-collection",
    "generatedAt": "2026-04-09T14:30:00Z",
    "script": "generate_collection_overview.py",
    "script_version": "0.1.0",
    "top_n": 10
  },
  "summary": {
    "articles": 16715, "publications": 1501, "documents": 28,
    "audiovisual": 1146, "references": 864, "index_entries": 4697,
    "total_content": 13859, "total_words": 12345678,
    "audiovisual_minutes": 16412, "video_channels": 4,
    "countries": 6, "languages": 8,
    "year_min": 1960, "year_max": 2025
  },
  "timeline": {
    "years": [1960, 1961, ...],
    "countries": ["Burkina Faso", "Bénin", ...],
    "series": { "Burkina Faso": [12, 14, ...], "Bénin": [...], ... },
    "totals": [12, 20, ...]
  },
  "countries": [
    { "name": "Burkina Faso", "total": 4500,
      "articles": 4000, "publications": 500, "documents": 0, "audiovisual": 0 },
    ...
  ],
  "languages": {
    "global": [{ "name": "Français", "count": 11000 }, ...],
    "by_type": { "articles": [...], ... },
    "by_country": { "Bénin": [...], ... },
    "total": 13
  },
  "top_entities": {
    "Personnes":     [{ "o_id": 1234, "title": "...", "frequency": 287,
                        "countries": ["Burkina Faso"],
                        "first_occurrence": "2001-05-12",
                        "last_occurrence":  "2024-09-30" }, ...],
    "Organisations": [...],
    "Lieux":         [...],
    "Sujets":        [...],
    "Événements":    [...]
  }
}
```

**Aggregation notes:**

- `timeline` counts articles + publications + documents + audiovisual
  items per year, stacked by country. References + index are excluded.
  `extract_year()` uses ranges `[1900, 2100]` by default.
- `countries` parses `country` as pipe-separated (some records carry
  multiple countries). Totals are per subset so the JS can render
  stacked country bars if desired later.
- `languages` parses `language` as pipe-separated, counted across all
  content subsets. The lists hold the top 10; `languages.total` and
  `summary.languages` count every language.
- `top_entities` is `iwac_utils.compute_top_entities`, shared with the
  index overview: `frequency` is the number of content items (all six
  subsets) whose `subject` or `spatial` field links the entry — tag
  membership through `subject_ids` / `spatial_ids` (`resolve_linked`, the
  title only on a row without ids), one count per item — and
  `first_occurrence` / `last_occurrence` / `countries` describe those same
  tagged items. It is deliberately NOT the index's precomputed `frequency`,
  which counts every role an entity plays (a journalist's is mostly bylines).
  Entries keep the five types in `iwac_utils.ENTITY_TYPE_ORDER`.

### `generate_article_dashboards.py`

Writes one JSON per newspaper article under
`asset/data/article-dashboards/{o_id}.json` (~12,287 files, ~120 MB
total). Drives the per-article resource-page block that attaches to
`bibo:Article` items (Omeka template id 8).

```bash
python3 scripts/generate_article_dashboards.py
python3 scripts/generate_article_dashboards.py --limit 5              # smoke test
python3 scripts/generate_article_dashboards.py --top-k-semantic 10    # default
python3 scripts/generate_article_dashboards.py --top-k-related 20     # default
```

**Workflow:**

1. Load `articles` + `index` (articles carries the 768-dim `embedding_OCR` column)
2. Build the id → entity and normalized-name → entity lookups over
   `index` (`build_entity_index`, the same pass as the entity dashboards)
3. For each article, resolve `subject` + `spatial` to index entity o_ids
   through `subject_ids` / `spatial_ids` (`resolve_linked`; the name only on
   a row without ids); record the inverted `entity → articles` map as a
   side-product
4. **Semantic neighbours**: read upstream's `related_articles` (top 10 by
   `embedding_OCR` cosine, `"o:id:cosine|…"`) through
   `iwac_embeddings.parse_related`: the dataset's published ranking, by the
   rule the MCP server's `get_similar_items` also ranks by. An article whose cell is empty gets a
   list computed here by upstream's rules (self excluded, ties by string
   o:id): batched `X[rows] @ X.T` over the L2-normalized `embedding_OCR`
   matrix, ~9 s if the whole column is empty. That happens between an
   upstream push that clears the column and the `related_articles.py
   --push` that refills it. The matrix is built either way: the
   scholarship pass needs it
5. **Related-by-entities**: score each article by the sum of
   `log(N / df)` over the entities it shares, so one rare name outweighs a
   country and "Islam". Ties go to the nearest date, then the lower o:id.
   `shared` holds up to 3 entity ids, rarest first; `shared_count` is still
   the plain number shared
6. Write one JSON per article (minified)

Sentiment is deliberately **not** precomputed here: since v0.11.0 the
article dashboard renders its sentiment panel server-side straight from
the Omeka `iwac:<model><Axis>` properties via `SentimentExtractor.php`,
so it stays in sync with editorial changes on islam.zmo.de without
waiting for a regenerator pass.

**Output shape:** `{article, entities, spatial, related_by_entities, semantic_neighbors}`.
The client (`network.js`) builds the 3-layer force graph at render time
from `entities` + `related_by_entities` — keeping the graph out of the
precomputed JSON saves ~3 KB per file.

### `generate_spatial_exploration.py`

Writes `asset/data/spatial-exploration.json` — the sidecar behind the
Spatial Exploration page block.

```bash
python3 scripts/generate_spatial_exploration.py
python3 scripts/generate_spatial_exploration.py --no-minify -v
```

**Output structure** (compact array rows, column order in `_meta.columns`):

- `locations` — every geocoded index Lieu with `frequency > 0`:
  `[o_id, name, lat, lng, count, focus_country_index]`. The focus
  country (index into `focus_countries`, −1 = elsewhere) is resolved by
  walking the index's `Partie de` chain up to one of the six IWAC
  countries — it powers the country-focus bubble filter.
- `pickers` — per entity type (Personnes / Organisations / Événements /
  Sujets / Lieux) every index entity with at least one mention, as
  `[o_id, label, frequency]`, sorted by frequency. The block searches
  these client-side; **selection data comes from the existing
  `person-dashboards/` / `entity-dashboards/` fan-outs**, so run those
  generators in the same refresh cycle.
- `country_counts` — items per canonical country across all five
  content subsets (choropleth fill in collection mode).
- `country_level` — `{country: mentions}` for places recorded as the
  country itself ("Bénin"). Those items are in no region or prefecture:
  `country_focus` leaves them out, where it used to file them under whichever
  region holds the country's centre point.
- `country_bounds` — `[w, s, e, n]` per IWAC country, read from the
  committed `asset/geo/iwac-countries.geojson`.
- `country_focus` — administrative Country Focus data ported into the
  block: available countries/levels, per-region or per-prefecture
  counts, per-level bounds, and lazy GeoJSON paths under
  `asset/geo/admin-boundaries/`. Counts are derived from the same
  geocoded `locations` rows so rerunning this generator refreshes both
  bubble and administrative choropleth data. `country_focus.countries`
  is also the block's "Country focus" menu, which is why it lists four
  countries where `focus_countries` lists six: Niger resolves 4
  geocoded places and Nigeria none, so neither has boundaries here or
  anything to zoom to. Making a country focusable means adding it to
  `COUNTRY_FOCUS_ADMIN` with its GeoJSON, not to `FOCUS_COUNTRIES`.

### `generate_entity_networks.py`

Writes the two payloads behind the Entity Networks page block:
`asset/data/entity-networks-global.json` (entity co-occurrence graph) and
`asset/data/entity-networks-spatial.json` (geographic co-mention
network). Requires `networkx` (ForceAtlas2 layout).

```bash
python3 scripts/generate_entity_networks.py
python3 scripts/generate_entity_networks.py --min-cooccurrence 3 -v
python3 scripts/generate_entity_networks.py --pairs "personnes-personnes,lieux-evenements"
```

**Workflow:**

1. Reuse the `DashboardAggregator` loading + resolution pipeline
   (`*_ids` → index o:id, the title with `Titre alternatif` aliases only on
   a row without ids; per-item subject + spatial references over
   articles / publications / references)
2. **Global**: for each item and each configured type pair —
   cross-type (person↔org, events as connective tissue, subjects to
   every type) and the same-type pairs person↔person, org↔org,
   place↔place, subject↔subject — every co-occurring entity pair adds
   1 to its edge weight; prune below `--min-cooccurrence` (default 2),
   drop isolated nodes. Same-type pairs are walked as unordered
   combinations (no self-loops, no double counting). Not linked by
   default: person↔place, org↔place, event↔event
3. Layout with `networkx.forceatlas2_layout` (seeded) on **dampened**
   weights (`1 + ln w`; raw counts reach ~3,000 and made heavy-edged
   nodes overshoot), then `normalise_positions`: the frame is fitted to
   the central 99% of nodes and the few outside it are eased into a
   thin rim, so a straggler cannot shrink the rest. Project to
   pseudo-lng/lat through the **inverse Web-Mercator**, the same 2.2 rad
   on both axes, so MapLibre's forward projection reproduces the layout
   plane exactly — the client renders with zero layout cost
4. **Spatial**: same pipeline, but edges join geocoded Lieux that
   appear in the same item; nodes carry real coordinates
5. Both payloads are compact array rows (column order in
   `_meta.columns`) with **no per-edge item-id lists** — that's what
   keeps them at ~180 KB / ~145 KB versus the 2–4 MB equivalents in the
   standalone app

### `generate_on_this_day.py`

Fans out `asset/data/on-this-day/{MM-DD}.json` (366 files) and the Hijri
`on-this-day/h/{MM-DD}.json` (360) for the On This Day page block: every
public, fully-dated (`YYYY-MM-DD`) article (`a`), periodical issue (`p`),
recording (`v`), document (`d`) and photo (`i`), bucketed by calendar day.
Files are `{"day", "v": 3, ["calendar"], "items"}`; each item is a
13-field positional row, `[year, o_id, title, source, type, thumb, excerpt,
hYear, country, summaryFr, summaryEn, subjects, places]` (indices 0–6
unchanged from version 1). `subjects` and `places` list every tag of the
record as `[label, index o_id]`, `0` for one with no index record; `places`
leaves out the row's own country. About 47 KB raw / 17 KB gzip per Gregorian
day at the median, 88 KB / 29 KB at most; the Hijri files peak at 279 KB /
77 KB on `h/10-02`, the day after Eid al-Fitr. The two AI summaries are two
fifths of the bytes, the tags a quarter. The OCR excerpt is
gated on `OCR_is_public` (fail closed); every other field arrives already
projected by the loader (below). `metadata.json` carries provenance, per-type counts and
`rich`, the day keys for a "random date" button. The module docstring
documents every field, the privacy rules and the tag rule. Standard
flags (`--repo`, `--output-dir`, `--minify/--no-minify`, `-v`) plus
`--no-hijri`. Tests: `tests/python/test_on_this_day.py`.

### `generate_press_bylines.py`

Writes `asset/data/press-bylines.json` (~6 KB) for the Press Bylines page
block: byline coverage summary, per-year signed/total counts, and the top
`--top-n` (default 25) bylines with active span, top newspapers, frequent
subjects, and the `Personnes` authority `o_id` where `author_ids` links
one (the name, `Titre` + `Titre alternatif`, only on a row without ids). A
byline counts under its record, so namesakes stay apart; one linked to a
classless stub or left as a literal counts under its name with `o_id: null`.
Extra flag: `--prolific-min` (default 10).

### `generate_scary_terms.py` (extended — issues #2/#3/#4)

One corpus scan now feeds seven bundles: the original four
(`metadata` / `temporal` / `countries` / `global` + `cooccurrence`)
plus `scary-terms-trends.json` (aligned per-year series, global +
per-country), `scary-terms-wordcloud.json` (document-frequency
vocabulary of matching articles: global / by family / by country /
5-year buckets — family variants excluded), and
`scary-terms-places.json` (geocoded `Lieux` joins via
`articles.spatial`). The hand-curated `scary-terms-events.json`
annotation sidecar is **committed**, not generated (gitignore
exception, like `laicite-events.json`). Extra flags: `--max-words`
(200), `--min-frequency` (5), `--min-place-articles` (3).

The adjectives *extrême(s)* are not counted: they matched "extrême
importance" and "l'Extrême-Nord". *Radical / radicale / radicaux / radicales*
count only beside one of `RADICAL_NOUNS` ("islam radical", "imams radicaux"),
not in "changement radical". `scary-terms-metadata.json` publishes the rule
under `rules`, keyed by family.

### `generate_org_cooccurrence.py`

Writes `asset/data/org-cooccurrence.json` (~22 KB) for the Islamic
Organisations Co-occurrence block (issue #1): a ±`--window-size` (50)
token window around each organisation's curated surface forms over the
articles OCR; matrix cell (a, b) counts articles where both context
words share the window. Organisations + aliases live in the editable
sidecar `scripts/org_cooccurrence_targets.json` (o_ids cross-checked
against the index at build time). Extra flags: `--top-n-terms` (30),
`--min-cooccurrence` (2), `--targets`.

### `generate_term_trends.py`

The Term Trends ("Ngram viewer") data: `term-trends-index.json`
(frequency-sorted search index + per-year article totals) plus lazy
per-letter shards `term-trends/{a..z,0}.json` with per-year document
frequency over `lemma_nostop` via the shared `tokenize` vocabulary.
A share needs its denominator: `totals` in the index is the number of articles
per year, aligned to `years`.
The ASCII-folded `shard_key` logic is mirrored client-side in
`asset/js/charts/term-trends.js`. Extra flags: `--max-terms` (5000),
`--min-total` (25).

### `generate_reprints.py`

Writes `asset/data/press-reprints.json` for the Press Reprints block:
batched upper-triangle cosine scan over `embedding_OCR` (via
`iwac_embeddings.py`) from `--scan-threshold` (0.91), publishing the
cross-newspaper pairs that either reach `--threshold` (0.97) or share
wording — word-trigram Jaccard ≥ `--min-jaccard` (0.45) over the OCR,
mirroring upstream's `analyses/reprint_candidates.py` — capped at
`--max-pairs` (2000). `network` and `stats` describe every pair found
(`stats.pairs_found`, `pairs_semantic`, `pairs_lexical`), whatever the cap
leaves in the list. Each pair carries its `lexical_jaccard` and the `test`
that admitted it. Both thresholds are upstream's calibration of the
EmbeddingGemma 2 space (0.91 passes 97.6 % of held-out lexical
duplicates; 0.97 is 94 % lexically confirmed), not the Gemini-era
values. The similarity histogram (all / cross-newspaper / cross with
shared wording) ships in the bundle so the cut-offs stay checkable.

### `generate_corpus_health.py`

Writes `asset/data/corpus-health.json` (~2 KB) — curator-facing
coverage meters (OCR / transcription / lemmas / embeddings / sentiment /
LDA + top-k / bylines / spatial tags / ToC / abstracts / DOI / geocoding /
date precision per subset) rendered server-side on the admin Sync Data
page. Labels are English-only by design (internal tooling).

`references` and `audiovisual` have their own branches since the 2026-07
pipeline gave them full text: the bibliography now runs the same
enrichment ladder as articles (text → lemmas → embeddings → LDA), and
audiovisual `OCR` is a *transcription*, which the meter says rather than
calling it OCR.

One meter is not pipeline progress: **"Text public on islam.zmo.de"**
(`OCR_is_public`) tracks how much of each subset's text the *public*
Hugging Face projection carries. The generators here read the private full
mirror, so the module's own visualisations cover all of it either way —
this meter is about what an outside researcher can reproduce from the
citable dataset, and it moves when rights are cleared on Omeka rather than
when a script is re-run.

### `generate_template_summary.py`

Writes `asset/data/template-summary.json` — the single corpus-level bundle
behind every *minimal-item* resource-page dashboard (Omeka templates 9
Audio, 19 Video recording, 23 YouTube video, 22 Document, 15 Photograph).
Per-subset year histograms, runtime figures, the 30 most-recent items as
cards, and facet slices the block scopes itself to.

Three subsets: `audiovisual`, `documents`, `images`. The audiovisual half
is **source-aware** since v1.46.0, because class 38 stopped being one kind
of thing on 2026-08-12: it now holds recordings deposited on physical media
alongside videos ingested from public YouTube channels. The split key is
`source_type` (`deposited` / `youtube`), never `medium` — the carrier
labels (`DVD`, `CD`, `Vidéo sur le web`) answer a different question and
never supported the audio/video split the earlier `by_medium` facet implied.

Emits `by_source_type` and `by_publisher` (the channel or depositing body)
for audiovisual, `by_type` for documents, and `similar_by_id` wherever the
subset carries an embedding: `images`, whose multimodal `embedding_image`
makes its neighbours genuine visual similarity rather than a recency list,
and `documents`, whose lists come from upstream's `related_articles` (the
first six), with a cosine pass over `embedding_OCR` for any empty cell.
Those lists name other documents. A "related press articles" strip would
need a document → article ranking that neither upstream nor the MCP server
publishes, so it is not built here. Slice keys are NFC-lowercased so the front-end can
look them up case-insensitively; each slice carries its most common raw
label for display, and a `duration` block (`count` / `total_seconds` /
`median_seconds`) wherever runtimes exist.

Every facet is optional and the whole-subset summary is always present, so
a bundle generated before this split — or an item whose publisher has no
slice — degrades to whole-subset context instead of an empty block.

### `generate_keyness.py`

Writes `asset/data/keyness.json` — the Distinctive Vocabulary block. Two
views over `articles`: **keyness** (which words a country or decade uses more
than the rest of the collection) and **subject bursts** (when coverage of a
subject spiked above its own base rate).

Flags beyond the standard set: `--top-n` (terms per slice, 25),
`--min-count` (in-slice occurrences required to test a token, 10),
`--alpha` (BH false-discovery rate, 0.05), `--min-log-ratio` (effect-size
floor, 0.585 = 1.5×; pass 0 to report everything significant),
`--min-subject-total` (articles a subject needs before burst detection, 30),
`--max-subjects` (burst subjects kept, 40), `--burst-s` / `--burst-gamma`
(Kleinberg burst-rate multiplier and transition cost).

Only five columns are materialised (`o:id`, `pub_date`, `country`, `subject`,
`lemma_nostop`) — the subset also carries OCR and a 768-dim embedding per
row, and pulling those into pandas is where the memory goes.

### `generate_albani_sermons.py` (issue #31)

Writes `asset/data/albani-sermons/` — the Albani Zaria Sermons block: the
corpus listing, Hausa / Arabic frequency lists and formulae, the youth and
politics lexicon counts, collocates, term networks, the places where the two
lexicons meet, keyness by recording / period / segment kind, and one
rights-gated concordance per theme. The logic is the `albani/` package; read
its module docstrings for the decisions (strict parsing, folding, the layer
heuristic, scopes, the rights boundary).

- **Scope:** `audiovisual` rows with `source_type == "deposited"` whose
  pipe-split `creator` includes *Muhammad Auwal Albani Zaria*.
- **Strict transcripts.** The current markup (`[Part]`, 20-minute
  `[Segment n/N | hh:mm:ss–hh:mm:ss]`, `[Speaker segN-spk:K]`) is parsed and
  never counted. The older Gemini format (15850, 15878 until they are redone)
  is listed and left out of every statistic; any other unreadable transcript
  **stops the run**.
- **Stop words** (`albani/stopwords.json`): the 76 Hausa stop words of
  Bashir, Bichi & Adamu (2024), *J. Electrical Systems and Information
  Technology* 11, 58, <https://doi.org/10.1186/s43067-024-00187-5>, kept
  verbatim under `hausa_bashir_2024` (a test holds it at 76), plus this
  corpus's own additions under `hausa`. The block's "How this exhibition was
  made" section cites it, with the statistical references, in plain terms.
- **The lexicons are seeds** (`albani/albani_lexicon.json`, status `seed`).
  `--review-sheet <path>` writes the CSV the Hausa-speaking specialist
  validates: every seed with its counts, forms and public example windows,
  then candidate collocates and PPMI-SVD neighbours. It quotes public
  transcripts; write it under the gitignored `.test-tmp/`, never into git.
- **Genres** come from the title's own words (`classify_genre`). A title the
  pattern misreads goes in `albani/genre_overrides.json`, o:id → genre.
- **Capped lists are spread:** when a term has more lines than its cap,
  `spread_rows` takes them from every recording and from the whole length of
  each, not from the first ones met.
- **Rights:** aggregates cover every transcript; KWIC lines only rows whose
  `OCR_is_public` is true, and no aggregate string is longer than three words.
  `check_rights` tests both on the payloads before anything is written.
- **Media links:** the generator reads each analysed item's IIIF manifest so a
  window can link to its media file at `#t=<start>`; `--offline` skips it and
  windows link to the item page.
- `--transcripts-dir DIR` overlays `<o:id>.txt` files on the mirror's `OCR`,
  to run ahead of the next dataset push; overlaid text counts as private
  unless `--transcripts-public` is passed.

The browser fixture's bundles are this generator's output on the test
transcripts: `python tests/browser/build_albani_fixture.py`.

## Shared statistics helpers — `iwac_stats.py`

BH q-values, Dunning G², Hardie's log ratio, the per-slice keyness pass, and
Kleinberg burst detection. Ported from the sibling IWAC-Hugging-Face
pipeline's `analyses/_stats.py` + `analyses/keyness_bursts.py` rather than
imported: that repo is the data pipeline, not a dependency of this module,
and its outputs reach us only through the Hub. Where the two must agree —
same measures, same corpus — the formulas are kept literally identical, so
**a change to one should be made in both**.

No SciPy: the χ² upper tail for df = 1 is `erfc(sqrt(x/2))`, an identity
rather than an approximation, which also stays accurate deep in the tail
where `1 - cdf` cancels to zero.

## Shared embedding helpers — `iwac_embeddings.py`

The coerce → normalize → batched-cosine stack ([historical audit, Tier 4](https://github.com/fmadore/IwacVisualizations/blob/2c0252713e01470d16d5022ef37c043d912c8126/REFACTORING.md)):
`coerce_embedding`, `build_normalized_matrix`, `top_k_cosine`,
`pairs_above_threshold`, plus `word_shingles` / `shingle_jaccard` for
lexical confirmation and `EMBEDDING_COLUMNS` — the subset → vector column
map (references read `embedding_abstract`; their `embedding_OCR` no longer
exists). `iwac_landscape.py` holds the article and periodicals UMAP maps.
`parse_related` reads upstream's `related_articles` cells
(`RELATED_COLUMN`), and `rank_neighbours` (or `top_k_cosine(…,
tie_keys=…)`) ranks with upstream's tie rule, so a list computed for an
empty cell matches the ones upstream wrote.

## Shared helpers — `iwac_utils.py`

Since issue #47 the code behind this table is spread over five files, layered
so that none imports `iwac_utils`: `iwac_cells.py` (dates, Hijri columns,
pipe-separated values, the `clean_*` casts, `find_column`, `fold_plain`) at
the bottom; `iwac_geo.py` (countries, coordinates, the `Partie de` walk),
`iwac_lda.py` (topic ids, mixtures, prevalence) and `iwac_sentiment.py` (the
model registry and column resolver) on top of it; `iwac_utils.py` over all
four, re-exporting every name. **Keep importing from `iwac_utils`** — the
split is about where to read and edit a helper, not a new import path. A new
helper goes in the module its section belongs to; a new module must not import
`iwac_utils`, or importing it first becomes a circular import.

Functions to use instead of rewriting. The **v0.9.0 refactor** promoted
`clean_str`, `clean_float`, `extract_month_num`, `canonical_country`,
and `canonicalize_country_field` out of individual generators into
this shared module, and upgraded `parse_coordinates` to accept
tuples/lists and whitespace-separated strings in addition to the
classic `"lat, lng"` form.

| Function | What it does |
|---|---|
| `load_dataset_safe(config_name, repo_id, token, columns, required, raw, optional)` | Fetch a HF subset as a pandas DataFrame. The heavyweight `datasets` client is imported only when this function is called; errors are logged and return `None`. Unless `raw=True`, the frame comes back with the **public projection** applied (`apply_public_projection`, issue #55): rows whose `item_is_public` is not a real True are dropped, every cell a row's `private_fields` names is blanked, and `"OCR"` there forces `OCR_is_public` to False (the content columns `OCR` / `lemma_*` stay, for aggregate use). `raw=True` is for counts about the mirror itself (`generate_corpus_health`, `run_all`'s privacy evidence). Rows are renumbered after the drop, so a label is again a position. Under `--strict` a name in `columns` that the subset lacks raises, unless it is in `optional`; `validate_data.py --write-manifest` then refuses a published id of a non-public row or a string equal to a withheld cell. |
| `canonical_country(name)` | Apply IWAC display overrides on top of `str.title()` — handles apostrophes ("Côte d'Ivoire") and accents. |
| `canonicalize_country_field(value)` | `pandas.Series.apply()`-ready helper: maps a `country` cell to its canonical form, handling None/NaN, plain strings, and pipe-separated strings. Promoted from duplicates in 3 generators. |
| `normalize_country(value, ...)` | Strip, title-case, handle `\|,;/` separators, `None` → `"Unknown"`. |
| `first_country(value, *, skip_unknown=False)` | Canonical first country of a pipe-separated cell, `""` when that first segment is a placeholder (the dashboards' "where is it filed"); `skip_unknown=True` takes the first KNOWN one instead (keyness's "which corpus does it join"). |
| `normalize_location_name(name)` | Unicode NFC + lowercase + strip + internal whitespace collapsed — THE key every name → index join matches on, on both sides. |
| `build_entity_index(df, *, types, aliases, keep_row, on_entity)` | The index subset as `(name → entity, id → entity, Lieux id → (lat, lng))`. Titles are registered before aliases (an alias never shadows another record's title); `types` restricts the join (`["Lieux"]` for a places-only map). Every tag / byline / provenance join goes through it — four hand-written lookups used to normalise keys four ways. |
| `resolve_linked(labels, ids, lookup, by_id)` / `resolve_linked_pairs(…)` / `linked_cells(df, field)` | THE authority join for a linked field (issue #54): each value resolves through its `*_ids` companion against `build_entity_index`'s id lookup, so homonyms stay apart and a link to a classless stub stays unlinked; the label goes through the name lookup only when the row's id cell is empty. Equal-length cells pair positionally; a shorter id list (links mixed with literals) pairs each id with the label naming it. `_pairs` keeps unmatched labels as `(label, None)`; `linked_cells` zips a frame's label and id columns (`None` where one is missing). |
| `place_country_resolver(index_df)` | `country_of(place_title)` → the IWAC country the place lies IN, by walking `Partie de` (`resolve_focus_country`), or `None` outside the six. **Never use `index.countries[0]` for a place**: that column lists the countries whose press MENTIONS it. |
| `compute_top_entities(index_df, frames, top_n)` | Top entities per type ranked by the content items whose `subject` / `spatial` fields link them (`resolve_linked`, deduplicated per item) — not `index.frequency`, which counts bylines and every other role. Feeds both overview blocks' entity panels. |
| `lda_topic_id(value)` | An `lda_topic_id` cell (float64) as an int topic id; `None` for NaN, garbage and every negative id (LDA has no `-1` outlier topic, so a negative id would be an upstream convention change). |
| `dominant(counter, default=None)` | The most common key, ties broken by the smallest key — `most_common(1)` breaks ties on row order, so a newspaper's country could flip between regenerations. |
| `extract_year(value, min_year, max_year)` | Pulls a 4-digit year from strings / datetimes / numbers with validation. |
| `extract_month_num(date_str)` | Pull a 1–12 month number out of an ISO-ish `YYYY-MM[-DD]` date. `None` for bare years or unparseable input. |
| `parse_coordinates(value)` | `"lat, lng"` / `"lat lng"` / `(lat, lng)` tuple / `[lat, lng]` list → `(float, float)` with range validation. |
| `parse_pipe_separated(value)` | Trimmed list from pipe-separated string or list. |
| `tokenize(text)` | The word list behind every cloud and Term Trends. Drops `STOPWORDS` with or without their accents, plus `FUNCTION_WORDS` (French function words the published `STOPWORDS` leaves out), and joins "etat" to "état" and its like (`CAPITAL_E_WORDS`: OCR drops the accent of a capital É). Never add a term of the corpus itself to either list. |
| `clean_str(value)` | Strip-and-cast a DataFrame cell, treating NaN/None as `""`. |
| `clean_float(value)` | Cast a DataFrame cell to float, or `None` for NaN / missing / garbage. |
| `parse_duration_seconds(value)` | ISO 8601 (`PT2M34S`, `PT571M`), `HH:MM:SS` / `MM:SS`, or a bare number → whole **seconds**; `None` when unparseable. A bare number is read as seconds, deliberately: the earlier per-generator copy left units to a "median > 500 ⇒ seconds" guess, which reads a corpus of three-minute videos as three-hour ones. Know your column's unit and convert it yourself rather than routing a numeric through here. |
| `find_column(df, candidates, required)` | Return the first matching column name, optionally raise. |
| `sentiment_columns(model, field)` | Candidate HF column names for one canonical model id × field, current naming first. |
| `resolve_sentiment_columns(df, models, fields)` | `{model: {field: column_or_None}}` for the sentiment columns actually present. **Use this instead of building `f"{model}_polarite"` by hand** — HF renamed the prefixes to model-specific names on 2026-07-31 and hand-built names now silently resolve to nothing. Warns once per process when a model resolves to nothing. |
| `save_json(data, path, minify, log)` | Write JSON with auto-mkdir, size-logged. |
| `create_metadata_block(total_records, data_source, **extra)` | Standard metadata dict for output files. |
| `generate_timestamp()` | ISO UTC timestamp with `Z` suffix. |
| `configure_logging(level)` | Standard `%(asctime)s [%(levelname)s] %(message)s` format. Pass `logging.DEBUG` when `--verbose` is set. |

Constants: `DATASET_ID = "fmadore/islam-west-africa-collection-full"` (the
private full mirror; `--repo` on every generator overrides it) and
`SUBSETS = ["articles", "audiovisual", "documents", "images", "publications", "references", "index"]`.

Sentiment constants: `SENTIMENT_MODELS`, read from the `active` list of
`config/sentiment-models.json` (today `gpt_5_6_luna`, `mistral_small_2603`,
`deepseek_v4_flash_0731`, `gemma_4_31b_it`, `qwen3_8_27b`,
`claude_haiku_5_5`) — the canonical ids, which are also the Hugging Face column prefixes and the keys
every generated payload, block JS file and i18n catalog uses.
`resolve_sentiment_columns(df)` binds them to the columns actually present
and warns when a model resolves to nothing.

That tuple is a **roster, not a guarantee**. A model starts annotating on
Omeka well before the upstream uploader gives it a Hugging Face column, so
it sits here resolving to nothing for a while. Publish
`present_sentiment_models(resolved)` in a payload's `models` array, never
`SENTIMENT_MODELS` itself — an id with no data behind it gives the block a
model picker whose entry draws an empty chart, which reads as breakage
rather than as "not yet". Note the trap the helper exists to close:
`resolved[model]` is a dict of `None` values for an absent model, and a
non-empty dict is truthy, so `if resolved.get(model)` filters nothing.

`subjectivite_ordinal(value)` is **not optional**: since generation 2 the
`{model}_subjectivite_score` column holds a French label, not a number, so
`clean_float` / `pd.to_numeric` empty the axis without raising. It accepts
either form and returns 1–5 or `None`. See
[DATA_NOTES.md](../DATA_NOTES.md) for the full table.

## Shared dashboard core — `dashboard_aggregator.py`

`generate_person_dashboards.py` and `generate_entity_dashboards.py`
emit the same JSON section shapes (summary, timeline, newspapers,
countries, network, locations, topics, sentiment, heatmap,
cooccurrence), so the whole pipeline — HF loading, the normalized-name
→ index entity lookup, per-item metadata/reference resolution, the
TF-IDF document-frequency pass, and the ten `compute_*` aggregators —
lives once in `DashboardAggregator`. It reads all five content subsets
(`CONTENT_SUBSETS`: articles, publications, references, audiovisual,
documents). An item with no country is counted under `NO_COUNTRY` ("No country
recorded"), stacked last, so the bars add up to `timeline.totals`. The two
generators subclass it
and only override where they genuinely diverge:

- `_role_slices()` — **the main override point.** Persons yield four
  `(role, item_keys)` slices (`all` / `subject` / `creator` /
  `editor`); entities yield a single `all` slice, which is what
  produces their `by_role.all` wrapper.
- `_register_item()` / `_item_neighbor_ids()` / `_item_location_ids()`
  / `_iter_target_items()` — bridge the per-item storage shapes
  (persons keep role buckets + a separate spatial table; entities
  collapse subject + spatial into one set per item).
- `_is_target()` / `_target_label()` / `_cache_header_columns()` —
  target selection and the person header columns.

When adding a new per-resource dashboard generator, subclass `DashboardAggregator`
instead of copying either script.

## CLI conventions

Every generator supports the same baseline flags (normalized in v1.3.x):

| Flag | Purpose |
|---|---|
| `--repo` | Hugging Face dataset repo id. Defaults to `DATASET_ID`. Override to point at a fork or a dev mirror. |
| `-v`, `--verbose` | Set log level to `DEBUG` (normally `INFO`). Prints per-subset load sizes and aggregation details. |
| `--output` / `--output-dir` | Override the default asset/data target path. Single-bundle generators use `--output`; fan-out / multi-file generators use `--output-dir`. |
| `--minify` / `--no-minify` | Compact vs. pretty-printed JSON (`argparse.BooleanOptionalAction`). Typically halves file size. **The defaults are deliberate and differ**: minified for the per-item fan-outs (`person`, `entity`, `article`, `publication`, `reference`), `wordcloud`, the `compare-newspapers` per-corpus bundles, `keyword_explorer`, and every other single-file bundle not named below (`references_overview`, `topic_explorer` and `template_summary` among them — the three shipped pretty, 1.7–2.0× larger, until 2026-11 without being on the list) — thousands of files nobody reads by hand, and two bundles that shipped pretty at 3.09 and 2.56 MB (695 and 410 KB minified) until 2026-10 — and **pretty for the six single-file bundles that get diffed when a number looks wrong**: `collection_overview`, `index_overview`, `audiovisual_overview`, `laicite`, `scary_terms`, `world_map`. CI passes no flag, so these are what ships; a bundle that grows past a few hundred KB should move to `minify_default=True` and lose its diffability deliberately rather than by accident. |

Block-specific extras (partial list):

| Flag | Scripts | Purpose |
|---|---|---|
| `--top-n` | `collection-overview`, `index-overview`, `compare-newspapers` | Cap top-N entity lists. |
| `--limit` | `entity-dashboards`, `person-dashboards`, `article-dashboards` | Only emit the first N per-item files (smoke testing). The aggregates inside each file still use the full corpus, which is why the single-bundle overview generators deliberately have no `--limit` — truncating their input would silently corrupt the analytics without making the slow part (subset download/parse) any faster. |
| `--type` | `entity-dashboards` | Restrict to one entity type (`Lieux` / `Organisations` / `Sujets` / `Événements`). |
| `--min-cooccurrence` | `entity-dashboards`, `person-dashboards` | Threshold for the TF-IDF neighbor network. Default 2. Bump to 3–5 to prune noise. |
| `--min-cooccurrence` | `compare-newspapers` | Minimum item count for a country / newspaper corpus to get its own JSON. Default 15. `--min-count` still works as a deprecated alias (logs a warning). |
| `--top-k-semantic` | `article-dashboards` | Semantic-neighbour cap per article. Default 10. |
| `--top-k-related` | `article-dashboards` | Related-by-entities cap per article. Default 20. |
| `--min-country-articles` | `scary-terms` | Drop countries with fewer than N articles from the country view. Default 5. |
| `--max-words`, `--min-frequency`, `--min-place-articles` | `scary-terms` | Word-cloud slice cap (200) / document-frequency floor (5) / map place floor (3) for the issue #2–#4 bundles. |
| `--window-size`, `--top-n-terms`, `--min-cooccurrence`, `--targets` | `org-cooccurrence` | Sliding-window half-width (50), matrix vocabulary (30), weak-pair floor (2), sidecar path. |
| `--max-terms`, `--min-total` | `term-trends` | Ngram vocabulary cap (5000) and total-document-frequency floor (25). |
| `--threshold`, `--scan-threshold`, `--min-jaccard`, `--max-pairs` | `reprints` | Cosine-only cut-off (0.97), cosine prefilter and histogram floor (0.91), trigram Jaccard that admits a pair below the cut-off (0.45), published-pair cap (2000). |

## Adding a new generator

1. Create `scripts/generate_<name>.py`.
2. Import the helpers:
   ```python
   from iwac_utils import (
       DATASET_ID, configure_logging, load_dataset_safe,
       parse_pipe_separated, extract_year, save_json, create_metadata_block,
   )
   ```
3. Load only the subsets you need — skip `articles` unless you really
   need its ~275 MB of OCR text + embeddings.
4. Write output under `asset/data/<folder>/<id>.json` or
   `asset/data/<name>.json`. Keep per-item files under a subdirectory
   so `git status` stays readable.
5. Add an entry to this README's "Available generators" section. If you
   change the shape of an existing output instead, decide whether it is a
   data-contract change (see "Reproducible publication").
6. If it runs on the numeric stack alone, add it to `COVERED` in
   `tests/python/test_golden.py` (extend `golden_corpus.py` if it reads a
   column the corpus lacks) and write its goldens (see "Golden output").
7. If the new data feeds a new visualization, also add a chart JS under
   `asset/js/charts/` following the `collection-overview.js` pattern.

## Troubleshooting

- **"Error loading subset 'articles'"** — first check `HF_TOKEN`: the
  default dataset is a **private** mirror, so a missing or unscoped token
  surfaces as a generic 401/403 load error. The dataset is also large
  (~185 MB download for `articles`), so check network and disk too.
  The HF cache defaults to `~/.cache/huggingface/datasets/`.
- **"Required column not found"** — the dataset schema may have changed.
  Check the current schema at the HF dataset page and update the
  generator. `DATA_NOTES.md` at the module root has a snapshot of the
  schema as of project inception.
- **Long-running `articles` aggregation** — most time is spent
  downloading + parsing parquet. Subsequent runs use the HF cache so
  they're fast.

## generate_person_dashboards.py

Produces one JSON per Person in the `index` subset, consumed by the
`personDashboard` resource-page block. Output goes to
`asset/data/person-dashboards/{o_id}.json`.

```bash
python3 scripts/generate_person_dashboards.py                     # all persons (~2,600 files)
python3 scripts/generate_person_dashboards.py --limit 5           # smoke test
python3 scripts/generate_person_dashboards.py -v                  # debug logging
python3 scripts/generate_person_dashboards.py --min-cooccurrence 3  # tighter network
python3 scripts/generate_person_dashboards.py --repo myuser/fork  # alternate dataset
```

Neighbor ranking is TF-IDF (`score = cooc × log(N_persons / df)`) with
a minimum co-occurrence floor of 2 (override via `--min-cooccurrence`).
The mixed graph keeps a top-50 cap per role slice. Payload version 4 also
emits `by_type` graphs for Personnes / Organisations / Lieux / Sujets /
Événements, each capped only after filtering the complete scored pool, so
the panel's type control means "top 50 of this type" rather than "members
of this type that happened to enter the mixed top 50". The root `nodes` /
`edges` keys stay unchanged for older clients. Each role root additionally
carries an `over_time` object: its full dated-item span, dated and undated
item totals, and sparse `[year, count]` series for every entity reachable
through the mixed or type-specific top 50. Counts are at item level, so a
repeated metadata value cannot inflate a year.

The generator joins back into the content subsets on `subject` (role:
`subject`) and `author` or `creator` (role: `creator`) through their `*_ids`
(`resolve_linked`). The aggregation
pipeline itself is shared with the entity generator — see
`dashboard_aggregator.py` above; this script only adds the role
buckets and the person header fields.

## generate_entity_dashboards.py

Produces one JSON per non-person entity (Lieux / Organisations /
Sujets / Événements) in the `index` subset, consumed by the
`Visualizations` resource-page block via the `entity` row of `Visualizations::DASHBOARDS`.
Output goes to `asset/data/entity-dashboards/{o_id}.json`.

```bash
python3 scripts/generate_entity_dashboards.py                     # all entities (~1,550 files)
python3 scripts/generate_entity_dashboards.py --type Lieux        # one type only
python3 scripts/generate_entity_dashboards.py --limit 5           # smoke test
python3 scripts/generate_entity_dashboards.py --min-cooccurrence 3
```

Entities with zero mentions still get a placeholder JSON so the
resource page block renders "no data available" states instead of 404-ing.
The output shape mirrors `person-dashboards` exactly but wraps every
section in a `by_role.all` envelope so the person panel JS modules can
be reused unchanged with a no-op facet. Like the person generator,
this is a thin subclass of `dashboard_aggregator.DashboardAggregator`
— it overrides the target filter (`--type`) and the collapsed
subject+spatial reference set, nothing else. Its payload version 4 network
therefore carries the same correctly ranked `by_type` variants described
above, plus the shared sparse `over_time` series.
