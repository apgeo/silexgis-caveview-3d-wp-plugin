/*
 * The full viewer's window: LochViewer's complete interface, opened by "Open the full viewer" on
 * a model's compact strip (cave-embed.js). The model's page opened this window inside the
 * reader's press; this page says when it is listening, is sent the survey, the state the press
 * reported, the language and the colours, and continues from where the reader was.
 *
 * It takes one message, only from the window that opened it and only on its own origin, and
 * imports the library only from that origin: the page is public, and the address it is told is
 * checked before any module runs.
 */
(function () {
	'use strict';

	var LISTENING = 'silexgis-lochviewer-full:listening';
	var MODEL = 'silexgis-lochviewer-full:model';
	var box = document.getElementById('viewer');
	var opener = window.opener;
	var started = false;

	function say(ro, en) {
		var ownLanguage = String(document.documentElement.lang || navigator.language || '').slice(0, 2).toLowerCase();
		box.textContent = ownLanguage === 'ro' ? ro : en;
	}

	if (!opener) {
		say('Fereastra aceasta se deschide de pe pagina unui model 3D.', 'This window opens from a 3D model\'s page.');
		return;
	}

	window.addEventListener('message', function (ev) {
		if (started || ev.source !== opener || ev.origin !== window.location.origin) return;
		var data = ev.data;
		if (!data || data.type !== MODEL || typeof data.library !== 'string' || !(data.bytes instanceof ArrayBuffer)) return;
		var library;
		try { library = new window.URL(data.library, window.location.href); } catch (e) { return; }
		if (library.origin !== window.location.origin) return;
		started = true;

		var language = typeof data.language === 'string' ? data.language : 'en';
		document.documentElement.lang = language;
		var name = String(data.name || '');
		document.title = name + (data.title ? ' — ' + data.title : '');
		var state = data.state && typeof data.state === 'object' ? data.state : {};

		import(library.href).then(function (lib) {
			var options = { chrome: 'full', language: language, fullscreen: 'self' };
			if (data.theme && typeof data.theme === 'object') options.theme = data.theme;
			var viewer = lib.mount(box, options);
			// The layers and the mark go on as soon as the model is in; the camera once it is drawn.
			viewer.on('loaded', function () {
				if (state.options && typeof state.options === 'object') viewer.setOptions(state.options);
				if (state.mark && typeof viewer.markStation === 'function') viewer.markStation(state.mark);
			});
			return viewer.open({ name: name, bytes: data.bytes }).then(function () {
				return viewer.whenDrawn();
			}).then(function () {
				if (state.camera) viewer.setCamera(state.camera);
				document.body.setAttribute('data-resumed', 'true');
			});
		}).catch(function (e) {
			console.warn('SilexCaveEmbed: the full viewer could not draw the model:', e);
			document.body.setAttribute('data-resumed', 'failed');
			say('Modelul nu a putut fi desenat aici.', 'The model could not be drawn here.');
		});
	});

	opener.postMessage({ type: LISTENING }, window.location.origin);
}());
