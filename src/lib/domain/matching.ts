import type {
	CategoryFilterMode,
	FriendLibrarySnapshot,
	FriendProfile,
	GameCard,
	GamePrice,
	IdentityRef,
	ImportedGame,
	Platform
} from '../types';
import type { AccountStore } from '../platforms';

const PLATFORM_PRIORITY: Record<Platform, number> = {
	steam: 4,
	epic: 3,
	xbox: 2,
	import: 1
};

const COOP_OR_MULTIPLAYER_PATTERN =
	/\b(co-?op(?:erative)?|multi-?player|pvp|split\s*screen|shared\s*(?:\/\s*split\s*)?screen|cross-?platform\s*multiplayer|mmo|battle\s*royale)\b/i;

/** Whether a store tag or game mode means the game can be played with other people. */
export function isCoopOrMultiplayerLabel(label: string): boolean {
	return COOP_OR_MULTIPLAYER_PATTERN.test(label);
}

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

export function mergeUniqueStrings(primary: string[] = [], secondary: string[] = []): string[] {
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
		description: primary.description || secondary.description || null,
		price: primary.price ?? secondary.price ?? null,
		requirements: primary.requirements ?? secondary.requirements ?? null,
		playtimeMinutes,
		storeSlug: primary.storeSlug ?? secondary.storeSlug,
		dlcs: dlcsMap.size > 0 ? Array.from(dlcsMap.values()) : (primary.dlcs ?? secondary.dlcs)
	};
}

/** A game the player added by hand, as a card; titles without a Steam app id get a stable id from the title. */
export function toImportedGameCard(item: ImportedGame): GameCard {
	const appId =
		item.appId && item.appId > 0 ? item.appId : hashIdFromString(`import:${item.title}`);
	return {
		appId,
		storeGameId: item.appId ? String(item.appId) : `import:${appId}`,
		name: item.title,
		imageUrl: item.imageUrl ?? '',
		platform: 'import',
		tags: item.tags ?? [],
		rating: null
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

export function isFreePrice(price: GamePrice | null | undefined): boolean {
	return price != null && price.initial === 0 && price.final === 0;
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

function mergeIdentityEntry(base: IdentityRef, incoming: IdentityRef): IdentityRef {
	return {
		...base,
		displayName: incoming.displayName || base.displayName,
		avatar: incoming.avatar ?? base.avatar ?? null,
		qcoopUserId: incoming.qcoopUserId ?? base.qcoopUserId ?? null,
		qcoopUsername: incoming.qcoopUsername ?? base.qcoopUsername ?? null,
		// Null means the friend has no image now, so an older one must not come back.
		qcoopProfileImage:
			incoming.qcoopProfileImage === undefined
				? (base.qcoopProfileImage ?? null)
				: incoming.qcoopProfileImage,
		isPrivate: incoming.isPrivate ?? base.isPrivate
	};
}

/** The QuickCoop user whose connected store accounts form this friend, if any. */
export function profileOwner(profile: Pick<FriendProfile, 'identities'>): string | null {
	return profile.identities.find((id) => id.qcoopUserId)?.qcoopUserId ?? null;
}

/**
 * Whether the player linked this account to the friend by hand. Accounts the friend connected to
 * QuickCoop come from their own account and are fixed; every other account is local and can be
 * unlinked.
 */
export function isLocalIdentity(
	profile: Pick<FriendProfile, 'identities'>,
	identity: Pick<IdentityRef, 'qcoopUserId'>
): boolean {
	const owner = profileOwner(profile);
	return !owner || identity.qcoopUserId !== owner;
}

/** True when the friend has accounts linked by hand. */
export function hasLocalLinks(profile: Pick<FriendProfile, 'identities'>): boolean {
	return (
		profile.identities.length > 1 && profile.identities.some((id) => isLocalIdentity(profile, id))
	);
}

/**
 * Builds the friend list from freshly loaded friends and the links the player made by hand.
 * Accounts that belong to the same QuickCoop user are always one friend. A manual link adds its
 * other accounts to that friend, or joins accounts outside QuickCoop into one friend; it never
 * joins two QuickCoop users. The incoming order is kept: a combined friend takes the place of its
 * first account.
 */
export function combineFriendProfiles(
	manualGroups: Array<Pick<FriendProfile, 'identities'>>,
	incoming: FriendProfile[]
): FriendProfile[] {
	const fresh = new Map<string, IdentityRef>();
	for (const profile of incoming) {
		for (const id of profile.identities) fresh.set(identityKey(id), id);
	}

	// One friend per QuickCoop user, from the accounts they connected.
	const owned = new Map<string, FriendProfile>();
	const ownerByKey = new Map<string, string>();
	for (const profile of incoming) {
		const owner = profileOwner(profile);
		if (!owner) continue;
		const current = owned.get(owner);
		const identities = current ? mergeProfileIdentities(profile, current) : profile.identities;
		owned.set(owner, {
			...(current ?? profile),
			profileId: current ? `qcoop:${owner}` : profile.profileId,
			identities
		});
		for (const id of profile.identities) ownerByKey.set(identityKey(id), owner);
	}

	// Manual links: extra accounts for a QuickCoop friend, or groups of accounts outside QuickCoop.
	const extraByOwner = new Map<string, IdentityRef[]>();
	const groupByKey = new Map<string, IdentityRef[]>();
	const claimed = new Set<string>();
	for (const group of manualGroups) {
		const ids = group.identities.flatMap((id) => fresh.get(identityKey(id)) ?? []);
		const owner = ids.map((id) => ownerByKey.get(identityKey(id))).find(Boolean) ?? null;
		const local = ids.filter(
			(id) => !ownerByKey.has(identityKey(id)) && !claimed.has(identityKey(id))
		);
		if (owner && local.length > 0) {
			extraByOwner.set(owner, [...(extraByOwner.get(owner) ?? []), ...local]);
		} else if (!owner && local.length > 1) {
			for (const id of local) groupByKey.set(identityKey(id), local);
		} else {
			continue;
		}
		for (const id of local) claimed.add(identityKey(id));
	}

	const result: FriendProfile[] = [];
	const emitted = new Set<string | IdentityRef[]>();
	for (const profile of incoming) {
		const owner = profileOwner(profile);
		if (owner) {
			if (emitted.has(owner)) continue;
			emitted.add(owner);
			const friend = owned.get(owner)!;
			const identities = [...friend.identities, ...(extraByOwner.get(owner) ?? [])];
			result.push({ ...friend, identities });
			continue;
		}
		const key = identityKey(profile.identities[0]);
		if (!claimed.has(key)) {
			result.push(profile);
			continue;
		}
		const group = groupByKey.get(key);
		if (!group || emitted.has(group)) continue;
		emitted.add(group);
		result.push({ ...profile, identities: group });
	}
	return result;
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

function compactName(value: string): string {
	return normalizeGameName(value).replace(/ /g, '');
}

/**
 * Whether two store names probably belong to the same person: equal once case, spacing and
 * punctuation are ignored, one contains the other, or they differ by a couple of characters
 * (`MysTeRiousKoi` / `MysTeRious_Koi`, `Tallar1n` / `TaIIar1n`).
 */
export function isSimilarName(a: string, b: string): boolean {
	const x = compactName(a);
	const y = compactName(b);
	if (x.length < 3 || y.length < 3) return false;
	if (x.includes(y) || y.includes(x)) return true;
	return Math.min(x.length, y.length) >= 5 && editDistance(x, y) <= 2;
}

export function canMergeProfiles(
	source: FriendProfile,
	target: FriendProfile
):
	| { ok: true }
	| { ok: false; code: 'merge_self' | 'merge_different_users' | 'merge_already_linked' } {
	if (source.profileId === target.profileId) {
		return { ok: false, code: 'merge_self' };
	}

	const sourceOwner = profileOwner(source);
	const targetOwner = profileOwner(target);
	if (sourceOwner && targetOwner && sourceOwner !== targetOwner) {
		return { ok: false, code: 'merge_different_users' };
	}

	const targetKeys = new Set(target.identities.map(identityKey));
	if (source.identities.every((id) => targetKeys.has(identityKey(id)))) {
		return { ok: false, code: 'merge_already_linked' };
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

/**
 * Games of a QuickCoop friend's second accounts, by store and keyed by their QuickCoop user id.
 * They add to the friend's library like their main accounts do. `steamFamily` holds the Steam
 * accounts that are in the same Steam family as the friend's main one.
 */
export type SecondLibraries = Record<
	string,
	Partial<Record<AccountStore | 'steamFamily', FriendLibrarySnapshot>>
>;

/** The second-account libraries of a friend, with the store each one comes from. */
export function friendSecondLibraries(
	profile: Pick<FriendProfile, 'identities'>,
	secondLibraries: SecondLibraries
): Array<{ source: AccountStore; library: FriendLibrarySnapshot; inFamily: boolean }> {
	const owner = profileOwner(profile);
	const byStore = owner ? secondLibraries[owner] : undefined;
	if (!byStore) return [];
	return (['steam', 'steamFamily', 'epic'] as const).flatMap((key) => {
		const library = byStore[key];
		const inFamily = key === 'steamFamily';
		return library ? [{ source: inFamily ? 'steam' : key, library, inFamily }] : [];
	});
}

export type FriendStatus = 'loading' | 'private' | 'unlinked' | 'ready';

/** Whether this account's library can be read; a loaded library overrides `identity.isPrivate`. */
export function isIdentityReadable(
	identity: IdentityRef,
	identityLibraries: Record<string, FriendLibrarySnapshot>
): boolean {
	const library = identityLibraries[identityKey(identity)];
	if (library ? library.isPrivate : identity.isPrivate) return false;
	return !(identity.platform === 'epic' && !identity.qcoopUserId);
}

export function isFriendExcluded(
	profile: FriendProfile,
	identityLibraries: Record<string, FriendLibrarySnapshot>,
	secondLibraries: SecondLibraries = {}
): boolean {
	return (
		profile.identities.length > 0 &&
		!profile.identities.some((identity) => isIdentityReadable(identity, identityLibraries)) &&
		// A second account with games is enough for the friend to count.
		!friendSecondLibraries(profile, secondLibraries).some(
			({ library }) => library.appIds.size > 0 || library.nameKeys.size > 0
		)
	);
}

/**
 * A friend is private or not on QuickCoop only when none of their accounts can be read;
 * one readable account is enough for their games to count.
 */
export function getFriendStatus(
	profile: FriendProfile,
	identityLibraries: Record<string, FriendLibrarySnapshot>,
	loadingIdentityKeys: Record<string, boolean> = {},
	secondLibraries: SecondLibraries = {}
): FriendStatus {
	if (profile.identities.some((identity) => loadingIdentityKeys[identityKey(identity)])) {
		return 'loading';
	}
	if (!isFriendExcluded(profile, identityLibraries, secondLibraries)) return 'ready';
	return profile.identities.every(
		(identity) => identity.platform === 'epic' && !identity.qcoopUserId
	)
		? 'unlinked'
		: 'private';
}

export function libraryHasGame(
	library: FriendLibrarySnapshot,
	game: Pick<GameCard, 'appId' | 'name'>,
	nameKey = gameMatchKey(game)
): boolean {
	return (
		(game.appId > 0 && library.appIds.has(game.appId)) ||
		(nameKey.length > 0 && library.nameKeys.has(nameKey))
	);
}

/** The free games among `candidates` that are not already in `shared`, by name. */
export function freeGamesNotShared(candidates: GameCard[], shared: GameCard[]): GameCard[] {
	const known = toLibrarySnapshot(shared);
	return dedupeGameCards(candidates)
		.filter((game) => isFreePrice(game.price) && !libraryHasGame(known, game))
		.toSorted((a, b) => a.name.localeCompare(b.name));
}

export type LibrarySource = 'steam' | 'family' | 'epic' | 'gamepass' | 'import';

/** One library holding every game of the given ones. */
export function mergeLibrarySnapshots(libraries: FriendLibrarySnapshot[]): FriendLibrarySnapshot {
	const appIds = new Set<number>();
	const nameKeys = new Set<string>();
	for (const library of libraries) {
		for (const id of library.appIds) appIds.add(id);
		for (const key of library.nameKeys) nameKeys.add(key);
	}
	return { appIds, nameKeys };
}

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

const PLATFORM_SOURCE: Record<Platform, LibrarySource> = {
	steam: 'steam',
	epic: 'epic',
	xbox: 'gamepass',
	import: 'import'
};

/** Every source that holds the game, or its own platform's when none of `libraries` has it. */
export function gameSources(game: GameCard, libraries: SourceLibrary[]): LibrarySource[] {
	const nameKey = gameMatchKey(game);
	const sources = libraries
		.filter((entry) => libraryHasGame(entry.library, game, nameKey))
		.map((entry) => entry.source);
	return sources.length > 0 ? sources : [PLATFORM_SOURCE[game.platform]];
}

/** The games that any of the selected sources holds; all of them when none is selected. */
export function filterGamesBySources(
	games: GameCard[],
	selected: LibrarySource[],
	libraries: SourceLibrary[]
): GameCard[] {
	if (selected.length === 0) return games;
	return games.filter((game) =>
		gameSources(game, libraries).some((source) => selected.includes(source))
	);
}

/** `library` keeps the order the games come in. */
export const GAME_SORTS = ['library', 'name', 'rating', 'price', 'playtime'] as const;
export type GameSort = (typeof GAME_SORTS)[number];

/** What each order compares, lowest first; games with a null value go last. */
const SORT_VALUE: Record<
	Exclude<GameSort, 'library' | 'playtime'>,
	(game: GameCard) => number | null
> = {
	name: () => 0,
	rating: (game) => (game.rating === null ? null : -game.rating),
	price: (game) => game.price?.final ?? null
};

const nameCollator = new Intl.Collator(undefined, { numeric: true });

/** The games in the given order; ties go by name. `sortGamesByGroupPlaytime` does `playtime`. */
export function sortGames(games: GameCard[], sort: Exclude<GameSort, 'playtime'>): GameCard[] {
	if (sort === 'library') return games;
	const valueOf = SORT_VALUE[sort];
	return games.toSorted((a, b) => {
		const x = valueOf(a) ?? Number.MAX_VALUE;
		const y = valueOf(b) ?? Number.MAX_VALUE;
		return x - y || nameCollator.compare(a.name, b.name) || a.appId - b.appId;
	});
}

export function isCoopOrMultiplayerGame(game: Pick<GameCard, 'tags' | 'coopModes'>): boolean {
	const labels = [...game.tags, ...(game.coopModes ?? [])];
	return labels.some(isCoopOrMultiplayerLabel);
}

export function rankGameLabels(
	games: GameCard[],
	weightOf: (game: GameCard) => number = () => 1,
	limit?: number
): string[] {
	if ((limit !== undefined && limit <= 0) || games.length === 0) return [];
	const scores = new Map<string, { label: string; score: number }>();

	for (const game of games) {
		const weight = weightOf(game);
		for (const label of mergeUniqueStrings(game.tags, game.coopModes)) {
			const key = label.toLowerCase();
			const entry = scores.get(key);
			if (entry) entry.score += weight;
			else scores.set(key, { label, score: weight });
		}
	}

	const sorted = Array.from(scores.values())
		.toSorted((a, b) => b.score - a.score || a.label.localeCompare(b.label))
		.map((entry) => entry.label);
	return limit === undefined ? sorted : sorted.slice(0, limit);
}

export function filterGamesByCategories(
	games: GameCard[],
	selectedCategories: string[],
	mode: CategoryFilterMode,
	coopOnly = false
): GameCard[] {
	const normalizedSelected = mergeUniqueStrings(selectedCategories).map((c) => c.toLowerCase());

	return games.filter((game) => {
		if (coopOnly && !isCoopOrMultiplayerGame(game)) {
			return false;
		}
		if (normalizedSelected.length === 0) {
			return true;
		}

		const gameCategories = new Set(
			mergeUniqueStrings(game.tags, game.coopModes).map((label) => label.toLowerCase())
		);

		return mode === 'and'
			? normalizedSelected.every((cat) => gameCategories.has(cat))
			: normalizedSelected.some((cat) => gameCategories.has(cat));
	});
}
