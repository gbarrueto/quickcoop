import type {
	CategoryFilterMode,
	ConnectedAccounts,
	FriendLibrarySnapshot,
	FriendProfile,
	GameCard,
	GamePrice,
	IdentityRef,
	Platform
} from '../types';

const PLATFORM_PRIORITY: Record<Platform, number> = {
	steam: 4,
	epic: 3,
	xbox: 2,
	import: 1
};

const COOP_OR_MULTIPLAYER_PATTERN =
	/\b(co-?op|multi-?player|online\s*pvp|lan\s*pvp|pvp|split\s*screen|shared\s*\/\s*split\s*screen|shared\s*screen|cross-?platform\s*multiplayer|massively\s*multiplayer|mmo)\b/i;

export function normalizeGameName(value: string): string {
	return value
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[™®©'"’`]/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();
}

export function gameMatchKey(game: Pick<GameCard, 'name'>): string {
	return normalizeGameName(game.name);
}

export function hashIdFromString(value: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i += 1) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return 1_000_000_000 + ((hash >>> 0) % 1_000_000_000);
}

function mergeUniqueStrings(primary: string[] = [], secondary: string[] = []): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const raw of [...primary, ...secondary]) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(trimmed);
	}
	return result;
}

function mergeGamePair(existing: GameCard, incoming: GameCard): GameCard {
	const preferIncoming =
		PLATFORM_PRIORITY[incoming.platform] > PLATFORM_PRIORITY[existing.platform];
	const primary = preferIncoming ? incoming : existing;
	const secondary = preferIncoming ? existing : incoming;

	const dlcsMap = new Map<string, { storeGameId: string; title: string | null }>();
	for (const dlc of [...(primary.dlcs ?? []), ...(secondary.dlcs ?? [])]) {
		if (!dlcsMap.has(dlc.storeGameId)) {
			dlcsMap.set(dlc.storeGameId, dlc);
		}
	}

	const playtimeMinutes =
		primary.playtimeMinutes !== undefined || secondary.playtimeMinutes !== undefined
			? Math.max(primary.playtimeMinutes ?? 0, secondary.playtimeMinutes ?? 0)
			: undefined;

	return {
		...primary,
		imageUrl: primary.imageUrl || secondary.imageUrl,
		tags: mergeUniqueStrings(primary.tags, secondary.tags),
		coopModes: mergeUniqueStrings(primary.coopModes, secondary.coopModes),
		rating: primary.rating ?? secondary.rating,
		players: primary.players ?? secondary.players,
		description: primary.description || secondary.description || null,
		price: primary.price ?? secondary.price ?? null,
		requirements: primary.requirements ?? secondary.requirements ?? null,
		playtimeMinutes,
		dlcs: dlcsMap.size > 0 ? Array.from(dlcsMap.values()) : (primary.dlcs ?? secondary.dlcs)
	};
}

export function dedupeGameCards(games: GameCard[]): GameCard[] {
	const result: GameCard[] = [];
	const indexByNameKey = new Map<string, number>();
	const indexByAppId = new Map<number, number>();

	for (const game of games) {
		const nameKey = gameMatchKey(game);
		const existingIndex =
			(game.appId > 0 ? indexByAppId.get(game.appId) : undefined) ??
			(nameKey ? indexByNameKey.get(nameKey) : undefined);

		if (existingIndex === undefined) {
			const idx = result.length;
			result.push(game);
			if (nameKey) indexByNameKey.set(nameKey, idx);
			if (game.appId > 0) indexByAppId.set(game.appId, idx);
			continue;
		}

		const merged = mergeGamePair(result[existingIndex], game);
		result[existingIndex] = merged;
		const mergedNameKey = gameMatchKey(merged);
		if (mergedNameKey) indexByNameKey.set(mergedNameKey, existingIndex);
		if (merged.appId > 0) indexByAppId.set(merged.appId, existingIndex);
	}

	return result;
}

export function formatGamePrice(price: GamePrice | null | undefined): string | null {
	if (!price) return null;
	if (price.formatted && price.formatted.trim().length > 0) {
		return price.formatted.trim();
	}
	if (price.final <= 0) {
		return 'Free';
	}

	const amount = price.final / 100;
	const currency = price.currency?.trim().toUpperCase();
	if (currency) {
		try {
			return new Intl.NumberFormat('en-US', {
				style: 'currency',
				currency
			}).format(amount);
		} catch {
			return `${amount.toFixed(2)} ${currency}`;
		}
	}
	return amount.toFixed(2);
}

export function identityKey(identity: Pick<IdentityRef, 'platform' | 'accountId'>): string {
	return `${identity.platform}:${identity.accountId.trim().toLowerCase()}`;
}

function deriveConnections(
	identities: IdentityRef[],
	...fallbacks: Array<Partial<ConnectedAccounts> | undefined>
): ConnectedAccounts {
	const steamIdentity = identities.find((id) => id.platform === 'steam');
	const epicIdentity = identities.find((id) => id.platform === 'epic');

	let steamId: string | null = steamIdentity?.accountId ?? null;
	let epicAccountId: string | null = epicIdentity?.accountId ?? null;
	let hasGamePass = false;

	for (const fb of fallbacks) {
		if (!fb) continue;
		if (!steamId && fb.steamId) steamId = fb.steamId;
		if (!epicAccountId && fb.epicAccountId) epicAccountId = fb.epicAccountId;
		if (fb.hasGamePass) hasGamePass = true;
	}

	return { steamId, epicAccountId, hasGamePass };
}

function mergeIdentityEntry(base: IdentityRef, incoming: IdentityRef): IdentityRef {
	return {
		...base,
		displayName: incoming.displayName || base.displayName,
		avatar: incoming.avatar ?? base.avatar ?? null,
		qcoopUserId: incoming.qcoopUserId ?? base.qcoopUserId ?? null,
		qcoopUsername: incoming.qcoopUsername ?? base.qcoopUsername ?? null,
		isPrivate: incoming.isPrivate ?? base.isPrivate
	};
}

export function mergeFriendProfiles(
	existing: FriendProfile[],
	incoming: FriendProfile[]
): FriendProfile[] {
	const merged: FriendProfile[] = existing.map((profile) => ({
		...profile,
		identities: profile.identities.map((id) => ({ ...id })),
		connections: deriveConnections(profile.identities, profile.connections)
	}));

	const indexByIdentity = new Map<string, number>();
	const indexByProfileId = new Map<string, number>();

	const registerProfile = (profile: FriendProfile, idx: number) => {
		indexByProfileId.set(profile.profileId, idx);
		for (const id of profile.identities) {
			indexByIdentity.set(identityKey(id), idx);
		}
	};

	merged.forEach(registerProfile);

	for (const inc of incoming) {
		let targetIndex = indexByProfileId.get(inc.profileId);
		if (targetIndex === undefined) {
			for (const id of inc.identities) {
				const found = indexByIdentity.get(identityKey(id));
				if (found !== undefined) {
					targetIndex = found;
					break;
				}
			}
		}

		if (targetIndex === undefined) {
			const clone: FriendProfile = {
				...inc,
				identities: inc.identities.map((id) => ({ ...id })),
				connections: deriveConnections(inc.identities, inc.connections)
			};
			const idx = merged.length;
			merged.push(clone);
			registerProfile(clone, idx);
			continue;
		}

		const current = merged[targetIndex];
		const identityMap = new Map<string, IdentityRef>(
			current.identities.map((id) => [identityKey(id), id])
		);
		for (const id of inc.identities) {
			const key = identityKey(id);
			const prev = identityMap.get(key);
			identityMap.set(key, prev ? mergeIdentityEntry(prev, id) : { ...id });
		}

		const nextIdentities = Array.from(identityMap.values());
		merged[targetIndex] = {
			...current,
			identities: nextIdentities,
			connections: deriveConnections(nextIdentities, current.connections, inc.connections)
		};
		registerProfile(merged[targetIndex], targetIndex);
	}

	return merged;
}

/**
 * True when the profile's store accounts are known to belong to one QuickCoop user. Such a link
 * comes from the accounts that user connected, so it is never split by hand.
 */
export function isAccountLinked(profile: Pick<FriendProfile, 'identities'>): boolean {
	const owners = new Set(profile.identities.map((id) => id.qcoopUserId ?? null));
	return profile.identities.length > 1 && owners.size === 1 && !owners.has(null);
}

/**
 * Builds the friend list from freshly loaded friends and the links the player made by hand.
 * Accounts that belong to the same QuickCoop user are always combined into one friend; a manual
 * link that touches one of those accounts is dropped, since the QuickCoop account is the truth.
 */
export function combineFriendProfiles(
	manualGroups: FriendProfile[],
	incoming: FriendProfile[]
): FriendProfile[] {
	const ownerOf = (profile: FriendProfile) =>
		profile.identities.find((id) => id.qcoopUserId)?.qcoopUserId ?? null;
	const byOwner = new Map<string, FriendProfile[]>();
	for (const profile of incoming) {
		const owner = ownerOf(profile);
		if (owner) byOwner.set(owner, [...(byOwner.get(owner) ?? []), profile]);
	}

	const combinedByOwner = new Map<string, FriendProfile>();
	const linkedKeys = new Set<string>();
	for (const [owner, group] of byOwner) {
		const combined =
			group.length === 1
				? group[0]
				: group.slice(1).reduce<FriendProfile>(
						(acc, profile) => {
							const identities = mergeProfileIdentities(profile, acc);
							return {
								...acc,
								identities,
								connections: deriveConnections(identities, acc.connections, profile.connections)
							};
						},
						{ ...group[0], profileId: `qcoop:${owner}` }
					);
		combinedByOwner.set(owner, combined);
		if (isAccountLinked(combined)) {
			for (const id of combined.identities) linkedKeys.add(identityKey(id));
		}
	}

	// Keep the incoming order; a linked friend takes the place of its first account.
	const ordered: FriendProfile[] = [];
	for (const profile of incoming) {
		const owner = ownerOf(profile);
		if (!owner) {
			ordered.push(profile);
		} else if (combinedByOwner.has(owner)) {
			ordered.push(combinedByOwner.get(owner)!);
			combinedByOwner.delete(owner);
		}
	}

	const manual = manualGroups
		.map((group) => ({
			...group,
			identities: group.identities.filter((id) => !linkedKeys.has(identityKey(id)))
		}))
		.filter((group) => group.identities.length > 1);

	return mergeFriendProfiles(manual, ordered);
}

function editDistance(a: string, b: string): number {
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			current[j] = Math.min(
				previous[j] + 1,
				current[j - 1] + 1,
				previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
			);
		}
		previous = current;
	}
	return previous[b.length];
}

/**
 * Whether two store names probably belong to the same person: equal once case, spacing and
 * punctuation are ignored, one contains the other, or they differ by a couple of characters
 * (`MysTeRiousKoi` / `MysTeRious_Koi`, `Tallar1n` / `TaIIar1n`).
 */
export function isSimilarName(a: string, b: string): boolean {
	const compact = (value: string) => normalizeGameName(value).replace(/ /g, '');
	const x = compact(a);
	const y = compact(b);
	if (x.length < 3 || y.length < 3) return false;
	if (x.includes(y) || y.includes(x)) return true;
	return Math.min(x.length, y.length) >= 5 && editDistance(x, y) <= 2;
}

export function canMergeProfiles(
	source: FriendProfile,
	target: FriendProfile,
	connectedPlatformCount: number
): { ok: true } | { ok: false; reason: string } {
	if (connectedPlatformCount < 2) {
		return {
			ok: false,
			reason: 'Connect at least two platforms to link friend accounts.'
		};
	}

	if (source.profileId === target.profileId) {
		return { ok: false, reason: 'Cannot link a friend with themselves.' };
	}

	const targetPlatforms = new Map<Platform, string>();
	const targetKeys = new Set<string>();
	for (const id of target.identities) {
		targetPlatforms.set(id.platform, id.accountId.trim().toLowerCase());
		targetKeys.add(identityKey(id));
	}

	let addsNewIdentity = false;
	for (const id of source.identities) {
		const existingAccount = targetPlatforms.get(id.platform);
		const normalizedAccount = id.accountId.trim().toLowerCase();
		if (existingAccount && existingAccount !== normalizedAccount) {
			return {
				ok: false,
				reason: `Both profiles already have different ${id.platform} accounts.`
			};
		}
		if (!targetKeys.has(identityKey(id))) {
			addsNewIdentity = true;
		}
	}

	if (!addsNewIdentity) {
		return { ok: false, reason: 'These accounts are already linked.' };
	}

	return { ok: true };
}

export function mergeProfileIdentities(
	source: FriendProfile,
	target: FriendProfile
): IdentityRef[] {
	const map = new Map<string, IdentityRef>();
	for (const id of target.identities) {
		map.set(identityKey(id), { ...id });
	}
	for (const id of source.identities) {
		const key = identityKey(id);
		const existing = map.get(key);
		map.set(key, existing ? mergeIdentityEntry(existing, id) : { ...id });
	}
	return Array.from(map.values());
}

export function toLibrarySnapshot(
	games: Array<{ appId: number; name: string }>
): FriendLibrarySnapshot {
	const appIds = new Set<number>();
	const nameKeys = new Set<string>();

	for (const game of games) {
		if (Number.isFinite(game.appId) && game.appId > 0) {
			appIds.add(game.appId);
		}
		const key = normalizeGameName(game.name);
		if (key) {
			nameKeys.add(key);
		}
	}

	return { appIds, nameKeys };
}

export function buildSelectedLibrarySets(
	selectedProfiles: FriendProfile[],
	identityLibraries: Record<string, FriendLibrarySnapshot>,
	gamePassGames: GameCard[]
): FriendLibrarySnapshot[] {
	const needsGamePass =
		gamePassGames.length > 0 && selectedProfiles.some((p) => p.connections.hasGamePass);
	const gamePassSnapshot = needsGamePass ? toLibrarySnapshot(gamePassGames) : null;

	return selectedProfiles.map((profile) => {
		const appIds = new Set<number>();
		const nameKeys = new Set<string>();
		let hasPrivateSource = false;

		for (const identity of profile.identities) {
			if (identity.isPrivate) {
				hasPrivateSource = true;
			}
			const snapshot = identityLibraries[identityKey(identity)];
			if (!snapshot) continue;
			if (snapshot.isPrivate) {
				hasPrivateSource = true;
			}
			for (const id of snapshot.appIds) appIds.add(id);
			for (const key of snapshot.nameKeys) nameKeys.add(key);
		}

		if (profile.connections.hasGamePass && gamePassSnapshot) {
			for (const id of gamePassSnapshot.appIds) appIds.add(id);
			for (const key of gamePassSnapshot.nameKeys) nameKeys.add(key);
		}

		const isPrivate = hasPrivateSource && appIds.size === 0 && nameKeys.size === 0;
		return isPrivate ? { appIds, nameKeys, isPrivate: true } : { appIds, nameKeys };
	});
}

function libraryHasGame(
	library: FriendLibrarySnapshot,
	game: GameCard,
	nameKey = gameMatchKey(game)
): boolean {
	return (
		(game.appId > 0 && library.appIds.has(game.appId)) ||
		(nameKey.length > 0 && library.nameKeys.has(nameKey))
	);
}

export function filterSharedGames(
	allUserGames: GameCard[],
	selectedLibrarySets: FriendLibrarySnapshot[]
): GameCard[] {
	const visibleSets = selectedLibrarySets.filter((library) => !library.isPrivate);
	if (visibleSets.length === 0) {
		return allUserGames;
	}

	return allUserGames.filter((game) => {
		const nameKey = gameMatchKey(game);
		return visibleSets.every((library) => libraryHasGame(library, game, nameKey));
	});
}

export type LibrarySource = 'steam' | 'epic' | 'gamepass' | 'import';

export type SourceLibrary = { source: LibrarySource; library: FriendLibrarySnapshot };

/**
 * Counts how a player owns each game: every game is credited to the first source
 * (in the given priority order) whose library contains it.
 */
export function countGamesBySource(
	games: GameCard[],
	sources: SourceLibrary[]
): Partial<Record<LibrarySource, number>> {
	const counts: Partial<Record<LibrarySource, number>> = {};
	for (const game of games) {
		const nameKey = gameMatchKey(game);
		const hit = sources.find((entry) => libraryHasGame(entry.library, game, nameKey));
		if (hit) counts[hit.source] = (counts[hit.source] ?? 0) + 1;
	}
	return counts;
}

export function isCoopOrMultiplayerGame(game: Pick<GameCard, 'tags' | 'coopModes'>): boolean {
	const labels = [...game.tags, ...(game.coopModes ?? [])];
	return labels.some((label) => COOP_OR_MULTIPLAYER_PATTERN.test(label));
}

export function getAvailableCategories(games: GameCard[]): string[] {
	const counts = new Map<string, { label: string; count: number }>();

	for (const game of games) {
		const seenInGame = new Set<string>();
		for (const raw of [...game.tags, ...(game.coopModes ?? [])]) {
			const label = raw.trim();
			if (!label) continue;
			const key = label.toLowerCase();
			if (seenInGame.has(key)) continue;
			seenInGame.add(key);

			const entry = counts.get(key);
			if (entry) {
				entry.count += 1;
			} else {
				counts.set(key, { label, count: 1 });
			}
		}
	}

	return Array.from(counts.values())
		.toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label))
		.map((entry) => entry.label);
}

export function filterGamesByCategories(
	games: GameCard[],
	selectedCategories: string[],
	mode: CategoryFilterMode,
	coopOnly = false
): GameCard[] {
	const normalizedSelected = selectedCategories
		.map((category) => category.trim().toLowerCase())
		.filter((category) => category.length > 0);

	return games.filter((game) => {
		if (coopOnly && !isCoopOrMultiplayerGame(game)) {
			return false;
		}
		if (normalizedSelected.length === 0) {
			return true;
		}

		const gameCategories = new Set(
			[...game.tags, ...(game.coopModes ?? [])]
				.map((label) => label.trim().toLowerCase())
				.filter((label) => label.length > 0)
		);

		return mode === 'and'
			? normalizedSelected.every((cat) => gameCategories.has(cat))
			: normalizedSelected.some((cat) => gameCategories.has(cat));
	});
}
