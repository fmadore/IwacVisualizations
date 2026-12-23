/**
 * IWAC Visualizations — Index Overview translations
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
        'Lifespan × frequency': 'Years represented and recorded frequency',
        'Spatial Coverage': 'Place tags',
        'activity_window_note': 'Showing the {shown} most frequent of {total} entities.',
        'activity_window_all': 'Showing all {total} entities.',
        'Top frequent':              'Most frequent',
            'index.keywords_table_desc': 'Every catalogue tag and the items that carry it, over the whole collection. Add tags to compare their use over time; the most used ones can be charted (100 overall, 30 for one country or newspaper).',
            'index.not_charted': 'Not charted',
            'index.remove_keyword': 'Remove {keyword} from the comparison',
            'index.keywords_undrawn': 'Not drawn with the current filters: {keywords}. Only the most used tags of the collection, of a country or of a newspaper have a count for each year.',
            'index.keywords_desc': 'Items carrying the selected subject or place tags, grouped by publication year. Each tag is counted once per item. Compare changes with the number and kinds of items available for each period.',
            'index.table_desc': 'Search the index entries and see how often each is recorded, the years it spans and the countries of the documents it appears in. Open an entry to see its catalogue record.',
        'index.entries_count':       '{count} entries',
        'index.entries_count_one':   '{count} entry',
        'index.entries_count_other': '{count} entries',
        'index.mentions_unit':       'mentions',
        'index.mentions_unit_one':   'mention',
        'index.mentions_unit_other': 'mentions',
            'index.types_desc': 'Catalogue index entries grouped as people, organisations, places, subjects and events. Each count describes records in the index rather than mentions in source documents.',
            'Facet by': 'Group by',
            'Authority pins': 'Places in the index',
            'Entities by type': 'Index entries by type',
            'Entity Index Explorer': 'Explore the catalogue index',
            'Temporal extent': 'First and last recorded appearances',
        'Explore the prevalence of Dublin Core Subject and Spatial Coverage fields over time.':
            'How often the collection’s Subject and Spatial Coverage tags are used over time. The counts measure cataloguing rather than wording: an item tagged “Terrorism” adds one mention to its year, however many times the word appears in the text.',
        'Top entities':              'Most frequently indexed entries',
        'desc_top_entities':   'People, organisations, places, subjects and events most frequently recorded in the catalogue’s subject and place fields. These counts describe indexed associations, not repetitions of a name within a text. Click a bar to open the corresponding record.',
        'desc_lifespan':       'Each point is an index entry. The horizontal axis shows years between its first and last recorded appearances; the vertical axis shows its recorded frequency. Colours identify entry types. These spans describe the collection’s records, not a person’s lifespan or an organisation’s existence. Click a point to open the record.',
        'desc_temporal_extent': 'First and last year each top entity appears in the corpus (up to 30 per type, ranked by frequency). Each bar spans from earliest to latest mention.',
        'desc_places_map':     'Switch between all places with coordinates in the IWAC index and bubbles counting the items tagged with each place. These counts come from catalogue place fields. A place can be absent because it lacks a tag or coordinates. Click a point to open its record.',
        'top_n_keywords':            '{count} keywords',
        'select_up_to_n':            'Select up to {count} keywords',
        'top_n_over_time':           'Top {count} keywords over time',
        'desc_subjects_bump':        'Rank, in each decade, among the collection’s 100 most used subjects. A subject common in one decade but rare overall is not in that list, so it does not appear here. A line that climbs is a subject gaining ground on the others. A line breaks where the subject drops out of the decade’s top eight; hover over a decade for ranks and counts.',
        'desc_geo_attention':        'How much attention the press gave each country over time, measured by how often articles were catalogued as being about it. Drag the year slider or press play. The colour scale is the same in every year, so a darker country always means heavier coverage, whatever year you are viewing.',
        'geo_attention_map_title':   'Articles catalogued as being about each country, by year',
        // Was 'Spatial Coverage': one capital away from the unrelated
        // 'Spatial coverage' (places on an item's dashboard).
        'index.place_tags':          'Place tags',
    });

    ns.addTranslations('fr', {
        'activity_window_note': 'Affichage des {shown} entités les plus fréquentes sur {total}.',
        'activity_window_all': 'Affichage des {total} entités.',
        'Lifespan × frequency': 'Années représentées et fréquence enregistrée',
        'Total entities':            'Entit\u00e9s au total',
        'With coordinates':          'Avec coordonn\u00e9es',
        'Spatial Coverage': 'Mots-clés de lieux',
        'By newspaper':              'Par journal',
        'Top frequent':              'Plus fr\u00e9quents',
        'Compare':                   'Comparer',
            'index.keywords_table_desc': 'Tous les mots-clés du catalogue et le nombre de documents qui les portent, dans toute la collection. Ajoutez des mots-clés pour comparer leur usage au fil du temps\u202f; les plus employés peuvent être tracés (100 au total, 30 pour un pays ou un journal).',
            'index.not_charted': 'Non tracé',
            'index.remove_keyword': 'Retirer {keyword} de la comparaison',
            'index.keywords_undrawn': 'Non tracés avec les filtres actifs\u00a0: {keywords}. Seuls les mots-clés les plus employés de la collection, d’un pays ou d’un journal ont un décompte par année.',
            'index.keywords_desc': 'Documents portant les mots-clés de sujets ou de lieux sélectionnés, regroupés par année de publication. Chaque mot-clé est compté une fois par document. Comparez les variations au nombre et aux types de documents disponibles pour chaque période.',
            'index.table_desc': 'Recherchez les entrées de l’index et voyez combien de fois chacune est enregistrée, les années qu’elle couvre et les pays des documents où elle apparaît. Ouvrez une entrée pour consulter sa notice.',
        'index.entries_count':       '{count} entrées',
        'index.entries_count_one':   '{count} entrée',
        'index.entries_count_other': '{count} entrées',
        'index.mentions_unit':       'mentions',
        'index.mentions_unit_one':   'mention',
        'index.mentions_unit_other': 'mentions',
            'index.types_desc': 'Entrées de l’index regroupées en personnes, organisations, lieux, sujets et événements. Chaque nombre décrit des notices d’index plutôt que des mentions dans les documents sources.',
        'Places in the index': 'Lieux de l’index',
        'Entity Index Explorer': 'Explorer l’index du catalogue',
        'Keyword Explorer':          'Explorateur de mots-cl\u00e9s',
        'Explore the prevalence of Dublin Core Subject and Spatial Coverage fields over time.':
            'À quelle fréquence les mots-clés Sujet et Couverture spatiale de la collection sont employés au fil du temps. Ces décomptes mesurent l’indexation et non la formulation\u00a0: une notice indexée «\u00a0Terrorisme\u00a0» ajoute une seule mention à son année, quel que soit le nombre d’occurrences du mot dans le texte.',
        'Entities by type': 'Entrées de l’index par type',
        'Top entities':              'Entrées les plus fréquemment indexées',
        'Temporal extent': 'Première et dernière apparition enregistrée',
        'All index entries':         'Toutes les entr\u00e9es de l\u2019index',
        'desc_top_entities':   'Personnes, organisations, lieux, sujets et événements les plus fréquemment enregistrés dans les champs de sujets et de lieux du catalogue. Ces nombres décrivent les associations indexées, et non les répétitions d’un nom dans un texte. Cliquez sur une barre pour ouvrir la notice correspondante.',
        'desc_lifespan':       'Chaque point correspond à une entrée de l’index. L’axe horizontal indique le nombre d’années entre sa première et sa dernière apparition enregistrée\u202f; l’axe vertical, sa fréquence enregistrée. Les couleurs distinguent les types d’entrées. Ces durées décrivent les notices de la collection, sans mesurer la vie d’une personne ou l’existence d’une organisation. Cliquez sur un point pour ouvrir la notice.',
        'desc_temporal_extent': 'Premi\u00e8re et derni\u00e8re ann\u00e9e d\u2019apparition de chaque entit\u00e9 dans le corpus (jusqu\u2019\u00e0 30 par type, class\u00e9es par fr\u00e9quence). Chaque barre va de la mention la plus ancienne \u00e0 la plus r\u00e9cente.',
        'desc_places_map':     'Passez des lieux dotés de coordonnées dans l’index de la CIAO aux bulles comptant les documents associés à chaque lieu. Ces nombres proviennent des champs de lieux du catalogue. Un lieu peut manquer faute d’indexation ou de coordonnées. Cliquez sur un point pour ouvrir sa notice.',
        'Span (years)':              'Dur\u00e9e (ann\u00e9es)',
        'Both layers':               'Les deux couches',
        'Authority pins': 'Lieux de l’index',
        'Layer':                     'Couche',
        'Field':                     'Champ',
        'Facet by': 'Regrouper par',
        'All newspapers':            'Tous les journaux',
        'View mode':                 'Mode d\u2019affichage',
        'top_n_keywords':            '{count} mots-cl\u00e9s',
        'Number to show':            'Nombre \u00e0 afficher',
        'select_up_to_n':            'S\u00e9lectionnez jusqu\u2019\u00e0 {count} mots-cl\u00e9s',
        'Search keywords':           'Rechercher des mots-cl\u00e9s',
        'No keywords selected':      'Aucun mot-cl\u00e9 s\u00e9lectionn\u00e9',
        'Keywords over time':        'Mots-cl\u00e9s dans le temps',
        'All keywords':              'Tous les mots-cl\u00e9s',
        'Keyword':                   'Mot-cl\u00e9',
        'Add':                       'Ajouter',
        'Remove':                    'Retirer',
        'top_n_over_time':           'Les {count} principaux mots-clés dans le temps',
        'Keyword comparison':        'Comparaison de mots-cl\u00e9s',
        'Filtered by country: {country}':     'Filtr\u00e9 par pays\u00a0: {country}',
        'Filtered by newspaper: {newspaper}': 'Filtr\u00e9 par journal\u00a0: {newspaper}',
        'All data (global)':         'Toutes les donn\u00e9es (global)',
        'Select keywords to compare': 'S\u00e9lectionnez des mots-cl\u00e9s \u00e0 comparer',
        'Rising and falling subjects': 'Sujets montants et descendants',
        'desc_subjects_bump':        'Rang, dans chaque décennie, parmi les 100 sujets les plus employés de la collection. Un sujet fréquent dans une décennie mais rare sur l’ensemble n’en fait pas partie et n’apparaît donc pas ici. Une ligne qui monte est un sujet qui gagne du terrain sur les autres. Une ligne s’interrompt quand le sujet sort des huit premiers de la décennie\u202f; survolez une décennie pour voir les rangs et les effectifs.',
        'Geographic attention over time': 'Attention g\u00e9ographique au fil du temps',
        'desc_geo_attention':        'L’attention accordée par la presse à chaque pays au fil du temps, mesurée par la fréquence à laquelle les articles ont été catalogués comme le concernant. Faites glisser le curseur des années ou lancez la lecture. L’échelle de couleurs est identique chaque année, si bien qu’un pays plus foncé signifie toujours une couverture plus forte, quelle que soit l’année affichée.',
        'geo_attention_map_title':   'Articles catalogués comme concernant chaque pays, par année',
        'index.place_tags':          'Mots-clés de lieux',
        'Frequency':                 'Fr\u00e9quence',
        'Play':                      'Lecture',
        'Pause':                     'Pause',
    });
})();
