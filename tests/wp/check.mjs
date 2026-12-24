#!/usr/bin/env node
/**
 * The plugin, driven through a real WordPress.
 *
 * Stands up docker-compose.yml beside this file — WordPress on PHP 7.4 (or WP_IMAGE), MariaDB,
 * the plugin bound read-only — installs WordPress through its own install form, then lets
 * php/setup.php activate the plugin, import the example data set and make three pages. Then it
 * reads what a visitor's browser gets:
 *
 *   - a page configured through the box: the viewer and the component loaded from the plugin's
 *     own copies, the site told the shipped viewer's address, the create() call printed, the
 *     model drawn (a canvas), the place list filled from the data set, the journal's two
 *     sections, the body class swapped by the filter, no uncaught error;
 *   - a page configured by a file named after its slug in the uploads directory: drawn the same;
 *   - a page with the shortcode and no configuration: a console warning naming where to put one;
 *   - a page with no model, and one that loads its own viewer: nothing of the plugin loaded;
 *   - pages that ask for LochViewer: drawn with it from the library the plugin ships, which no
 *     CaveView page loads; nothing requested off the site's origin with the model open, a place
 *     flown to and a station pressed; the same strip and drawing under a theme stylesheet written
 *     to break them; the block covering the window when fullscreen is refused inside a wrapper
 *     that traps it; taken down and made again; a survey that is not there said in the page's
 *     words; a page with trips drawn with CaveView and the reason shown to its editors only; the
 *     shortcode over the configuration, and the site's default;
 *   - the settings screen (in English, then with the site in Romanian), the trips route, the
 *     Deactivate question, and no PHP notice on any of them.
 *
 * Counts and verdicts only.
 *
 *   node tests/wp/check.mjs [--keep]
 *   WP_IMAGE=wordpress:latest node tests/wp/check.mjs
 *
 * Playwright is imported from this repository's node_modules, or from the directory named by
 * PLAYWRIGHT_NODE_MODULES (any project's node_modules with playwright and its Chromium).
 * --keep leaves the stack up at http://127.0.0.1:8091/wp-admin/ (account below).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(process.env.PLAYWRIGHT_NODE_MODULES ? join(process.env.PLAYWRIGHT_NODE_MODULES, 'x.js') : import.meta.url);
const { chromium } = require('playwright');

const PORT = process.env.WP_PORT || '8091';
const BASE = 'http://127.0.0.1:' + PORT;
const IMAGE = process.env.WP_IMAGE || 'wordpress:6.1.1-php7.4-apache';
const USER = 'tester';
const PASSWORD = 'throwaway-admin-password';
const keep = process.argv.includes('--keep');
// The viewer builds the plugin ships, as its main file names them.
const MAIN = readFileSync(join(here, '..', '..', 'plugin', 'silexgis-caveview-3d', 'silexgis-caveview-3d.php'), 'utf8');
const BUILD = /define\( 'SILEX_CE_CAVEVIEW_BUILD', '([^']+)' \);/.exec(MAIN)[1];
const LOCH = /define\( 'SILEX_CE_LOCHVIEWER_BUILD', '([^']+)' \);/.exec(MAIN)[1];
const SHOTS = process.env.SHOTS_DIR || '';

let failed = 0;
let count = 0;
function check(name, ok, detail = '') {
	count++;
	console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : ' — ' + detail));
	if (!ok) failed++;
}
function compose(...args) {
	return execFileSync('docker', ['compose', ...args], { cwd: here, env: { ...process.env, WP_IMAGE: IMAGE, WP_PORT: PORT }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function wpPhp(script, ...args) {
	return compose('exec', '-T', 'wordpress', 'php', '/silex-test/' + script, ...args).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** PHP's own complaints printed into a page with WP_DEBUG on. */
function phpComplaints(html) {
	return (html.match(/<b>(Warning|Notice|Deprecated|Fatal error|Parse error)<\/b>:[^<]*/g) || []).length;
}

async function waitForWordPress() {
	const deadline = Date.now() + 300_000;
	while (Date.now() < deadline) {
		try {
			const r = await fetch(BASE + '/wp-admin/install.php?step=1');
			const body = await r.text();
			if (r.status === 200 && /weblog_title|already installed/i.test(body)) return /already installed/i.test(body);
		} catch { /* not up yet */ }
		await sleep(2000);
	}
	throw new Error('WordPress did not come up on ' + BASE);
}

const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: BASE, locale: 'en-US' });
// Every request off the site's origin is stopped and written down; the LochViewer pages are
// judged by that record, and by the browser's own record of what it loaded.
let offOrigin = [];
let requested = [];
await context.route('**/*', (route) => {
	const u = new URL(route.request().url());
	if (/^https?:$/.test(u.protocol) && u.origin !== BASE) {
		offOrigin.push(u.origin + u.pathname);
		return route.abort();
	}
	return route.continue();
});
await context.routeWebSocket(/.*/, (ws) => { offOrigin.push('websocket ' + ws.url()); ws.close(); });
const page = await context.newPage();
page.setDefaultTimeout(60_000);
let pageErrors = [];
let consoleLines = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (['warning', 'error', 'info'].includes(m.type())) consoleLines.push(m.text()); });
page.on('dialog', (d) => d.dismiss().catch(() => {}));
page.on('request', (r) => requested.push(new URL(r.url()).pathname));

async function visit(url) {
	pageErrors = [];
	consoleLines = [];
	offOrigin = [];
	requested = [];
	const res = await page.goto(url, { waitUntil: 'load' });
	return { status: res.status(), html: await page.content() };
}

/** The viewer the page's model was given, once it has one: 'caveview' or 'lochviewer'. */
async function viewerKind() {
	try {
		return await page.waitForFunction(() => {
			const api = window.SilexCaveEmbed && window.SilexCaveEmbed.get('cave_model');
			return api && api.viewerKind;
		}, null, { timeout: 60_000 }).then((h) => h.jsonValue());
	} catch {
		return null;
	}
}

/** The model drawn with LochViewer: its library's shadow root holds the drawing, and the places are listed. */
async function lochDrawn() {
	try {
		await page.waitForFunction(() => {
			const api = window.SilexCaveEmbed && window.SilexCaveEmbed.get('cave_model');
			const box = document.querySelector('#cave_model > .cave_embed_lochviewer');
			return api && api.viewerKind === 'lochviewer' && api.drawn && box && box.shadowRoot
				&& box.shadowRoot.querySelector('canvas') && document.querySelectorAll('#cave_places li').length >= 5;
		}, null, { timeout: 120_000 });
		return true;
	} catch {
		return false;
	}
}

/** What LochViewer's strip and drawing measure: the visible strip buttons, a button's lettering, the drawing against its box. */
function lochLayout() {
	return page.evaluate(() => {
		const box = document.querySelector('#cave_model > .cave_embed_lochviewer');
		const root = box && box.shadowRoot;
		if (!root) return null;
		const buttons = [...root.querySelectorAll('button')].filter((b) => {
			const r = b.getBoundingClientRect();
			return r.width > 0 && r.height > 0;
		});
		const r = (el) => { const q = el.getBoundingClientRect(); return { x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.width), h: Math.round(q.height) }; };
		const canvas = root.querySelector('canvas');
		const style = buttons[0] ? getComputedStyle(buttons[0]) : null;
		return {
			box: r(box), canvas: canvas ? r(canvas) : null,
			buttons: buttons.map((b) => { const q = r(b); return { x: q.x - r(box).x, y: q.y - r(box).y, w: q.w, h: q.h }; }),
			font: style ? style.fontFamily : '', spacing: style ? style.letterSpacing : '', transform: style ? style.textTransform : '',
		};
	});
}

/** The model's box as a picture, base64 PNG. */
async function modelPicture() {
	return (await page.locator('#cave_model').screenshot()).toString('base64');
}

/** How much of two pictures of the same size differs, in per cent of their pixels; null for pictures of different sizes. */
function differing(a, b) {
	return page.evaluate(async (p) => {
		const read = async (b64) => {
			const img = new Image();
			img.src = 'data:image/png;base64,' + b64;
			await img.decode();
			const c = document.createElement('canvas');
			c.width = img.width; c.height = img.height;
			const g = c.getContext('2d');
			g.drawImage(img, 0, 0);
			return { d: g.getImageData(0, 0, c.width, c.height).data, w: img.width, h: img.height };
		};
		const A = await read(p[0]), B = await read(p[1]);
		if (A.w !== B.w || A.h !== B.h) return null;
		let n = 0;
		for (let i = 0; i < A.d.length; i += 4) {
			if (Math.abs(A.d[i] - B.d[i]) > 24 || Math.abs(A.d[i + 1] - B.d[i + 1]) > 24 || Math.abs(A.d[i + 2] - B.d[i + 2]) > 24) n++;
		}
		return +(100 * n / (A.d.length / 4)).toFixed(2);
	}, [a, b]);
}

/** The model as it stands after the page asked for a place: before its survey landed (held), or once it had (late). */
async function focusPicture(url, ref, held) {
	if (held) {
		await page.goto(url, { waitUntil: 'commit' });
		await page.waitForFunction(() => window.SilexCaveEmbed && window.SilexCaveEmbed.get('cave_model'), null, { timeout: 60_000 });
		const early = await page.evaluate((r) => { const api = window.SilexCaveEmbed.get('cave_model'); const was = api.loaded; api.focus(r); return !was; }, ref);
		await page.waitForFunction(() => window.SilexCaveEmbed.get('cave_model').drawn, null, { timeout: 120_000 });
		await sleep(7000);
		return { early, picture: await modelPicture() };
	}
	await page.goto(url, { waitUntil: 'load' });
	await page.waitForFunction(() => { const a = window.SilexCaveEmbed && window.SilexCaveEmbed.get('cave_model'); return a && a.drawn; }, null, { timeout: 120_000 });
	await sleep(5000);
	await page.evaluate((r) => window.SilexCaveEmbed.get('cave_model').focus(r), ref);
	await sleep(7000);
	return { early: false, picture: await modelPicture() };
}

/** Whether the strip's toggle of that name is pressed: 'true', 'false', or null where there is none. */
function stripToggle(label) {
	return page.evaluate((l) => {
		const root = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot;
		const b = [...root.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === l);
		return b ? b.getAttribute('aria-pressed') : null;
	}, label);
}

async function shot(name) {
	if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') });
}

/** The model on the page: drawn (a canvas inside the container), its place list filled. */
async function modelDrawn() {
	try {
		await page.waitForFunction(() => {
			const model = document.getElementById('cave_model');
			const places = document.querySelectorAll('#cave_places li, #cave_places a');
			return model && model.querySelector('canvas') && places.length >= 5;
		}, null, { timeout: 90_000 });
		return true;
	} catch {
		return false;
	}
}

let verdict = 1;
try {
	console.log('image ' + IMAGE);
	compose('up', '-d');
	const installed = await waitForWordPress();
	check('the stack answers on 127.0.0.1:' + PORT, true);
	if (!installed) {
		const res = await page.request.post(BASE + '/wp-admin/install.php?step=2', {
			form: {
				weblog_title: 'CaveView 3D (test)', user_name: USER, admin_password: PASSWORD, admin_password2: PASSWORD,
				admin_email: 'tester@example.invalid', blog_public: '0', Submit: 'Install WordPress', language: '',
			},
		});
		check('WordPress installs through its own install form', res.status() === 200 && /Success!/.test(await res.text()), 'status ' + res.status());
	}
	wpPhp('site-language.php', '');
	const setup = JSON.parse(wpPhp('setup.php'));
	check('the plugin activates', setup.activated === true);
	check('the example data set imports from a zip archive', /^imported \d+$/.test(setup.import), setup.import);

	// ---- the page configured through the box -------------------------------------------
	let r = await visit(setup.box);
	check('box page: answers 200 with no PHP notice', r.status === 200 && phpComplaints(r.html) === 0, `status ${r.status}, ${phpComplaints(r.html)} notice(s)`);
	const scripts = await page.$$eval('script[src]', (els) => els.map((e) => new URL(e.src).pathname));
	const ix = (tail) => scripts.findIndex((s) => s.endsWith(tail));
	check('box page: the viewer comes from the build the plugin ships', ix(`/plugins/silexgis-caveview-3d/vendor/caveview/${BUILD}/js/CaveView2.min.js`) >= 0);
	const order = [`/vendor/caveview/${BUILD}/js/CaveView2.min.js`, '/assets/js/lightbox.js', '/assets/js/text-autolink.js', '/assets/js/cave-embed.js', '/assets/js/silexgis-trips.js', '/assets/js/cave-trips.js'].map(ix);
	check('box page: the six scripts load in order, from the plugin', order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), order.join(','));
	check('box page: the stylesheet comes from the plugin', (await page.$$eval('link[rel=stylesheet]', (els) => els.map((e) => e.href))).some((h) => h.includes('/plugins/silexgis-caveview-3d/assets/css/cave-embed.css?ver=')));
	const site = await page.evaluate(() => window.SilexCaveEmbedSite);
	check('box page: the site tells pages the shipped viewer as home', site && site.home === `/wp-content/plugins/silexgis-caveview-3d/vendor/caveview/${BUILD}/`, site && site.home);
	check('box page: and the root its trips source asks trips/<slot> under', site && site.tripsBase === '/wp-json/silexgis-caveview/v1/', site && site.tripsBase);
	// Asked the way cave-trips.js asks it: base + 'trips/' + slot + '/live'.
	const viaBase = await page.evaluate((b) => fetch(b + 'trips/example-1/live').then((r) => r.status), site && site.tripsBase);
	check('box page: that root answers for a slot the site holds', viaBase !== 404, 'status ' + viaBase);
	check('box page: and the imported data set', site && site.datasets && site.datasets.example && /\/uploads\/silexgis-caveview-3d\/datasets\/example\/$/.test(site.datasets.example.base || ''), JSON.stringify(site && site.datasets));
	check('box page: the create() call is printed', /window\.SilexCaveEmbed\.create\(/.test(r.html));
	check('box page: the model is drawn and its places listed from the data set', await modelDrawn());
	check('box page: the journal\'s shortcodes are expanded into their elements', (await page.$$('.cave_columns .cave_stats[data-for="cave_model"]')).length === 1
		&& (await page.$$('.cave_columns [data-trip-log][data-for="cave_model"]')).length === 1 && !/\[silexgis_cave/.test(r.html));
	check('box page: the body class filter swapped "page"', await page.evaluate(() => document.body.classList.contains('silex-wide-page') && !document.body.classList.contains('page')));
	check('box page: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- fullscreen refused, inside an ancestor that traps a fixed element ------------------
	// What an iPhone does to an element's fullscreen, on a theme whose wrapper is transformed:
	// the viewer must cover the window from under <body> and come back to its place after.
	const before = await page.evaluate(() => {
		Element.prototype.requestFullscreen = function () { return Promise.reject(new TypeError('refused')); };
		Element.prototype.webkitRequestFullscreen = undefined;
		document.querySelector('.cave_embed').parentElement.style.transform = 'translateZ(0)';
		return document.getElementById('cave_model').getBoundingClientRect().height;
	});
	const pressFullscreen = () => page.evaluate(() => {
		const bar = document.querySelector('.cv-toolbar');
		const buttons = bar ? [...bar.children] : [];
		buttons[buttons.length - 1].click();
	});
	await pressFullscreen();
	await sleep(800);
	const covered = await page.evaluate(() => {
		const m = document.getElementById('cave_model');
		const r = m.getBoundingClientRect();
		const c = m.querySelector('canvas').getBoundingClientRect();
		return { underBody: m.parentElement === document.body, w: r.width, h: r.height, cw: c.width, ch: c.height, vw: innerWidth, vh: innerHeight };
	});
	check('refused fullscreen: the viewer covers the window from under <body>',
		covered.underBody && Math.abs(covered.w - covered.vw) < 2 && Math.abs(covered.h - covered.vh) < 2, JSON.stringify(covered));
	check('refused fullscreen: and the model is drawn at that size', Math.abs(covered.cw - covered.vw) < 24 && Math.abs(covered.ch - covered.vh) < 24, JSON.stringify(covered));
	await pressFullscreen();
	await sleep(800);
	const back = await page.evaluate(() => {
		const m = document.getElementById('cave_model');
		return { inBlock: Boolean(m.closest('.cave_embed')), h: m.getBoundingClientRect().height };
	});
	check('refused fullscreen: given back, the viewer is in its block at its height', back.inBlock && Math.abs(back.h - before) < 2, JSON.stringify({ ...back, before }));
	check('refused fullscreen: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- the page configured by a file named after its slug ------------------------------
	r = await visit(setup.file);
	check('file page: the file from the uploads\' pages directory is loaded last', (await page.$$eval('script[src]', (els) => els.map((e) => new URL(e.src).pathname))).pop() === '/wp-content/uploads/silexgis-caveview-3d/pages/model-by-file.js');
	check('file page: the model is drawn and its places listed', await modelDrawn());
	check('file page: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- a page drawn with LochViewer -------------------------------------------------------
	r = await visit(setup.loch);
	check('LochViewer page: answers 200 with no PHP notice', r.status === 200 && phpComplaints(r.html) === 0, `status ${r.status}, ${phpComplaints(r.html)} notice(s)`);
	check('LochViewer page: the shortcode\'s choice is on the model\'s element', (await page.$$('#cave_model[data-viewer="lochviewer"]')).length === 1);
	check('LochViewer page: the model is drawn with LochViewer and its places listed', await lochDrawn());
	const lib = `/wp-content/plugins/silexgis-caveview-3d/vendor/dankez-caveview/${LOCH}/`;
	check('LochViewer page: the library is the one the plugin ships, and its workers come from beside it',
		requested.includes(lib + 'lochviewer.js') && requested.some((p) => p.startsWith(lib + 'assets/') && /worker/.test(p)), requested.filter((p) => p.includes('dankez')).length + ' file(s) from it');
	// Served as the library needs: a module and its workers as JavaScript, its fonts and its texture as what they are.
	const served = {};
	const shipped = readdirSync(join(here, '..', '..', 'plugin', 'silexgis-caveview-3d', 'vendor', 'dankez-caveview', LOCH, 'assets')).map((n) => 'assets/' + n);
	for (const f of ['lochviewer.js', ...shipped]) {
		const ext = f.split('.').pop();
		if (served[ext]) continue;
		const res = await page.request.get(BASE + lib + f);
		served[ext] = (res.headers()['content-type'] || '').split(';')[0];
	}
	check('LochViewer page: the library\'s files are served with the types it needs', /^(text|application)\/javascript$/.test(served.js || '')
		&& served.woff2 === 'font/woff2' && served.webp === 'image/webp', JSON.stringify(served));
	await sleep(3000);
	await shot('loch-model');
	const plain = await lochLayout();
	check('LochViewer page: its strip of controls is drawn over the model', plain && plain.buttons.length >= 3, JSON.stringify(plain && plain.buttons.length));
	check('LochViewer page: the drawing fills the model\'s box', plain && plain.canvas && Math.abs(plain.canvas.w - plain.box.w) < 3 && Math.abs(plain.canvas.h - plain.box.h) < 3, JSON.stringify(plain && { box: plain.box, canvas: plain.canvas }));
	// A place flown to from the list, a link in the text followed, a station pressed.
	await page.click('#cave_places a.cave_place_link');
	let labelled = false;
	try { await page.waitForSelector('#cave_model .cave_embed_place_label.is_shown', { timeout: 30_000 }); labelled = true; } catch { /* not shown */ }
	check('LochViewer page: a place chosen in the list is flown to and labelled', labelled);
	await page.click('a.cv_goto[data-selection]');
	await sleep(3000);
	const swept = await page.evaluate((base) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /^https?:/.test(n) && !n.startsWith(base)), BASE);
	check('LochViewer page: nothing was asked of another origin, with the model open, a place flown to and a link followed',
		offOrigin.length === 0 && swept.length === 0, `${offOrigin.length} stopped, ${swept.length} in the browser's record`);
	// The tour: two steps of views, a colouring and layers, then what the reader had given back.
	// The viewer's own strip shows the layers it draws, so the stations' switch says whether the
	// tour's step reached the viewer and whether the end gave the reader's choice back.
	const stationsBefore = await stripToggle('Stations');
	const started = await page.evaluate(() => window.SilexCaveEmbed.get('cave_model').tour.start());
	await sleep(400);
	const caption = await page.evaluate(() => (document.querySelector('#cave_model .cave_embed_caption_overlay.is_shown') || {}).textContent || '');
	const stationsInStep = await stripToggle('Stations');
	await sleep(2600);
	const over = await page.evaluate(() => !window.SilexCaveEmbed.get('cave_model').tour.running);
	const stationsAfter = await stripToggle('Stations');
	const toured = { started, caption, over, stations: [stationsBefore, stationsInStep, stationsAfter] };
	check('LochViewer page: the tour runs its steps, they reach the viewer, and the end gives the reader\'s layers back',
		started && caption === 'From above' && over && stationsBefore === 'false' && stationsInStep === 'true' && stationsAfter === 'false', JSON.stringify(toured));
	check('LochViewer page: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- "Open the full viewer": the library's whole interface in a window of its own --------
	const FULL = 'Open the full viewer';
	r = await visit(setup.loch);
	await lochDrawn();
	await page.evaluate(() => window.SilexCaveEmbed.get('cave_model').focus('p8.christmas_aven.2'));
	await sleep(5000);
	const compactButtons = (await lochLayout()).buttons.length;
	const fullButton = page.getByRole('button', { name: FULL });
	check('LochViewer page: the strip offers the full viewer', (await fullButton.count()) === 1);
	const popupErrors = [];
	let popup = null;
	try {
		[popup] = await Promise.all([page.waitForEvent('popup', { timeout: 30_000 }), fullButton.click()]);
	} catch { /* none opened */ }
	let full = null;
	if (popup) {
		popup.on('pageerror', (e) => popupErrors.push(e.message));
		await popup.waitForFunction(() => document.body.getAttribute('data-resumed'), null, { timeout: 120_000 }).catch(() => {});
		await sleep(2000);
		full = await popup.evaluate(() => {
			const root = document.getElementById('viewer').shadowRoot;
			return {
				resumed: document.body.getAttribute('data-resumed'), title: document.title,
				canvas: Boolean(root && root.querySelector('canvas')),
				buttons: root ? [...root.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0).length : 0,
			};
		});
		full.url = popup.url();
	}
	check('full viewer: a press opens a window on the plugin\'s own page for it, and the model is drawn there',
		popup && full.url.startsWith(BASE + '/wp-content/plugins/silexgis-caveview-3d/assets/lochviewer-full.html') && full.resumed === 'true' && full.canvas,
		JSON.stringify(full));
	check('full viewer: with the whole interface, not the strip', full && full.buttons > compactButtons, JSON.stringify({ compact: compactButtons, full: full && full.buttons }));
	check('full viewer: named after the survey', full && /\.3d\b/.test(full.title), JSON.stringify(full && full.title));
	if (popup && SHOTS) await popup.screenshot({ path: join(SHOTS, 'loch-full-window.png') });
	const sweptFull = popup ? await popup.evaluate((base) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /^https?:/.test(n) && !n.startsWith(base)), BASE) : [];
	check('full viewer: nothing asked of another origin by either window', offOrigin.length === 0 && sweptFull.length === 0, `${offOrigin.length} stopped, ${sweptFull.length} in the window's record`);
	check('full viewer: no uncaught error in either window', pageErrors.length === 0 && popupErrors.length === 0, pageErrors.concat(popupErrors).slice(0, 3).join(' | '));
	if (popup) await popup.close();
	// Opened by hand, with no model's page behind it, the window says where it opens from.
	const lone = await context.newPage();
	await lone.goto(BASE + '/wp-content/plugins/silexgis-caveview-3d/assets/lochviewer-full.html');
	check('full viewer: opened by itself, it says it opens from a model\'s page', /model/.test(await lone.textContent('#viewer')));
	await lone.close();

	// ---- a station pressed ------------------------------------------------------------------------
	// The page draws its stations in a colour nothing else on the model has (its own LochViewer
	// settings), so one can be found in the picture and pressed: first one beside the place just
	// flown to, then that place itself, which stands marked in the middle of the model.
	r = await visit(setup.lochPress);
	check('press page: drawn with LochViewer, with the page\'s own LochViewer layers', (await lochDrawn()) && (await stripToggle('Stations')) === 'true', String(await stripToggle('Stations').catch(() => 'no strip')));
	await page.evaluate(() => document.querySelector('#cave_places a.cave_place_link').click());
	await sleep(5000);
	const viewerBox = page.locator('#cave_model > .cave_embed_lochviewer');
	// The picture first: taking it scrolls the box into view, and the box is placed after that.
	const pictured = (await viewerBox.screenshot()).toString('base64');
	const at = await viewerBox.boundingBox();
	const spot = await page.evaluate(async (b64) => {
		const img = new Image();
		img.src = 'data:image/png;base64,' + b64;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.width; c.height = img.height;
		const g = c.getContext('2d');
		g.drawImage(img, 0, 0);
		const d = g.getImageData(0, 0, c.width, c.height).data;
		const magenta = (x, y) => { const i = 4 * (y * c.width + x); return d[i] > 200 && d[i + 1] < 90 && d[i + 2] > 200; };
		const cx = c.width / 2, cy = c.height / 2;
		const found = [];
		for (let y = 80; y < c.height - 40; y++) {
			for (let x = 40; x < c.width - 40; x++) {
				if (magenta(x, y) && Math.hypot(x - cx, y - cy) >= 40) found.push({ x, y });   // the place just flown to stands in the middle
			}
		}
		// Each square drawn, small and perhaps only its outline, as the middle of the coloured
		// pixels around it; the nearest few to the middle of the model, each a square of its own.
		const squares = [];
		for (const f of found) {
			if (squares.some((s) => Math.hypot(s.x - f.x, s.y - f.y) <= 14)) continue;
			const near = found.filter((g) => Math.abs(g.x - f.x) <= 5 && Math.abs(g.y - f.y) <= 5);
			const x = Math.round(near.reduce((a, g) => a + g.x, 0) / near.length);
			const y = Math.round(near.reduce((a, g) => a + g.y, 0) / near.length);
			squares.push({ x, y, r: Math.hypot(x - cx, y - cy) });
		}
		squares.sort((a, b) => a.r - b.r);
		return { spots: squares.slice(0, 4).map((s) => ({ x: s.x, y: s.y })), count: found.length };
	}, pictured);
	check('press page: a page that turns the full viewer off has no button for it', (await page.getByRole('button', { name: FULL }).count()) === 0);
	check('press page: the stations are drawn in the page\'s colour', spot.count > 20 && spot.spots.length > 0, JSON.stringify(spot));
	// A square seen in the picture may lie under a leg, or under another square: the nearest few are
	// pressed in turn until one is taken for a station.
	let card = false;
	const pressed = [];
	for (const s of spot.spots) {
		await page.mouse.click(at.x + s.x, at.y + s.y);
		pressed.push([s.x, s.y]);
		try {
			await page.waitForFunction(() => {
				const root = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot;
				const el = root && root.querySelector('.station-detail-card');
				return el && el.getBoundingClientRect().width > 0;
			}, null, { timeout: 8_000 });
			card = true;
			break;
		} catch { /* not taken for a station; the next */ }
	}
	check('press page: a station pressed opens the viewer\'s card for it', card, JSON.stringify({ pressed, box: at }));
	// The mark the library draws round the place flown to once took the press for itself, so a
	// press there opened nothing. The card is closed first: at this width it sits over the lower
	// half of the model and could take the press instead.
	const flownTo = await page.evaluate(() => document.querySelector('#cave_places a.cave_place_link').getAttribute('data-selection'));
	const closed = await page.evaluate(() => {
		const el = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot.querySelector('.station-detail-card');
		const x = el && [...el.querySelectorAll('button')].find((b) => /^close$/i.test(b.getAttribute('aria-label') || ''));
		if (!x) return false;
		x.click();
		return true;
	});
	await sleep(800);
	await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
	let markedCard = false;
	try {
		await page.waitForFunction((ref) => {
			const el = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot.querySelector('.station-detail-card');
			return el && el.getBoundingClientRect().width > 0 && el.textContent.includes(ref);
		}, flownTo, { timeout: 8_000 });
		markedCard = true;
	} catch { /* no card, or another station's */ }
	const cardSays = await page.evaluate(() => {
		const el = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot.querySelector('.station-detail-card');
		return el ? el.getAttribute('aria-label') : null;
	});
	check('press page: a press on the place flown to, marked in the middle, opens its card', closed && markedCard, JSON.stringify({ flownTo, closed, card: cardSays }));
	await sleep(1500);
	const sweptPress = await page.evaluate((base) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /^https?:/.test(n) && !n.startsWith(base)), BASE);
	check('press page: nothing was asked of another origin, with a place flown to and a station pressed',
		offOrigin.length === 0 && sweptPress.length === 0, `${offOrigin.length} stopped, ${sweptPress.length} in the browser's record`);
	await shot('loch-press');
	check('press page: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- a place asked for before the survey landed; the block taking the screen and giving it back ----
	for (const [kind, url] of [['LochViewer', setup.loch], ['CaveView', setup.lochRuled]]) {
		const held = await focusPicture(url, 'p8.christmas_aven.2', true);
		const late = await focusPicture(url, 'p8.christmas_aven.2', false);
		const d = await differing(held.picture, late.picture);
		check(`${kind}: a place asked for while the survey was coming is shown as one asked for after it`, held.early && d !== null && d < 1, JSON.stringify({ askedEarly: held.early, percentDiffering: d }));
		await page.evaluate(() => window.SilexCaveEmbed.get('cave_model').fullscreen('model'));
		await sleep(3000);
		await page.evaluate(() => window.SilexCaveEmbed.get('cave_model').fullscreen(null));
		await sleep(5000);
		const d2 = await differing(late.picture, await modelPicture());
		check(`${kind}: the place flown to is still in view after the block had the whole screen and gave it back`, d2 !== null && d2 < 1, JSON.stringify({ percentDiffering: d2 }));
	}

	// ---- the same page under a theme stylesheet written to break it -------------------------
	r = await visit(setup.loch + (setup.loch.includes('?') ? '&' : '?') + 'hostile=1');
	check('hostile theme: its stylesheet is on the page', (await page.$$eval('link[rel=stylesheet]', (els) => els.map((e) => e.href))).some((h) => h.includes('test-hostile-theme.css')));
	check('hostile theme: the model is drawn with LochViewer all the same', await lochDrawn());
	await sleep(2500);   // the theme's own transitions settle
	await shot('loch-model-hostile');
	const hostile = await lochLayout();
	const sameStrip = plain && hostile && plain.buttons.length === hostile.buttons.length
		&& plain.buttons.every((b, i) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(b[k] - hostile.buttons[i][k]) <= 1));
	check('hostile theme: the strip\'s buttons stand where and as large as without it', sameStrip, JSON.stringify({ plain: plain && plain.buttons.slice(0, 3), hostile: hostile && hostile.buttons.slice(0, 3) }));
	check('hostile theme: and their lettering is the viewer\'s, not the theme\'s', hostile && !/comic/i.test(hostile.font) && hostile.spacing === plain.spacing && hostile.transform === plain.transform, JSON.stringify(hostile && { font: hostile.font, spacing: hostile.spacing, transform: hostile.transform }));
	check('hostile theme: the drawing still fills the model\'s box', hostile && hostile.canvas && Math.abs(hostile.canvas.w - hostile.box.w) < 3 && Math.abs(hostile.canvas.h - hostile.box.h) < 3, JSON.stringify(hostile && { box: hostile.box, canvas: hostile.canvas }));
	check('hostile theme: no uncaught error', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- the reader choosing Romanian: the library's own strip speaks it too -----------------
	r = await visit(setup.loch);
	await lochDrawn();
	const stripLabels = () => page.evaluate(() => [...document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot.querySelectorAll('button')]
		.map((b) => b.getAttribute('aria-label') || b.title || ''));
	const englishStrip = await stripLabels();
	const roChoice = page.locator('.cave_lang_choice[data-lang="ro"]');
	const canChoose = (await roChoice.count()) === 1;
	if (canChoose) {
		await Promise.all([page.waitForEvent('load', { timeout: 60_000 }), roChoice.click()]);
		await lochDrawn();
	}
	const romanianStrip = canChoose ? await stripLabels() : [];
	check('Romanian chosen on a LochViewer page: the library\'s strip is in Romanian',
		canChoose && englishStrip.some((l) => /fullscreen/i.test(l)) && romanianStrip.includes('Ecran complet') && !romanianStrip.some((l) => /fullscreen/i.test(l)),
		JSON.stringify({ canChoose, english: englishStrip.slice(0, 4), romanian: romanianStrip.slice(0, 4) }));
	await page.evaluate(() => { try { localStorage.removeItem('silexCaveEmbed.language'); } catch (e) { /* nothing kept */ } });

	// ---- fullscreen refused, inside an ancestor that traps a fixed element ------------------
	r = await visit(setup.loch);
	await lochDrawn();
	const lochBefore = await page.evaluate(() => {
		Element.prototype.requestFullscreen = function () { return Promise.reject(new TypeError('refused')); };
		Element.prototype.webkitRequestFullscreen = undefined;
		document.querySelector('.cave_embed').parentElement.style.transform = 'translateZ(0)';
		return document.getElementById('cave_model').getBoundingClientRect().height;
	});
	const pressLochFullscreen = () => page.evaluate(() => {
		const root = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot;
		const button = [...root.querySelectorAll('button')].find((b) => /fullscreen/i.test(b.getAttribute('aria-label') || b.title || ''));
		if (!button) return false;
		button.click();
		return true;
	});
	check('LochViewer fullscreen: the strip offers it', await pressLochFullscreen());
	await sleep(1200);
	const lochCovered = await page.evaluate(() => {
		const block = document.querySelector('.cave_embed');
		const m = document.getElementById('cave_model').getBoundingClientRect();
		const c = document.querySelector('#cave_model > .cave_embed_lochviewer').shadowRoot.querySelector('canvas').getBoundingClientRect();
		return { underBody: block.parentElement === document.body, w: m.width, h: m.height, cw: c.width, ch: c.height, vw: innerWidth, vh: innerHeight };
	});
	check('LochViewer fullscreen refused: the block covers the window from under <body>',
		lochCovered.underBody && Math.abs(lochCovered.w - lochCovered.vw) < 2 && Math.abs(lochCovered.h - lochCovered.vh) < 2, JSON.stringify(lochCovered));
	check('LochViewer fullscreen refused: and the model is drawn at that size', Math.abs(lochCovered.cw - lochCovered.vw) < 24 && Math.abs(lochCovered.ch - lochCovered.vh) < 24, JSON.stringify(lochCovered));
	await shot('loch-fullscreen-refused');
	await pressLochFullscreen();
	await sleep(1200);
	const lochBack = await page.evaluate(() => {
		const block = document.querySelector('.cave_embed');
		return { inPlace: block.parentElement !== document.body, h: document.getElementById('cave_model').getBoundingClientRect().height };
	});
	check('LochViewer fullscreen refused: given back, the block is in its place at its height', lochBack.inPlace && Math.abs(lochBack.h - lochBefore) < 2, JSON.stringify({ ...lochBack, before: lochBefore }));

	// ---- taken down, and made again on the same element -------------------------------------
	const down = await page.evaluate(() => {
		const api = window.SilexCaveEmbed.get('cave_model');
		const config = JSON.parse(JSON.stringify(api.config));
		api.destroy();
		const host = document.getElementById('cave_model');
		window.__again = config;
		return { boxes: host.querySelectorAll('.cave_embed_lochviewer').length, canvases: host.querySelectorAll('canvas').length, registered: Boolean(window.SilexCaveEmbed.get('cave_model')) };
	});
	check('LochViewer page: taken down, nothing of the viewer is left in the model\'s element', down.boxes === 0 && down.canvases === 0 && !down.registered, JSON.stringify(down));
	await page.evaluate(() => { document.getElementById('cave_places').innerHTML = ''; window.SilexCaveEmbed.create(window.__again); });
	check('LochViewer page: and made again on the same element, the model is drawn', await lochDrawn());
	check('LochViewer page: no uncaught error through all of it', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

	// ---- a survey that is not there ------------------------------------------------------------
	r = await visit(setup.lochMissing);
	let said = '';
	try {
		said = await page.waitForFunction(() => {
			const n = document.querySelector('#cave_model .cave_embed_note.is_shown');
			return n && /could not be read/.test(n.textContent) && n.textContent;
		}, null, { timeout: 60_000 }).then((h) => h.jsonValue());
	} catch { /* not said */ }
	check('missing survey: the page says so in its own words, over the model', /^The survey file could not be read\.$/.test(said), JSON.stringify(said));

	// ---- asked for, and drawn with CaveView ----------------------------------------------------
	r = await visit(setup.lochTrips);
	check('LochViewer page with trips: drawn with CaveView', (await viewerKind()) === 'caveview' && await modelDrawn());
	check('LochViewer page with trips: the library is not loaded', (await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('/dankez-caveview/')).length)) === 0);
	check('LochViewer page with trips: the console says why', consoleLines.some((l) => /drawn with CaveView, not LochViewer: trips/.test(l)), consoleLines.filter((l) => /LochViewer/.test(l)).join(' | '));
	check('LochViewer page with trips: a reader who may not edit it is not told', (await page.$$('.cave_embed_editor_note')).length === 0);

	r = await visit(setup.lochRuled);
	check('shortcode over configuration: viewer="caveview" wins over the configuration\'s "lochviewer"', (await viewerKind()) === 'caveview' && await modelDrawn());

	r = await visit(setup.lochSite);
	check('site default: a page that names no viewer is drawn with CaveView by default', (await viewerKind()) === 'caveview');
	wpPhp('site-viewer.php', 'lochviewer');
	r = await visit(setup.lochSite);
	check('site default: switched to LochViewer, the same page is drawn with it', (await viewerKind()) === 'lochviewer' && await lochDrawn());
	wpPhp('site-viewer.php', 'caveview');

	// ---- the CaveView pages do not load LochViewer ----------------------------------------------
	r = await visit(setup.box);
	await modelDrawn();
	const boxKind = await viewerKind();
	// The document's own record: a request the page before it was still making as this one
	// opened is not this page's.
	const fromLoch = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes('/dankez-caveview/')));
	check('CaveView page: nothing of the LochViewer library is loaded', fromLoch.length === 0 && boxKind === 'caveview', JSON.stringify({ kind: boxKind, fromLoch: fromLoch.slice(0, 3) }));

	// ---- the page with the shortcode and nothing to configure it ---------------------------
	r = await visit(setup.none);
	await sleep(500);
	check('unconfigured page: the console says where a configuration could go',
		consoleLines.some((l) => l.includes('no per-page configuration found at /wp-content/uploads/silexgis-caveview-3d/pages/model-unconfigured.js')), consoleLines.length + ' warning(s)');

	// ---- a page with no model -----------------------------------------------------------------
	r = await visit(setup.plain);
	check('plain page: nothing of the plugin is loaded', !/silexgis-caveview-3d/.test(r.html));
	check('plain page: the body class is left alone', await page.evaluate(() => document.body.classList.contains('page')));

	// ---- a page that loads its own viewer ---------------------------------------------------
	r = await visit(setup.own);
	check('own-viewer page: its own viewer script survived the save', r.html.includes('/somewhere/CaveView/js/CaveView2.js'));
	check('own-viewer page: nothing of the plugin is loaded beside it', !/silexgis-caveview-3d|SilexCaveEmbedSite/.test(r.html));

	// ---- the trips route -------------------------------------------------------------------------
	const live = await page.request.get(BASE + '/wp-json/silexgis-caveview/v1/trips/example-1/live');
	check('the trips route exists, and an installation that does not answer is not an empty list', live.status() !== 404 && live.status() >= 500, 'status ' + live.status());
	const nope = await page.request.get(BASE + '/wp-json/silexgis-caveview/v1/trips/nobody-1/live');
	check('a slot the site has no link for is no route', nope.status() === 404, 'status ' + nope.status());

	// ---- the admin --------------------------------------------------------------------------------
	await page.goto(BASE + '/wp-login.php');
	await page.fill('#user_login', USER);
	await page.fill('#user_pass', PASSWORD);
	await Promise.all([page.waitForNavigation(), page.click('#wp-submit')]);
	r = await visit(BASE + '/wp-admin/options-general.php?page=silexgis-caveview-3d');
	check('settings screen: renders with no PHP notice', r.status === 200 && phpComplaints(r.html) === 0 && /Where the code is/.test(r.html), `status ${r.status}, ${phpComplaints(r.html)} notice(s)`);
	check('settings screen: both fields show the plugin\'s own copy', (r.html.match(/The plugin(?:&#8217;|’|')s own copy/g) || []).length === 2);
	check('settings screen: the viewer field offers both viewers, CaveView chosen', (await page.$$eval('#silex_ce_viewer option', (os) => os.map((o) => o.value + (o.selected ? '*' : '')))).join(',') === 'caveview*,lochviewer');
	check('settings screen: the imported data set is listed', (await page.$$('#silex-ce-datasets-table tr[data-dataset="example"]')).length === 1);
	r = await visit(BASE + '/wp-admin/plugins.php');
	check('plugins screen: Deactivate asks first while pages carry a model', /return window\.confirm\(&quot;Deactivating SilexGIS CaveView 3D stops the 3D models on 9 published pages/.test(r.html));
	// Logged in, as somebody who may edit the page: told why it is drawn with CaveView.
	r = await visit(setup.lochTrips);
	await viewerKind();
	const note = await page.$eval('.cave_embed_editor_note', (n) => n.textContent).catch(() => '');
	check('LochViewer page with trips: its editor is told on the page why, naming the setting', /drawn with CaveView, not LochViewer/.test(note) && /"trips"/.test(note), JSON.stringify(note));
	await shot('loch-trips-editor-note');
	for (const screen of ['silex-cave-autolink', 'silex-cave-trips']) {
		r = await visit(BASE + '/wp-admin/options-general.php?page=' + screen);
		check(`${screen} screen: renders with no PHP notice`, r.status === 200 && phpComplaints(r.html) === 0, `status ${r.status}, ${phpComplaints(r.html)} notice(s)`);
	}
	wpPhp('site-language.php', 'ro_RO');
	r = await visit(BASE + '/wp-admin/options-general.php?page=silexgis-caveview-3d');
	check('settings screen, site in Romanian: the plugin\'s own translation speaks', /Unde este codul/.test(r.html) && /Copia pluginului/.test(r.html));
	wpPhp('site-language.php', '');

	verdict = failed ? 1 : 0;
} catch (e) {
	check('the run completes', false, e.message.split('\n')[0]);
} finally {
	await browser.close();
	if (!keep) {
		try { compose('down', '-v'); } catch (e) { console.log('docker compose down -v failed: ' + e.message.split('\n')[0]); }
	}
}
console.log(`\n${count} checks: ${failed ? failed + ' failed' : 'all good'} (${IMAGE})`);
process.exit(failed ? 1 : verdict);
