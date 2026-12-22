/**
 * IWAC Visualizations — topic explorer block: translations.
 *
 * Moved out of the shared dictionary (asset/js/iwac-i18n.js), which ships in
 * shared-core on every page carrying ANY block: these strings are read by this
 * block alone, so they now travel in its own bundle — built once per locale,
 * with the other locale's table emptied (scripts/i18n-strip.js).
 *
 * Registered at parse time, before the orchestrator loads.
 */
(function () {
    'use strict';
    var ns = window.IWACVis;
    if (!ns || !ns.addTranslations) { return; }

    ns.addTranslations('en', {
        // {count}: the bundle's topics, which the copy used to fix at 30.
        'desc_topic_treemap':           'Each rectangle is one of the {count} themes identified by a statistical topic model (LDA), which groups words commonly used together. Its area shows the number of articles assigned that theme as their strongest match. These groupings support exploration and need interpretation through the texts. Click a rectangle to explore a theme.',
        'desc_topic_treemap_one':       'The rectangle is the one theme identified by a statistical topic model (LDA), which groups words commonly used together. Its area shows the number of articles assigned that theme as their strongest match. These groupings support exploration and need interpretation through the texts. Click the rectangle to explore the theme.',
        'cal_panel_title':              'Publication calendar',
        'desc_topic_calendar':          'When articles classified into this topic were published. Only articles with a full date, down to the day, appear here; those dated to a year or a month alone are left out rather than placed on 1 January.',
        'topic_copy_link':              'Copy link to this topic',
        'topic_link_copied':            'Link copied',
        'desc_topic_countries':         'Distribution of articles in this topic by country of publication.',
        'desc_topic_newspapers':        'Newspapers and periodicals where this topic appears most often.',
        'desc_topic_top_articles':      'Articles ranked by the weight the statistical topic model assigns to this theme. A high weight makes an article a useful example to examine; it is not a probability that the interpretation is correct.',
        'topics_over_time_title':       'Topics over time',
        'topics_over_time_desc':        'Distribution of modelled themes in the collected newspaper articles by publication year. The 12 largest themes are shown separately; the rest are grouped as “Other topics”. Select a band to explore its theme.',
        'topics_weighting_dominant':    'Dominant topic',
        'topics_weighting_weighted':    'Probability-weighted',
        'topics_over_time_min_note': 'Years with fewer than {min} classified articles are left blank.',
        'topics_over_time_too_few': 'Too few articles to show shares ({count}; at least {min} needed)',
        'topics_over_time_dominant_note': 'Each band shows a topic’s share of the articles for which it was the single best label that year, so every year sums to 100%. An article the model split evenly between three topics counts wholly for one of them.',
        'topics_over_time_weighted_note': 'Each band is the average probability the model assigned to that topic across the year’s articles, so an evenly split article contributes to all three of its topics. Only the top {k} topics of each article are recorded, so the stack tops out around {mass}% rather than 100%. The gap reflects thematic weight spread too thinly to be stored, rather than unclassified articles.',
    });

    ns.addTranslations('fr', {
        'Topic distribution':           'Distribution des th\u00e8mes',
        'All topics':                   'Tous les th\u00e8mes',
        'Topics':                       'Th\u00e8mes',
        'Articles classified':          'Articles classifi\u00e9s',
        'Back to all topics':           'Retour \u00e0 tous les th\u00e8mes',
        'cal_panel_title':              'Calendrier de publication',
        'topic_copy_link':              'Copier le lien vers ce th\u00e8me',
        'topic_link_copied':            'Lien copi\u00e9',
        'Most representative articles': 'Articles les plus repr\u00e9sentatifs',
        'desc_topic_treemap':           'Chaque rectangle correspond à l’un des {count} thèmes identifiés par un modèle statistique (LDA), qui regroupe les mots fréquemment employés ensemble. Sa surface indique le nombre d’articles auxquels ce thème est attribué comme correspondance principale. Ces regroupements facilitent l’exploration et demandent une interprétation à partir des textes. Cliquez sur un rectangle pour explorer un thème.',
        'desc_topic_treemap_one':       'Le rectangle correspond au seul thème identifié par un modèle statistique (LDA), qui regroupe les mots fréquemment employés ensemble. Sa surface indique le nombre d’articles auxquels ce thème est attribué comme correspondance principale. Ces regroupements facilitent l’exploration et demandent une interprétation à partir des textes. Cliquez sur le rectangle pour explorer ce thème.',
        'desc_topic_calendar':          'Dates de parution des articles class\u00e9s dans ce th\u00e8me. Seuls les articles dont la date est compl\u00e8te, jusqu\u2019au jour, figurent ici\u202f; ceux dat\u00e9s d\u2019une ann\u00e9e ou d\u2019un mois seulement sont \u00e9cart\u00e9s plut\u00f4t que ramen\u00e9s au 1er janvier.',
        'desc_topic_countries':         'R\u00e9partition des articles de ce th\u00e8me par pays de publication.',
        'desc_topic_newspapers':        'Journaux et p\u00e9riodiques o\u00f9 ce th\u00e8me appara\u00eet le plus souvent.',
        'desc_topic_top_articles':      'Articles classés selon le poids que le modèle statistique attribue à ce thème. Un poids élevé fait de l’article un exemple à examiner\u202f; il ne donne pas la probabilité que l’interprétation soit correcte.',
        'topics_over_time_title':       'Th\u00e8mes au fil du temps',
        'topics_over_time_desc':        'Répartition des thèmes modélisés dans les articles de presse collectés, par année de publication. Les 12 thèmes les plus importants sont affichés séparément\u202f; les autres sont regroupés sous «\u00a0Autres thèmes\u00a0». Sélectionnez une bande pour explorer son thème.',
        'topics_weighting_dominant':    'Th\u00e8me dominant',
        'topics_weighting_weighted':    'Pond\u00e9r\u00e9 par probabilit\u00e9',
        'topics_over_time_min_note': 'Les ann\u00e9es comptant moins de {min} articles class\u00e9s restent vides.',
        'topics_over_time_too_few': 'Trop peu d\u2019articles pour calculer des parts ({count}\u202f; {min} au minimum)',
        'topics_over_time_dominant_note': 'Chaque bande indique la part d\u2019un th\u00e8me parmi les articles dont il constitue le th\u00e8me principal pour l\u2019ann\u00e9e\u202f; le total annuel atteint donc 100\u202f%. Un article que le mod\u00e8le r\u00e9partit \u00e0 parts \u00e9gales entre trois th\u00e8mes est compt\u00e9 enti\u00e8rement pour l\u2019un d\u2019eux.',
        'topics_over_time_weighted_note': 'Chaque bande correspond \u00e0 la probabilit\u00e9 moyenne attribu\u00e9e par le mod\u00e8le \u00e0 ce th\u00e8me sur les articles de l\u2019ann\u00e9e\u202f; un article r\u00e9parti \u00e0 parts \u00e9gales contribue donc \u00e0 ses trois th\u00e8mes. Seuls les {k} th\u00e8mes principaux de chaque article sont enregistr\u00e9s, si bien que l\u2019empilement plafonne autour de {mass}\u202f% et non \u00e0 100\u202f%. L\u2019\u00e9cart correspond \u00e0 un poids th\u00e9matique trop dispers\u00e9 pour \u00eatre enregistr\u00e9, et non \u00e0 des articles laiss\u00e9s sans classement.',
    });
})();
