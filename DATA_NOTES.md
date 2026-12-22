# IWAC Hugging Face Dataset — Notes

Source: https://huggingface.co/datasets/fmadore/islam-west-africa-collection
License: CC-BY-NC-SA-4.0 · Languages: fr, en · Total rows: ~19,420

> **Note (2026-07):** the precompute pipeline now reads the **private** full
> mirror `fmadore/islam-west-africa-collection-full` (see
> `scripts/iwac_utils.py::DATASET_ID`); loading it requires an `HF_TOKEN`.
> The public URL above remains the user-facing collection this schema
> snapshot describes.

```python
from datasets import load_dataset
ds = load_dataset("fmadore/islam-west-africa-collection-full", name="articles")  # needs HF_TOKEN
```

## Subsets at a glance

| Subset | Rows | Has OCR | Has embeddings | Has AI sentiment | Purpose |
|---|---:|:---:|:---:|:---:|---|
| `articles` | **16,715** | ✓ | ✓ `embedding_OCR` (768; 16,668 rows) + `related_articles` | ✓ (six-model panel) | Digitized newspaper articles — richest subset |
| `publications` | **1,501** | ✓ | ✓ `embedding_tableOfContents` (768; the 603 issues with a ToC) | — | Books, pamphlets, periodicals (Islamic publications) |
| `index` | **7,397** | — | — | — | Authority records (persons/places/orgs/events/subjects) with pre-computed frequency stats |
| `references` | **1,241** | ✓ (digitised rows only) | ✓ `embedding_abstract` (768; the 727 with an abstract) | — | Bibliographic citations |
| `audiovisual` | **1,805**† | ✓ (transcription, sparse) | — | — | Two populations on one class: recordings deposited on physical media (Nigeria, Benin) and videos ingested from public YouTube channels (Burkina Faso). Split on `source_type`, never on `medium`. |
| `documents` | 28 | ✓ | ✓ `embedding_OCR` (768) + `related_articles` | — | Archival materials, non-periodical |
| `images` | 30 | — | ✓ `embedding_image` (768, the photograph itself) | — | Photographs (metadata + `image_url`) |

Row counts measured 2026-10-13; `index`, `references` and `documents` on 2026-12-22.

† `audiovisual` was 47 rows until 2026-08-12, when the YouTube ingest
([IWAC-automation `Audiovisual/youtube_sync.py`](https://github.com/fmadore/IWAC-automation/tree/master/Audiovisual))
began adding channel uploads on Omeka resource template 23. The figure above
was true on 2026-08-13 and is a floor, not a total — treat every count in this
file as a snapshot and read the generated `metadata` block of the JSON bundles
for the live numbers. The cohort brought four fields with it: `source_type`
(`youtube` / `deposited`), `URL` (canonical watch URL), `duration_seconds`, and
a per-row `country` in place of the previous hardcoded `"Nigeria"`.

## Shared column conventions

- **Pipe separator** `|` for multi-value fields (`author`, `subject`, `spatial`, `language`, `Titre alternatif`, `countries`)
- **Missing** → empty string for text, null/NaN for numeric
- **Dates**: ISO `YYYY-MM-DD`
- **Embeddings**: 768-dim `google/embeddinggemma-2` (run upstream from a pinned ONNX export), averaged over chunks for long texts, stored as `list<float32>`. They replaced the `gemini-embedding-2` vectors **in place** on 2026-10-13 ([IWAC-Hugging-Face e79cb11](https://github.com/fmadore/IWAC-Hugging-Face/commit/e79cb11)); the two are different spaces, so every projection, neighbour list and threshold here was rebuilt, and nothing from before that date may be mixed with the new vectors. Column per subset: `embedding_OCR` (articles, documents — title + full text), `embedding_abstract` (references — title + abstract; the old references `embedding_OCR` is **gone**), `embedding_tableOfContents` (publications), `embedding_image` (images). `iwac_embeddings.EMBEDDING_COLUMNS` holds that map. **Cosines run high** in this space (median nearest-neighbour score ≈ 0.91 on articles), so a raw score is not a readable percentage: the UI shows rank and keeps the score for tooltips. Articles and documents also carry `related_articles` (top 10, `"o:id:cosine|…"`) precomputed upstream: within the subset (a document's list names documents, never articles), self excluded, descending score with ties by string `o:id`. Upstream nulls the whole column whenever a vector or the row membership changes, so a filled cell is current for its snapshot and an empty one means "not computed yet". The article dashboards and the documents' `similar_by_id` read it through `iwac_embeddings.parse_related` and compute a list themselves, by the same rules, only for an empty cell.
- **LDA model names** are bundle identities since 2026-10 (`lda-legacy-sha256:…` on articles and French references, `lda-sha256:…` after a refit). Join on `(lda_model_name, lda_topic_id)` as before, but never derive meaning — such as a language — from the name; read it off the rows.
- **Common across all subsets**: `o:id`, `identifier`, `added_date`, `iwac_url`, `thumbnail`
- **Column types.** Since the 2026-09 refactoring of IWAC-Hugging-Face, every Hub push is conformed to declared types. Counts, ids, pages and dates are nullable **`int64`**: `nb_pages`, `nb_mots`, `hijri_year` / `hijri_month` / `hijri_day`, `pub_year`, `lda_topic_id`, `index.frequency`, `audiovisual.duration_seconds`, and the frozen generation-1 `*_subjectivite_score`. `embedding_OCR`, `embedding_abstract`, `embedding_tableOfContents` and `embedding_image` are **`list<float32>`**. Before that, a pandas round trip upstream had published several of those integers as `float64` and every embedding as `list<float64>`. A subset keeps its old types until its next push, so one revision can mix both. On 2026-09-26 the private mirror still had `articles.lda_topic_id`, `articles.nb_pages` and every embedding as `float64`, while most `hijri_*` were already `int64`. Three consequences for generators:
  - **Nulls decide the pandas dtype, not the Hub type.** `datasets.to_pandas()` still turns a nullable `int64` column into `float64` whenever the loaded subset has a null in it. It returns numpy `int64` only when there are none, so the same column can read as float in one run and int in the next. Coerce every cell (`clean_int`, `clean_float`, `pd.to_numeric`, or `int(float(x))` inside a `try`). Compare against the number (`== -1`, `== 1446`), and never call `.astype(int)` without `.dropna()` first. One behaviour does change. Numpy `int64` is not JSON-serialisable, while `float64` is a `float` subclass. A raw cell handed to `save_json` used to be written as `3.0`; it now raises `TypeError`. `iter_records` / `to_dict("records")` already return plain Python ints.
  - **Embeddings arrive as one `float32` numpy array per cell.** Every reader stacks them through `iwac_embeddings.coerce_embedding`, which already cast to `float32`, so cosine similarities and kNN are unchanged. Never write raw vector components to JSON: `float()` of a `float32` element carries its float32 noise (`0.10000000149011612`).
  - **These stay floats:** `lda_topic_prob`, `Richesse_Lexicale_OCR`, `Lisibilite_OCR` and `consensus_subjectivite_score` (a median rank, whose `.5` values are real). `references.nb_pages` stays a **string**, because the source holds ranges and roman numerals (`"iv, 250"`).

## Key dimensions (what we can visualize)

### Time
- `pub_date` on every content subset → timelines (articles dominate with 12k points)
- `added_date` on every subset → "how the collection grew" timeline
- `index.first_occurrence` / `index.last_occurrence` → entity lifespan bars

### Geography
- `country` single-value (6 countries: Burkina Faso, Bénin, Niger, Nigeria, Togo, Côte d'Ivoire)
- `spatial` multi-value (pipe-separated, geographic focus)
- `index` entries where `Type == "Lieux"` carry `Coordonnées` (lat/long) → MapLibre markers
- `index.countries` already aggregated per entity — the countries whose press
  mentions it, never a place's location (use the `Partie de` walk for that)

### Entities (authority file)
The `index` subset is **pre-aggregated** — each row already has:
- `frequency` — documents across articles + publications + references +
  audiovisual that name the entity in ANY role (subject, spatial, author,
  creator, publisher, editor), deduplicated per row. A journalist's figure is
  mostly bylines. The overview blocks' top-entity panels therefore rank on
  subject + spatial tag memberships instead (`iwac_utils.compute_top_entities`).
- `first_occurrence` / `last_occurrence` — date range
- `countries` — pipe-separated list of the countries whose press MENTIONS the
  entity. For a place this is **not** where the place is: `countries[0]` is
  usually Bénin (the most-catalogued press) whatever the place. Resolve a
  place's own country by walking `Partie de` (`iwac_utils.place_country_resolver`).
- `Type` ∈ `{"Personnes", "Organisations", "Lieux", "Événements", "Sujets", "Notices d'autorité"}`
- Person-specific: `Prénom`, `Nom`, `Genre`, `Naissance`
- Place-specific: `Coordonnées`

**Big win**: top-N charts, timelines of entity lifetimes, and geographic maps can be rendered straight from `index` without joining back into `articles`.

### Articles — unique angles

- **LDA topics** (30): `lda_topic_id`, `lda_topic_prob`, `lda_topic_label` → topic-over-time stacked area, topic co-occurrence
- **Lexical metrics**: `Richesse_Lexicale_OCR` (**MATTR** — moving-average TTR, 50-token window, `None` below it; *not* raw TTR, so do not length-normalise it or bin by `nb_mots`), `Lisibilite_OCR` (Flesch FR), `nb_mots` → scatter/distribution charts
- **AI sentiment from several models** (`iwac_utils.SENTIMENT_MODELS`; a model is annotated on Omeka before its HF columns exist, so this list runs ahead of the Hub), each with:
  - `*_centralite_islam_musulmans` ∈ {Très central, Central, Secondaire, Marginal, Non abordé}
  - `*_polarite` ∈ {Très positif, Positif, Neutre, Négatif, Très négatif, Non applicable}
  - `*_subjectivite_score` ∈ {Très objectif, Plutôt objectif, Mixte, Plutôt subjectif, Très subjectif} — **a label, not a number** (see below)
  - `*_centralite_justification` / `*_polarite_justification` / `*_subjectivite_justification` free text (not aggregated by the generators — the item page renders these straight from Omeka)
  - → model-comparison charts, sentiment-over-time, sentiment-by-newspaper/country

  **The column prefix names the exact model**, and since v1.38.0 it is also our canonical id — one string for the HF column, the JSON key, the JS key and the CSS token:

  | Canonical id = HF column prefix | Model | Omeka properties |
  |---|---|---|
  | `gpt_5_6_luna_` | GPT-5.6 Luna | `iwac:gpt56Luna*` |
  | `mistral_small_2603_` | Mistral Small 4 | `iwac:mistralSmall2603*` |
  | `deepseek_v4_flash_0731_` | DeepSeek V4 Flash | `iwac:deepseekV4Flash0731*` |
  | `gemma_4_31b_it_` | Gemma 4 31B | `iwac:gemma431bIt*` |
  | `qwen3_8_27b_` | Qwen3.8 27B | `iwac:qwen3827b*` |
  | `claude_haiku_5_5_` | Claude Haiku 5.5 | `iwac:claudeHaiku55*` |

  Never build these names by hand: call `iwac_utils.resolve_sentiment_columns(df)`, which resolves canonical id → live column and warns loudly if a model resolves to nothing.

  **Two annotation generations coexist on the Hub.** The January–February 2026 generation-1 columns (`gemini_3_flash_preview_`, `gpt_5_mini_`, `ministral_14b_2512_`, keyed on the vendor slots `gemini` / `chatgpt` / `mistral`) still ship, but nothing in this module reads them any more. Generation 2 annotated **only the French- and English-language articles** — 12,305 of 12,356; the ~51 Ewé / Kabiyè / Dendi / untagged articles were skipped deliberately, because the prompt is French and a French-prompted model returns confident but unusable output for them rather than failing visibly.

  **Generation 2 changed subjectivité from a number to a label, and the column name gives no warning** — only the dtype does (`int64` → string). `pd.to_numeric` / `clean_float` on it silently yields NaN for every row, i.e. an empty chart rather than an error. Always go through `iwac_utils.subjectivite_ordinal()`, which maps either form onto the 1–5 scale and returns `None` where the model declined to rate (a few hundred rows per model, and never inferable from the presence of a justification).

  **Treat `*_subjectivite_score` as weak evidence.** Inter-model agreement on this axis is near chance for some pairs and the models do not reproduce their own answers reliably; polarité and centralité are much stronger. The Mistral family is also a systematic outlier on centralité, so a two-of-three "consensus" there is really the other two outvoting it — say so rather than calling it agreement.
- **Semantic embeddings** `embedding_OCR` → 2D projection (UMAP/t-SNE precomputed offline) for "article landscape" scatter

### Linked fields and the authority join (all content types)
`subject`, `spatial`, `author`, `creator`, `editor`, `publisher` and `newspaper` are pipe-separated **labels**; each has an id companion (`subject_ids`, `spatial_ids`, `author_ids`, …, a string column) holding the Omeka ids of the linked items. **Join on the ids, against `index.o:id`** — `iwac_utils.resolve_linked` / `resolve_linked_pairs` (with `linked_cells` to pair the two columns), which every generator's tag, byline and place join goes through since issue #54. The label goes through `index.Titre` (`build_entity_index`, titles before `Titre alternatif`) only on a row whose id column is empty: an all-literal row, or a frame too old to carry the companion. A generator that projects its columns must ask for the `*_ids` too, or it silently falls back to the label join.

What the mirror showed on 2026-11-25, which the helper is built on:

- **Labels and ids align positionally** whenever the two lists have the same length (every subset, every field): the upload writes both from the same values, and **no label differed from its record's current title**, so "stale labels" are not a live problem.
- **The ids list is shorter only where a row mixes links with free-text literals** (≈150 rows, mostly `references.subject` keywords like *trade*, *governance*); the literals are dropped and the order kept. None of those literals spells an index title. A handful of rows also repeat a label whose id appears once.
- **≈2,850 linked ids are not in the `index` subset** — classless authority stubs (no resource class, so outside every exported subset). The id join leaves them unlinked. About 430 of those links (215 stub/record pairs) carry a label equal to a classed record's title (*A. B.*, *Moussouloumi Boukari*, *Grande mosquée de Lomé*, *Dakar*…): the label join used to hand them to that record, which reads like a stub that should be merged into it. That is a curation list, not something to paper over here.
- **13 titles are shared by two to four records** (*Ahmadiyya* the subject and the organisation, *Borgou* the place and the subject, *Mamadou Bamba* ×4, *Peul*, *Mamadou Traoré* …); the label join gave every link to the first record. `newspaper_ids` point to periodical items outside `index` too, so the outlet stays a label everywhere.

## Visualization candidates (rough brainstorm)

### Collection-level (site-wide page block)
- Article count timeline by year, stacked by country
- Top 20 persons / orgs / places / subjects (by subject + spatial tag
  memberships — `index.frequency` also counts bylines)
- Choropleth of the 6 countries + optional marker map from `Lieux` entries
- Language distribution donut
- Sentiment distribution (articles) — one model at a time, never averaged
- LDA topic proportions over time (stacked area)
- Collection growth curve (by `added_date`)

### Entity-level (per-index-item page block)
For an authority record, show its "life in the collection":
- Timeline of mentions (articles by year where subject contains this entity's title)
- Countries bar chart (from `index.countries`)
- Co-mentioned entities (requires join: parse `subject` field in articles, find co-occurrences)
- Top newspapers that covered this entity
- Related entities (from `Relation` / `Partie de` / `A une partie` fields)

### Article-level (per-article page block)
- Sentiment panel: per-model comparison (centrality, polarity, subjectivity bars)
- LDA topic badge
- Readability/word-count mini-stats
- Entities mentioned (parse `subject`, link to authority pages)
- Semantic neighbors (top-N closest articles by embedding cosine — upstream's `related_articles`)

### Publication-level (per-publication page block)
- Table of contents preview + TOC semantic search (embeddings)
- Per-issue timeline if part of a series

## Pre-aggregation strategy (proposed)

Rather than having JS parse parquet at runtime (bad: size, browser can't read parquet directly), use a **Python precompute script** that:

1. Calls `load_dataset()` for each subset
2. Builds aggregated JSON files under `asset/data/`:
   - `asset/data/collection-overview.json` — site-wide aggregates (maybe 50KB)
   - `asset/data/entity-dashboards/{o_id}.json` — per-`index` item, ~5,000 files
   - `asset/data/article-dashboards/{o_id}.json` — per-`article` item, ~12,000 files (only if worth it — might not be)
   - `asset/data/sentiment-timeseries.json` — pre-aggregated sentiment by year × country × model
3. Script is idempotent — skips unchanged rows via hash / mtime
4. Runs on demand, not at page-load — as built, one `scripts/generate_*.py` per bundle, all of them run by `scripts/run_all.py` in CI
5. Output committed to git OR generated in deploy step — as built, generated in CI and published as a release asset (issue #7), never committed

Alternative: write a **single sharded JSON** (e.g., `entities.json` keyed by `o:id`) that JS fetches once and indexes client-side. Good if total size < ~5 MB.

## Confirmed facts

- **HF `o:id` = Omeka item ID on https://islam.zmo.de** → precomputed per-item JSON can be keyed directly by `o:id`, and the existing PHTMLs' `data-item-id="<?= $resource->id() ?>"` wiring needs no translation layer.
- **HF dataset update cadence**: roughly monthly, manual → precompute is a developer-run script, not a scheduled/CI job.
- **Precompute reference**: model new generators on the existing `scripts/generate_*.py` here. (The `iwac-dashboard` project that originally seeded them is deprecated — see below.)

## Provenance: iwac-dashboard (deprecated)

`iwac-dashboard` was a sibling SvelteKit dashboard (static prerender) that read the same HF dataset; the generators and `iwac_utils.py` here were originally ported from it. **It is now deprecated** — this module's `scripts/` is self-contained and the source of truth, with no cross-repo sync constraint. The table below is retained only as historical context for where reusable aggregation patterns came from, not as a live dependency.

Relevant files in that project:

| File | Lines | What it gives us |
|---|---:|---|
| `scripts/iwac_utils.py` | 598 | Original seed for `normalize_country`, `extract_year`, `parse_pipe_separated`, `parse_coordinates`, `load_dataset_safe`, `save_json`, `configure_logging`, `DATASET_ID`, `SUBSETS`; the module's current `scripts/iwac_utils.py` is now canonical. |
| `scripts/generate_overview_stats.py` | 531 | Top-level collection aggregates — direct model for `collection-overview.json` |
| `scripts/generate_index_entities.py` | 278 | Per-entity aggregation from the `index` subset — direct model for per-entity dashboards |
| `scripts/generate_timeline.py` | 377 | Year bucketing for articles, stacked by country |
| `scripts/generate_cooccurrence.py` | 569 | Subject/entity co-occurrence (parses pipe-separated `subject` field) |
| `scripts/generate_treemap.py`, `generate_wordcloud.py`, `generate_world_map.py`, etc. | | Chart-specific generators — mine for focused aggregation patterns only |

`KnowledgeGraph` and `TopicNetwork` are intentionally not ported into `IwacVisualizations`: do not add their generators, routes, UI, data contracts, i18n strings, or Svelte/Sigma/Graphology dependency chain.

The output shape differs: iwac-dashboard wrote **global** JSON files consumed by SvelteKit routes, while this module uses a mix of collection-level page-block bundles and per-item JSON keyed by `o:id` for resource-page blocks. The loading, cleaning, and aggregation primitives are reusable, but the module-side contracts are authoritative.

Dependencies (from iwac-dashboard/scripts/requirements.txt): `datasets`, `pandas`, `pyarrow`, `huggingface-hub`, etc.

## Historical open questions

These are retained only as early-design provenance; they are no longer active roadmap items.

1. **Resource templates**: Resolved in the module block/resource-page wiring and README status table.
2. **Subject → index join**: Resolved by the current generator-specific exact-match and normalization patterns.
3. **v1 priority**: Superseded — collection overview, per-entity, per-person, per-article, publication, and item-set dashboards are live.
4. **Hosting**: Resolved — since issue #7 the bundles and fan-outs are built in CI (`regenerate-data.yml`), published as `iwac-data.zip` on the `data` release and unpacked into `files/iwac-visualizations/` by the admin **Pull latest data** job. `asset/data/` is gitignored, except the two hand-curated event sidecars.
5. **audiovisual / documents**: Resolved — lightweight minimal-item dashboards plus collection-level stats. The audiovisual half was revisited in v1.46.0 when the subset grew by an order of magnitude and became source-aware.
