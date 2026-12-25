// Service worker de QCoop Connector.

// Del manifest, para que cada build (publicada o de desarrollo) use su propio origen de la app.
const APP_ORIGIN_PATTERNS = chrome.runtime
	.getManifest()
	.content_scripts.find((script) => script.js.includes('content-app.js')).matches;
const FAMILY_PAGE = 'https://store.steampowered.com/account/familymanagement';
const STEAM_STORE = 'https://store.steampowered.com';
const PAGE_LOAD_TIMEOUT_MS = 30000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	if (message?.type === 'epic-auth-code' && message.code) {
		relayEpicCode(message.code);
		return false;
	}
	if (message?.type === 'steam-session-read' && sender.tab) {
		readSteamSession(message.steamId).then(sendResponse, () =>
			sendResponse({ ok: false, reason: 'failed' })
		);
		// La respuesta llega más tarde.
		return true;
	}
	if (message?.type === 'steam-family-read' && sender.tab) {
		readSteamFamily(message.steamId).then(sendResponse, () =>
			sendResponse({ ok: false, reason: 'failed' })
		);
		// La respuesta llega más tarde.
		return true;
	}
	return false;
});

function relayEpicCode(code) {
	// En la práctica hay una pestaña de la app; ella cierra el popup de Epic al recibir el code.
	chrome.tabs.query({ url: APP_ORIGIN_PATTERNS }, (tabs) => {
		for (const tab of tabs) {
			if (tab.id != null) chrome.tabs.sendMessage(tab.id, { type: 'epic-auth-code', code });
		}
	});
}

/**
 * La cookie steamLoginSecure de la tienda de Steam, solo si es de `expectedSteamId`, o de la cuenta
 * que tenga sesión cuando es `null`.
 */
async function readSteamSession(expectedSteamId) {
	if (
		expectedSteamId !== null &&
		(typeof expectedSteamId !== 'string' || !/^\d{17}$/.test(expectedSteamId))
	) {
		return { ok: false, reason: 'failed' };
	}
	const cookie = await chrome.cookies.get({ url: STEAM_STORE, name: 'steamLoginSecure' });
	if (!cookie?.value) return { ok: false, reason: 'signed-out' };
	// El valor es `<steamid>||<token>`, codificado para URL.
	const steamId = decodeURIComponent(cookie.value).split('||')[0];
	if (expectedSteamId !== null && steamId !== expectedSteamId) {
		return { ok: false, reason: 'other-account' };
	}
	return { ok: true, sessionKey: cookie.value };
}

/** Abre la página de familia, espera a que cargue y corre el lector dentro de ella. */
async function readSteamFamily(expectedSteamId) {
	if (typeof expectedSteamId !== 'string' || !/^\d{17}$/.test(expectedSteamId)) {
		return { ok: false, reason: 'failed' };
	}
	const tab = await chrome.tabs.create({ url: FAMILY_PAGE, active: false });
	try {
		const loaded = await waitForLoad(tab.id);
		// Sin sesión, Steam redirige al login.
		if (!loaded.url?.startsWith(FAMILY_PAGE)) return { ok: false, reason: 'signed-out' };
		const [injection] = await chrome.scripting.executeScript({
			target: { tabId: tab.id },
			func: readFamilyInPage,
			args: [expectedSteamId]
		});
		return injection?.result ?? { ok: false, reason: 'failed' };
	} finally {
		chrome.tabs.remove(tab.id).catch(() => {});
	}
}

function waitForLoad(tabId) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			chrome.tabs.onUpdated.removeListener(listener);
			reject(new Error('timeout'));
		}, PAGE_LOAD_TIMEOUT_MS);
		function listener(id, info, tab) {
			if (id !== tabId || info.status !== 'complete') return;
			clearTimeout(timer);
			chrome.tabs.onUpdated.removeListener(listener);
			resolve(tab);
		}
		chrome.tabs.onUpdated.addListener(listener);
	});
}

/**
 * Corre dentro de store.steampowered.com (por eso es autocontenida). Llama a los mismos
 * endpoints que usa la página de familia de Steam, que responden en protobuf.
 */
// chrome.scripting serializa esta función sola: sus helpers tienen que vivir dentro.
/* oxlint-disable unicorn/consistent-function-scoping */
async function readFamilyInPage(expectedSteamId) {
	const varint = (value) => {
		let n = BigInt(value);
		const out = [];
		while (n > 127n) {
			out.push(Number(n & 127n) | 128);
			n >>= 7n;
		}
		out.push(Number(n));
		return out;
	};
	const fixed64 = (value) => {
		let n = BigInt(value);
		const out = [];
		for (let i = 0; i < 8; i++) {
			out.push(Number(n & 255n));
			n >>= 8n;
		}
		return out;
	};
	const readVarint = (bytes, start) => {
		let result = 0n;
		let shift = 0n;
		let i = start;
		for (;;) {
			const byte = bytes[i++];
			if (byte === undefined) throw new Error('truncated');
			result |= BigInt(byte & 127) << shift;
			shift += 7n;
			if (!(byte & 128)) return [result, i];
		}
	};
	// Campos de un mensaje protobuf: número de campo -> valores (varint/fixed64 como BigInt, bytes).
	const decode = (bytes) => {
		const fields = new Map();
		let i = 0;
		while (i < bytes.length) {
			let key;
			[key, i] = readVarint(bytes, i);
			const field = Number(key >> 3n);
			const wire = Number(key & 7n);
			let value;
			if (wire === 0) {
				[value, i] = readVarint(bytes, i);
			} else if (wire === 1) {
				value = 0n;
				for (let k = 7; k >= 0; k--) value = (value << 8n) | BigInt(bytes[i + k]);
				i += 8;
			} else if (wire === 2) {
				let length;
				[length, i] = readVarint(bytes, i);
				value = bytes.slice(i, i + Number(length));
				i += Number(length);
			} else if (wire === 5) {
				i += 4;
				continue;
			} else {
				throw new Error('wire type');
			}
			if (!fields.has(field)) fields.set(field, []);
			fields.get(field).push(value);
		}
		return fields;
	};
	const text = (bytes) => (bytes ? new TextDecoder().decode(bytes).trim() : '');
	const call = async (method, bytes) => {
		const encoded = encodeURIComponent(btoa(String.fromCharCode(...bytes)));
		const res = await fetch(`/um/FamilyGroups/${method}/?input_protobuf_encoded=${encoded}`, {
			credentials: 'include'
		});
		if (res.status === 401 || res.status === 403)
			throw Object.assign(new Error(), { reason: 'signed-out' });
		if (!res.ok || res.headers.get('x-eresult') !== '1') throw new Error(method);
		return decode(new Uint8Array(await res.arrayBuffer()));
	};

	try {
		let user = null;
		try {
			user = JSON.parse(document.getElementById('application_config')?.dataset.userinfo ?? 'null');
		} catch {
			user = null;
		}
		const steamId = typeof user?.steamid === 'string' ? user.steamid : '';
		if (!user?.logged_in || !/^\d{17}$/.test(steamId)) return { ok: false, reason: 'signed-out' };
		if (steamId !== expectedSteamId) return { ok: false, reason: 'other-account' };

		// GetFamilyGroupForUser: steamid (1), include_family_group_response (2).
		const forUser = await call('GetFamilyGroupForUser', [8, ...varint(steamId), 16, 1]);
		const groupId = forUser.get(1)?.[0] ?? 0n;
		const group = forUser.get(8)?.[0];
		if (!groupId || !group) return { ok: false, reason: 'no-family' };
		const groupFields = decode(group);
		const memberSteamIds = (groupFields.get(2) ?? [])
			.map((member) => decode(member).get(1)?.[0])
			.filter((id) => id !== undefined)
			.map(String);

		// GetSharedLibraryApps: family_groupid (1, fixed64), include_own (2), include_excluded (3),
		// include_free (5).
		const library = await call('GetSharedLibraryApps', [
			9,
			...fixed64(groupId),
			16,
			1,
			24,
			1,
			40,
			1
		]);
		const apps = (library.get(1) ?? []).map((app) => {
			const fields = decode(app);
			return {
				appId: Number(fields.get(1)?.[0] ?? 0n),
				name: text(fields.get(6)?.[0]) || null,
				ownerSteamIds: (fields.get(2) ?? []).map(String),
				excludeReason: Number(fields.get(10)?.[0] ?? 0n)
			};
		});

		return {
			ok: true,
			family: {
				familyGroupId: String(groupId),
				name: text(groupFields.get(1)?.[0]) || null,
				memberSteamIds,
				apps: apps.filter((app) => app.appId > 0)
			}
		};
	} catch (err) {
		return { ok: false, reason: err?.reason ?? 'failed' };
	}
}
/* oxlint-enable unicorn/consistent-function-scoping */
