// Content script en el origen de QuickCoop: conecta la página con el background.

(function () {
	const FEATURES = ['epic', 'steam-family', 'steam-access'];
	const origin = window.location.origin;

	function announceReady() {
		window.postMessage(
			{ type: 'epic-ext-ready', version: chrome.runtime.getManifest().version, features: FEATURES },
			origin
		);
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', announceReady);
	} else {
		announceReady();
	}

	window.addEventListener('message', (event) => {
		if (event.source !== window || event.origin !== origin) return;
		const data = event.data;

		// Responder a pings de componentes hidratados tarde en la página.
		if (data?.type === 'epic-ext-ping') {
			announceReady();
			return;
		}

		if (data?.type === 'qcoop-steam-session-read' && typeof data.requestId === 'string') {
			chrome.runtime.sendMessage(
				{ type: 'steam-session-read', steamId: data.steamId ?? null },
				(result) => {
					window.postMessage(
						{
							type: 'qcoop-steam-session-result',
							requestId: data.requestId,
							result: chrome.runtime.lastError ? { ok: false, reason: 'failed' } : result
						},
						origin
					);
				}
			);
			return;
		}

		if (data?.type === 'qcoop-steam-family-read' && typeof data.requestId === 'string') {
			chrome.runtime.sendMessage({ type: 'steam-family-read', steamId: data.steamId }, (result) => {
				window.postMessage(
					{
						type: 'qcoop-steam-family-result',
						requestId: data.requestId,
						result: chrome.runtime.lastError ? { ok: false, reason: 'failed' } : result
					},
					origin
				);
			});
		}
	});

	chrome.runtime.onMessage.addListener((message) => {
		if (message?.type === 'epic-auth-code' && message.code) {
			window.postMessage({ type: 'epic-auth-code', code: message.code }, origin);
		}
	});
})();
