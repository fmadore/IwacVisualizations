# Native IWAC timelines

The **IWAC Timeline** page block replaces the Knight Lab embeds tracked in
[issue #5](https://github.com/fmadore/IwacVisualizations/issues/5). Its sources are
CSV files committed under `content/timelines/`, English and French versions
of each exhibit. The first two began as the Knight Lab Google Sheets; since v1.83.0 those
sheets are no longer read by anything and can be retired.

| Exhibit | Slug | English page | French page | Dated events per locale |
| --- | --- | --- | --- | --- |
| Hajj in Burkina Faso | `hajj-burkina` | `westafrica/hajj-bf` | `afrique_ouest/hadj-bf` | 14 |
| Student Islamic activism | `aeemb-burkina` | `westafrica/student-activism-bf` | `afrique_ouest/militantisme-islamique-etudiant` | 11 |
| *Intégrisme* in Côte d’Ivoire | `integrisme-cote-d-ivoire` | `westafrica/integrisme-cote-d-ivoire` | `afrique_ouest/integrisme-cote-d-ivoire` | 21 |

Each bundle also has an undated introduction. `config/timelines.json` names each
source file (`content/timelines/<slug>.<locale>.csv`), the page it belongs on, and,
for the first two, the old sheet ID the migration below recognises in a Knight Lab
iframe. A timeline written natively has no such ID: the migration skips it, and an
editor adds its block to the page by hand.

## Edit an exhibit

Open the CSV in Excel or LibreOffice, edit, and save it **as CSV UTF-8** under
the same name (Excel: *File → Save As → CSV UTF-8*). The files carry a UTF-8
byte-order mark so Excel reads the accents; the importer accepts the file with
or without it. The columns are TimelineJS's, plus `ID`. Commit the change: a push
to `main` that touches `content/timelines/**` starts **Regenerate visualization
data**, and **Pull latest data** in Omeka then publishes it.

Write quotation marks as typography, not as the keyboard's straight `"`:
“ ” and ‘ ’ in English, « » in French with a no-break space inside each
guillemet (U+00A0), and ’ for the apostrophe. The importer warns about any
straight double quote left in running text. A quotation set off from the text
is `<blockquote>…</blockquote>`, closed; the theme draws it.

## Generate and publish

```sh
python scripts/generate_timeline.py --minify
# Or through the common runner:
python scripts/run_all.py --only timeline
```

The importer reads the committed CSVs only; it makes no network request. The
output is `asset/data/timelines/index.json` plus `<slug>.en.json` and
`<slug>.fr.json`. These generated files follow the current data-release policy:
they are ignored by Git and published in the immutable data archive. They are
not bundled into the module release. `run_all.py` runs the importer as part of a
complete publication; `validate_data.py` checks the catalogue, every referenced
bundle, dates, HTML, IDs, provenance and orphan files before publication.
Changes to the source manifest trigger the same regeneration workflow as code
changes and as changes to `content/timelines/**`.

All sources are parsed and validated before any output is written. A file that
is not a TimelineJS CSV, unsupported nonempty columns, missing IDs and invalid
dates fail the build; they do not publish an empty replacement. The source path
and its SHA-256 are recorded in every bundle.

## Content contract and authoring

Schema version 1 contains `slug`, `locale`, `title`, `events`, `metadata` and
import `warnings`. Each event has a permanent `id`, `headline`, `textHtml`,
`start`, `end`, `displayDate`, `sourceOrder`, `media`, and `relatedResources`.
Dates are objects such as `{"value":"1996-04","precision":"month"}`. Start
and end precision are independent. A year or month is displayed at its actual
precision; the axis uses calendar bounds without timezone conversion.

- The first undated row is the introduction. A dated `Type=title` row is kept
  as an event with a warning: the English activism sheet currently has one.
- Narrative navigation preserves authored order. The reading view is sorted
  chronologically, with original order breaking ties.
- Every dated row needs an **ID**: permanent lowercase letters, digits and
  hyphens, starting with a letter or digit; maximum 80 characters. `intro` is
  reserved and the introduction row leaves it empty. Share the same ID across
  translations; differences are reported for editorial review. The four
  exhibits' IDs (`event-01` …) are the ones their published links already use.
- **Media Alt** optionally supplies a concise image description. Otherwise
  the caption provides the alt text. Images are fitted, whole, into a fixed
  4:5 frame; clicking opens the original in a new tab. Captions, credits and
  IWAC links are preserved.
- Google Maps and unrecognised media URLs remain ordinary labelled links.
  There is no third-party iframe or automatic media execution.
- `Time`, `End Time`, `Group` and unknown nonempty columns fail validation.
  End month/day, display date and media credit are supported. Per-event
  background overrides are ignored with a warning so the theme owns colour.

HTML is sanitised with nh3 during import and HTMLPurifier at the PHP rendering
boundary. Only narrative tags and safe links survive. HTMLPurifier also gives
every absolute link `target="_blank" rel="noopener"`, so a link to an IWAC item
opens in a new tab and the reader keeps their place; the viewer tells screen
readers so through `aria-describedby`. The purified timeline is kept in
`files/iwac-visualizations.tmp/timeline-cache/<generation>/`, keyed by the
purifier's version and configuration and by the source file's SHA-256, so a
page view reads it instead of purifying every event again; a miss purifies as
before, and the cache goes with its generation when that is pruned. The known trailing
`<blockquote>` typo is repaired when its meaning is unambiguous; ambiguous
unbalanced quotations fail for an author to correct. `relatedResources`
extracts IWAC item/item-set IDs from the preserved links for future cross-links
(with or without `/s/`; an identifier link as `{"type", "identifier"}`);
the importer does not read or join the Hugging Face dataset. The source list
under the block does not use it (see below): it needs the caption's links
only, not the prose's, which point at index entries.

## Editor, reading and interaction

Add **IWAC Timeline** in the page block picker. Choose an exhibit, content
language (site language by default), initial view, and optional opening event
ID. "Site language" is the site's locale setting, else the installation's —
the same rule the embed pages use for `<html lang>`. A timeline that exists in
one language only is shown in that language, on the page as in an embed,
rather than replaced by the "temporarily unavailable" note. The catalogue
comes from the active, verified data generation in `files/`, never a glob of
the module's ignored data directory. An unavailable selection stays visible in
the editor until the corresponding data is imported.

PHP renders all text, media and native event anchors. JavaScript enhances this
into a narrative viewer. One toolbar above the event carries every control a
reader uses repeatedly: the Narrative / All events switch, previous and next,
the event picker, **Copy link to this event** and fullscreen, so none of them
moves when the event changes.
The picker is the exhibit's table of contents, each event's date over its
headline, the current one marked; it opens from a button, takes the arrow keys,
Home and End, and closes on Escape or outside. In the all-events view it scrolls
to the event instead.

The introduction lays out the clippings the events cite beside its prose (under
it on a phone): square crops on hairline frames, each over its dateline and
each a link to its event, under the label *Documents in this timeline*.
`Catalog::collage()` picks at most nine, spread over the whole chronology, and
a count that fills its grid (9 or 6 in rows of three, 4 in rows of two, or all
of three or fewer). The crops are the axis's `files/square/` thumbnails, so they
download once. A sheet without images gets no collage and no room for one, and
an image the sheet gives the title row itself takes precedence.

From a 768px-wide block, every event of the narrative shares one grid cell, so
the stage is as tall as the longest event and nothing below it (the closing
previous/next, the axis, the rest of the page) moves either. A phone keeps each
event's own height, since there the longest event runs to several screens. A
step taken below the stage (the closing buttons, the axis, a swipe) brings the
toolbar back into view when the event's start has scrolled away. Fullscreen uses
the browser's Fullscreen API, or the same layout as an overlay where it is
missing (an iPhone); the toolbar stays pinned while a long event scrolls.

The axis under the event draws a card per event, as TimelineJS did: a square
thumbnail, the date and the headline, its start edge on the event's date (the
middle of a year or month, the first day of a range), with a range's line
running on to its end. Overlapping cards take the next lane down, and the
track scrolls sideways rather than stacking lanes. The scale is not linear
(`timelineModel.scale`): each stretch between two cards gets a fixed share of
the track, about half a card, and the rest is divided by the square root of
each stretch's length. Crowded years get room, so neighbours alternate between
two lanes, and an empty decade shrinks without vanishing. Year labels follow
that scale (`timelineModel.ticks`): decades, then fives, then single years where
they fit, at least 64px apart. The thumbnail is Omeka's
200px `files/square/` derivative of an item image, else the sheet's **Media
Thumbnail**, else the image itself; a map or link shows a Lucide icon, an
event with no media is a text card, and a thumbnail that fails to load leaves
a text card. Arrow keys,
Home and End operate only while focus is inside the timeline; form fields and
links retain their own keyboard behaviour. Horizontal touch swipes change the
event, while vertical scrolling remains available. Controls and axis targets
are at least 44 px. Status changes are announced without moving focus into the
article. Print and JavaScript-disabled pages show the complete reading view.

Share an event with the toolbar's **Copy link to this event** button, which
copies the page address with the event's fragment and turns into a check for a
moment ("Link copied", also announced). The **Link to this event** anchor at the
end of each event's text stays for the all-events view and for a page without
JavaScript; the narrative view hides it. The fragment:

```text
#timeline=aeemb-burkina&slide=event-03&block=block-123
```

The optional `block` parameter disambiguates repeated instances. Without it,
the first instance of that exhibit handles the link. Unknown IDs leave the
current event intact. Native `#block-123-event-03` anchors also work, including
without JavaScript. Block IDs are preserved by the migration below.

## Sources under the timeline

Below the axis, a **Sources** section (*Documents cités* in French) lists the
documents the timeline draws on as a masonry wall of cards: thumbnail, linked
title, then author, newspaper and date. The sheet stores no item IDs, but each
image's **Media Caption** cites its document with a link to the IWAC item
(`https://islam.zmo.de/s/…/item/8397`); `Sources::itemIds()` collects those,
and `Sources::cards()` reads the items through Omeka's API in one search, so a
private or deleted item drops out. The link may also omit `/s/`
(`…/westafrica/item/8397`) or name the item by its identifier
(`…/item/iwac-article-0000123`), the URL shapes IWAC-SEO#8 introduces:
`Sources::identifiers()` collects the latter, and they are resolved on
`dcterms:identifier` in one more query (`View\Helper\BatchReads`); an identifier no readable item
carries drops out. Cards are ordered by the item's own
`dcterms:date`, a dateless one last. Titles carry the record's language through
IWAC-theme's `ResourceLanguage` helper when the site runs that theme.

### Scientific references

After the sources, a **Scientific references** section (*Références
scientifiques*) lists the scholarship the exhibit recommends, as the same cards
(authors from `dcterms:creator`, else `bibo:authorList`; journal or press from
`dcterms:publisher`; year), ordered by date. The list is editorial, not read
from the sheet: each timeline in `config/timelines.json` carries a
`references` array of IWAC item IDs, shared by both languages (an item is one
record on both sites):

```json
{ "slug": "hajj-burkina", "sources": { … }, "references": [15699, 4966, 5076] }
```

The importer copies it into every locale's bundle and fails on anything but
distinct positive integers. An item a caption already cites stays in the
sources and is left out here; a private or deleted item drops out. A timeline
with no `references` shows no section. Editing the list is a data change like
editing a CSV: commit it to `main`, then **Pull latest data** in Omeka.

The markup is IWAC-theme's own: its Media embed block's "Masonry" template and
the cards `common/block-layout/file.phtml` renders. The theme's stylesheet lays
the wall out in CSS columns, and the block enqueues the theme's MiniMasonry and
`media-masonry.js` when the site's theme ships them, so the cards match the
exhibit's other walls. The one module rule caps a card's image at 24rem and
keeps its top in view, since a single newspaper column made cards twice the
height of their neighbours. An embed has no theme stylesheet and shows no
source list; a timeline whose captions cite no item has none either.

The visual design follows IWAC-theme 2.22's press-archive direction: Besley
headings, Source Serif 4 prose, Public Sans controls, ink rules, paper surfaces
and quiet controls. CSS consumes the theme's public tokens and changes theme
without rebuilding or losing selection. No ECharts registration is necessary
for a DOM-only viewer. It loads only the existing shared core and its small
locale-specific bundle through the normal lazy asset loader.

## Migrate the four existing pages

Install the module release and pull a data release containing the four
bundles first. Run from the installed module directory as the server operator,
using an active Omeka global administrator's numeric user ID:

```sh
# Read-only preview, the default:
php bin/migrate-timelines.php --omeka=/var/www/omeka-s --user-id=1

# Apply the same recognition rules and create a new private backup:
php bin/migrate-timelines.php --omeka=/var/www/omeka-s --user-id=1 \
  --apply --backup=/srv/private/iwac-timelines-before.json

# Preview a rollback; add --apply and a NEW --backup path to execute it:
php bin/migrate-timelines.php --omeka=/var/www/omeka-s --user-id=1 \
  --restore=/srv/private/iwac-timelines-before.json
```

The command recognises only the configured source iframe on its configured
site/page. It refuses missing/ambiguous matches, changed sources, mixed-content
HTML blocks and missing data. Already migrated pages are skipped. Apply locks
and rechecks each target, writes a private backup outside the web tree, then
changes only the matched block's layout and data in one database transaction.
Page content, block IDs, positions, attachments and layout settings are retained.
Rollback refuses to overwrite an edited target. Keep the backup until the four
pages have been checked in both languages and themes.

This repository change does not itself modify the live Omeka installation.

## Verification

Run `npm run build`, `npm test`, `php tests/php/run.php`, Python unittest
discovery under `tests/python`, and `npx playwright test timeline.spec.js`.
The browser fixture is rendered from the production reading and source-list
partials (`php tests/php/run.php` fails on a stale one):

```sh
php tests/browser/render-timeline.php > tests/browser/fixtures/timeline.html
php tests/browser/render-timeline.php --local-media > tests/browser/fixtures/timeline-lighthouse.html
```

The second is the page the Lighthouse budgets measure: the same markup with
its two images served locally, because the first cites media on example.org
that are meant to fail and a failing image makes the request count vary.

CI also renders the registered block and editor through real Omeka/Laminas on
the supported version matrix, checks PHP HTMLPurifier, and verifies that the
timeline asset manifest does not load ECharts. Browser tests cover no-JS,
print, scoped keyboard input, repeated blocks, hash changes, touch targets,
reduced motion, failed media and WCAG A/AA checks in both themes.

Local previews using the imported sheet content and IWAC-theme’s stylesheet:
[English / light](images/timeline-light.png),
[French / dark](images/timeline-dark.png),
[French / mobile](images/timeline-mobile.png).
These are implementation previews, not screenshots of a deployed migration.
