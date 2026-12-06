#!/usr/bin/env node
// The rule a page asking for LochViewer is drawn with CaveView by: SilexCaveEmbed.lochViewerLacks(),
// and which viewer a model asks for in the first place, SilexCaveEmbed.viewerAsked(),
// read from the component itself, run in a bare script context with the little of a browser it
// touches as it loads. Each case is a configuration and the keys the editor is told.
//
//   node tests/viewer-choice.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'plugin', 'silexgis-caveview-3d', 'assets', 'js', 'cave-embed.js'), 'utf8');

const noop = () => {};
const window = { addEventListener: noop, setTimeout: noop };
const document = { addEventListener: noop };
vm.runInNewContext(source, { window, document, console });
const lacks = window.SilexCaveEmbed && window.SilexCaveEmbed.lochViewerLacks;
const asked = window.SilexCaveEmbed && window.SilexCaveEmbed.viewerAsked;

let failed = 0;
let count = 0;
function check(name, config, expected) {
	count++;
	const got = lacks ? lacks(config) : null;
	const ok = Array.isArray(got) && got.join(',') === expected.join(',');
	if (!ok) failed++;
	console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok ? '' : ` — got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`));
}

check('a page with a survey and places only', { survey: 'P8_Master.3d', places: [{ label: 'A', station: 'p8.a' }] }, []);
check('published trips', { trips: { list: {} } }, ['trips']);
check('photographs at stations', { pictures: { root: '/p/', byStation: { 'p8.a': ['a.jpg'] } } }, ['pictures']);
check('a pictures table that holds none', { pictures: { root: '/p/', byStation: { 'p8.a': [] } } }, []);
check('the surveyors\' comments asked for on the model', { stationComments: true }, ['stationComments']);
check('the comments turned off', { stationComments: false }, []);
check('a terrain', { terrainDirectory: '/terrain/' }, ['terrainDirectory']);
check('several survey files', { survey: ['a.3d', 'b.3d'] }, ['survey']);
check('one survey file in a list', { survey: ['a.3d'] }, []);
check('a colouring both viewers have, by name', { shadingMode: 'SHADING_DEPTH' }, []);
check('the same, by CaveView\'s number', { shadingMode: 9 }, []);
check('a colouring only CaveView has, by name', { shadingMode: 'SHADING_CURSOR' }, ['shadingMode']);
check('the same, by number', { shadingMode: 4 }, ['shadingMode']);
check('a view both have', { view: 'VIEW_ELEVATION_E' }, []);
check('the free view', { view: 'VIEW_NONE' }, []);
check('a view by number', { view: 3 }, []);
check('a view nobody has', { view: 'VIEW_SIDEWAYS' }, ['view']);
check('the west elevation, by number', { view: 5 }, []);
check('a view by a number CaveView does not have', { view: 7 }, ['view']);
check('a name every object has is no view', { view: 'constructor' }, ['view']);
check('nor a colouring', { shadingMode: 'constructor' }, ['shadingMode']);
check('a tour of views, colourings and layers', { tour: { steps: [{ view: { view: 'VIEW_PLAN', shadingMode: 'SHADING_HEIGHT', stations: false, splays: true, walls: true, scraps: true, entrances: true, box: false, stationLabels: true, autoRotate: true, stationComments: false } }] } }, []);
check('a tour step that asks for the comments', { tour: { steps: [{ caption: 'x' }, { view: { stationComments: true } }] } }, ['tour']);
check('a tour step that asks for a terrain', { tour: { steps: [{ view: { terrain: true } }] } }, ['tour']);
check('a tour step with a colouring only CaveView has', { tour: { steps: [{ view: { shadingMode: 4 } }] } }, ['tour']);
check('a tour step with a view nobody has', { tour: { steps: [{ view: { view: 'VIEW_SIDEWAYS' } }] } }, ['tour']);
check('several at once, in a fixed order', { trips: {}, stationComments: true, terrainDirectory: '/t/', view: 'VIEW_X' }, ['trips', 'stationComments', 'terrainDirectory', 'view']);
const example = JSON.parse(readFileSync(join(root, 'examples', 'page-config.json'), 'utf8'));
check('the example page, which follows trips', example, ['trips']);

// Which viewer: the model element's attribute (the shortcode's), then the configuration, then the site.
function checkAsked(name, attribute, config, site, expected) {
	count++;
	const host = { getAttribute: (n) => (n === 'data-viewer' ? attribute : null) };
	const got = asked ? asked(config, host, site) : null;
	const ok = got === expected;
	if (!ok) failed++;
	console.log((ok ? 'ok    ' : 'FAIL  ') + 'asked: ' + name + (ok ? '' : ` — got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`));
}
checkAsked('nothing says: CaveView', null, {}, {}, 'caveview');
checkAsked('the site alone', null, {}, { viewer: 'lochviewer' }, 'lochviewer');
checkAsked('the configuration over the site', null, { viewer: 'caveview' }, { viewer: 'lochviewer' }, 'caveview');
checkAsked('the configuration over the site, the other way', null, { viewer: 'lochviewer' }, { viewer: 'caveview' }, 'lochviewer');
checkAsked('the shortcode over the configuration', 'caveview', { viewer: 'lochviewer' }, {}, 'caveview');
checkAsked('the shortcode over the configuration, the other way', 'lochviewer', { viewer: 'caveview' }, { viewer: 'caveview' }, 'lochviewer');
checkAsked('a name that is no viewer is passed over', 'dankez', { viewer: 'other' }, { viewer: 'lochviewer' }, 'lochviewer');
checkAsked('written in capitals', null, { viewer: 'LochViewer' }, {}, 'lochviewer');

console.log(`\n${count} checks: ${failed ? failed + ' failed' : 'all good'}`);
process.exit(failed ? 1 : 0);
