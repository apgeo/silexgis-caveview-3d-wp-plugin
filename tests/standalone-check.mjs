#!/usr/bin/env node
/**
 * The standalone kit, as tools/build-zip.mjs writes it to dist/standalone/, served by a plain file
 * server on the loopback address and read by a browser: index.html (CaveView, the cave from the
 * example data set, its trips) and lochviewer.html (the same survey drawn with LochViewer). Each is
 * drawn, lists its places, raises no uncaught error, and asks nothing of another origin — every
 * such request is stopped and counted, and the browser's own record is swept at the end.
 *
 *   node tools/build-zip.mjs && node tests/standalone-check.mjs
 *
 * Playwright is imported as tests/wp/check.mjs imports it (PLAYWRIGHT_NODE_MODULES).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const kit = join(root, 'dist', 'standalone');
const require = createRequire(process.env.PLAYWRIGHT_NODE_MODULES ? join(process.env.PLAYWRIGHT_NODE_MODULES, 'x.js') : import.meta.url);
const { chromium } = require('playwright');
if (!existsSync(join(kit, 'lochviewer.html'))) {
	console.log('FAIL  dist/standalone/ is not there: run node tools/build-zip.mjs first');
	process.exit(1);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
	const path = normalize(join(kit, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
	if (!path.startsWith(kit + sep) || !existsSync(path) || !statSync(path).isFile()) {
		res.writeHead(404);
		res.end();
		return;
	}
	res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
	createReadStream(path).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}`;

let failed = 0;
let count = 0;
function check(name, ok, detail = '') {
	count++;
	console.log((ok ? 'ok    ' : 'FAIL  ') + name + (ok || !detail ? '' : ' — ' + detail));
	if (!ok) failed++;
}

const browser = await chromium.launch();
try {
	for (const [file, kind] of [['index.html', 'caveview'], ['lochviewer.html', 'lochviewer']]) {
		const context = await browser.newContext({ locale: 'en-US' });
		const away = [];
		await context.route('**/*', (route) => {
			const u = new URL(route.request().url());
			if (/^https?:$/.test(u.protocol) && u.origin !== BASE) { away.push(u.origin); return route.abort(); }
			return route.continue();
		});
		await context.routeWebSocket(/.*/, (ws) => { away.push('websocket'); ws.close(); });
		const page = await context.newPage();
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto(`${BASE}/${file}`, { waitUntil: 'load' });
		let drawn = false;
		try {
			await page.waitForFunction((k) => {
				const api = window.SilexCaveEmbed && window.SilexCaveEmbed.get('example_model');
				if (!api || api.viewerKind !== k || !api.loaded) return false;
				const box = document.querySelector('#example_model > .cave_embed_lochviewer');
				const canvas = k === 'lochviewer' ? box && box.shadowRoot && box.shadowRoot.querySelector('canvas') : document.querySelector('#example_model canvas');
				return Boolean(canvas) && document.querySelectorAll('#example_places li').length >= 5;
			}, kind, { timeout: 120_000 });
			drawn = true;
		} catch { /* not drawn */ }
		check(`${file}: drawn with ${kind === 'lochviewer' ? 'LochViewer' : 'CaveView'}, its places listed`, drawn);
		// Pressed by the page's own hand: on the CaveView page the trips list stands in the place
		// list's column, and the list is a switch away.
		await page.evaluate(() => document.querySelector('#example_places a.cave_place_link').click());
		await page.waitForTimeout(3000);
		const swept = await page.evaluate((b) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /^https?:/.test(n) && !n.startsWith(b)), BASE);
		check(`${file}: nothing asked of another origin, a place flown to`, away.length === 0 && swept.length === 0, `${away.length} stopped, ${swept.length} in the browser's record`);
		check(`${file}: no uncaught error`, errors.length === 0, errors.slice(0, 3).join(' | '));
		await context.close();
	}
} finally {
	await browser.close();
	server.close();
}
console.log(`\n${count} checks: ${failed ? failed + ' failed' : 'all good'}`);
process.exit(failed ? 1 : 0);
