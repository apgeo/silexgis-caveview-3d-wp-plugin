#!/usr/bin/env node
// The rule a page asking for LochViewer is drawn with CaveView by: SilexCaveEmbed.lochViewerLacks(),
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
check('a tour of views, colourings and layers', { tour: { steps: [{ view: { view: 'VIEW_PLAN', shadingMode: 'SHADING_HEIGHT', stations: false, splays: true, walls: true, scraps: true, entrances: true, box: false, stationLabels: true, autoRotate: true, stationComments: false } }] } }, []);
check('a tour step that asks for the comments', { tour: { steps: [{ caption: 'x' }, { view: { stationComments: true } }] } }, ['tour']);
check('a tour step that asks for a terrain', { tour: { steps: [{ view: { terrain: true } }] } }, ['tour']);
check('a tour step with a colouring only CaveView has', { tour: { steps: [{ view: { shadingMode: 4 } }] } }, ['tour']);
check('several at once, in a fixed order', { trips: {}, stationComments: true, terrainDirectory: '/t/', view: 'VIEW_X' }, ['trips', 'stationComments', 'terrainDirectory', 'view']);
const example = JSON.parse(readFileSync(join(root, 'examples', 'page-config.json'), 'utf8'));
check('the example page, which follows trips', example, ['trips']);

console.log(`\n${count} checks: ${failed ? failed + ' failed' : 'all good'}`);
process.exit(failed ? 1 : 0);
