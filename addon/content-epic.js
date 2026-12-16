// Content script en la página de Epic /id/api/redirect: lee el authorizationCode y lo manda al background.

(function () {
	function extractAuthCode() {
		try {
			const text = document.body ? document.body.innerText.trim() : '';
			if (!text) return null;
			const data = JSON.parse(text);
			return data && data.authorizationCode ? data.authorizationCode : null;
		} catch {
			// La página no es el JSON esperado (login, etc.). No hacemos nada.
			return null;
		}
	}

	const code = extractAuthCode();
	if (code) {
		chrome.runtime.sendMessage({ type: 'epic-auth-code', code });
		console.log('[QuickCoop ext] authorizationCode capturado y enviado.');
	}
})();
