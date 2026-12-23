'use strict';

// A legend, a badge and the record they open name the type alike. The names
// are the theme's (config/type-names.json there), published in tokens.json as
// `typeNames`; a rename there fails here until these labels follow.

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = join(__dirname, '..', '..');
const { typeNames } = JSON.parse(readFileSync(join(ROOT, 'tokens.json'), 'utf8'));
const SOURCE = readFileSync(join(ROOT, 'asset', 'js', 'iwac-i18n.js'), 'utf8');

/** Class term → every key that names one record of that class. */
const KEYS = {
    'bibo:Article': ['item_type_article', 'doc_type_Article de presse', 'entity_type_article'],
    'bibo:Issue': ['item_type_publication', 'doc_type_Périodique islamique'],
    'bibo:Document': ['item_type_document', 'doc_type_Document'],
    'bibo:AudioVisualDocument': ['item_type_audiovisual', 'doc_type_Enregistrement audio-visuel'],
    'bibo:Image': ['item_type_image', 'doc_type_Photographie'],
    'bibo:AcademicArticle': ['ref_type_Article de revue'],
    'bibo:Chapter': ['ref_type_Chapitre'],
    'bibo:Thesis': ['ref_type_Thèse'],
    'bibo:Book': ['ref_type_Livre'],
    'bibo:Report': ['ref_type_Rapport'],
    'fabio:BookReview': ['ref_type_Compte rendu'],
    'bibo:PersonalCommunication': ['ref_type_Communication'],
    'bibo:EditedBook': ['ref_type_Ouvrage collectif'],
    'fabio:BlogPost': ['ref_type_Article de blog'],
};

for (const lang of ['en', 'fr']) {
    test(`record types carry the theme's names (${lang})`, () => {
        const context = {
            Intl,
            document: { documentElement: { getAttribute: (name) => (name === 'lang' ? lang : null) } },
            window: { IWACVis: {} },
        };
        vm.createContext(context);
        vm.runInContext(SOURCE, context, { filename: 'iwac-i18n.js' });
        for (const [term, keys] of Object.entries(KEYS)) {
            for (const key of keys) {
                assert.equal(context.window.IWACVis.t(key), typeNames[term][lang], `${term} (${key})`);
            }
        }
    });
}
