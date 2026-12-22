/**
 * IWAC Visualizations — Spatial Exploration translations
 *
 * Strings only this block renders. They used to sit in the shared
 * `iwac-i18n.js`, which every block page loads whole — so a block-only
 * string there was bytes every OTHER page paid for and never used (S24).
 *
 * `check-i18n.js` proves the split is correct rather than assuming it: it
 * walks every `t('literal')` in each bundle and fails when a key is not
 * reachable from the shared dictionary plus the dictionaries that bundle
 * carries. Load order matters — this file is FIRST in the block's bundle,
 * so the strings exist before any panel asks for one.
 */
(function () {
    'use strict';

    var ns = window.IWACVis;
    if (!ns || !ns.addTranslations) return;

    ns.addTranslations('en', {
        'places_count_one':          '{count} place',
        'places_count_other':        '{count} places',
        'spatial_pick_hint':         'Choose a person, organisation, event, subject or place to map locations linked to the same records. Without a selection, the map shows all mapped places in the collection.',
        'places_count':              '{count} places',
        'spatial_map_description':   'Larger bubbles indicate places linked to more items in the catalogue. Only places with known coordinates appear on the map. Because the map reflects catalogue records, an unmarked place may simply lack indexing or coordinates. Hover over a place for a preview, or click it for the list of items.',
        'admin_units_count':         '{count} units',
        'admin_units_count_one':     '{count} unit',
        // Place tags, not items: one item can name two places in one region.
        'place_mentions_count':       '{count} place mentions',
        'place_mentions_count_one':   '{count} place mention',
        'spatial_country_level':      'Not on this map: {count} place mentions that name the country as a whole.',
        'spatial_country_level_one':  'Not on this map: {count} place mention that names the country as a whole.',
        'spatial_admin_collection':   'This map always shows the whole collection, not the selected entity.',
        'more_items_click':          '{count} more \u2014 click for the full list',
    });

    ns.addTranslations('fr', {
        'places_count_one':          '{count} lieu',
        'places_count_other':        '{count} lieux',
        'Regions':                   'R\u00e9gions',
        'Region':                    'R\u00e9gion',
        'Prefectures':               'Pr\u00e9fectures',
        'Prefecture':                'Pr\u00e9fecture',
        'Places indexed in the collection': 'Lieux index\u00e9s dans la collection',
        'Pick an entity':            'Choisir une entit\u00e9',
        'spatial_pick_hint':         'Choisissez une personne, une organisation, un \u00e9v\u00e9nement, un sujet ou un lieu pour afficher les lieux associ\u00e9s aux m\u00eames notices. Sans s\u00e9lection, la carte pr\u00e9sente tous les lieux cartographi\u00e9s de la collection.',
        'places_count':              '{count} lieux',
        'View item page':            'Voir la fiche du document',
        'Top places':                'Principaux lieux',
        'Map mode':                  'Mode de carte',
        'Place bubbles':             'Bulles de lieux',
        'Country choropleth':        'Choropl\u00e8the par pays',
        'Administrative choropleth': 'Choropl\u00e8the administrative',
        'Country focus':             'Focus pays',
        'Whole world':               'Monde entier',
        'Admin level':               'Niveau administratif',
        'Scale':                     '\u00c9chelle',
        'Quantile':                  'Quantile',
        'Linear':                    'Lin\u00e9aire',
        'Square root':               'Racine carr\u00e9e',
        'spatial_map_description':   'Les bulles les plus grandes indiquent les lieux associ\u00e9s \u00e0 davantage de documents dans le catalogue. Seuls les lieux disposant de coordonn\u00e9es connues figurent sur la carte. Celle-ci refl\u00e8te les notices de la collection\u00a0: un lieu absent peut simplement manquer d\u2019indexation ou de coordonn\u00e9es. Survolez un lieu pour un aper\u00e7u ou cliquez dessus pour afficher les documents.',
        'admin_units_count':         '{count} unit\u00e9s',
        'admin_units_count_one':     '{count} unit\u00e9',
        'No administrative data':    'Aucune donn\u00e9e administrative',
        'No mapped places':          'Aucun lieu cartographi\u00e9',
        'place_mentions_count':       '{count} mentions de lieu',
        'place_mentions_count_one':   '{count} mention de lieu',
        'spatial_country_level':      'Absentes de cette carte\u00a0: {count} mentions de lieu qui d\u00e9signent le pays entier.',
        'spatial_country_level_one':  'Absente de cette carte\u00a0: {count} mention de lieu qui d\u00e9signe le pays entier.',
        'spatial_admin_collection':   'Cette carte montre toujours l\u2019ensemble de la collection, et non l\u2019entit\u00e9 s\u00e9lectionn\u00e9e.',
        'more_items_click':          '{count} de plus \u2014 cliquez pour la liste compl\u00e8te',
    });
})();
