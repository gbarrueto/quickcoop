export type Platform = 'steam' | 'epic' | 'xbox' | 'import';

export type GamePrice = {
	currency: string;
	initial: number;
	final: number;
	discountPercent: number;
	formatted: string;
};

export type ParsedRequirements = {
	os?: string;
	processor?: string;
	graphics?: string;
	memoryGb?: number;
	storageGb?: number;
	vramGb?: number;
	rawText?: string;
};

export type GameDlc = {
	storeGameId: string;
	title: string | null;
};

export type GameCard = {
	/** Stable numeric id for Steam (appid) or deterministic hash for non-Steam entries */
	appId: number;
	storeGameId: string;
	name: string;
	imageUrl: string;
	platform: Platform;
	tags: string[];
	coopModes?: string[];
	/** Real external rating (0-100 or null when unavailable — never fabricated) */
	rating: number | null;
	/** Real player count label when known, null otherwise */
	players: string | null;
	description?: string | null;
	price?: GamePrice | null;
	requirements?: ParsedRequirements | null;
	playtimeMinutes?: number;
	dlcs?: GameDlc[];
};

export type RecommendedGame = {
	appId: number;
	name: string;
	imageUrl: string;
	categories: string[];
	rating: number | null;
	description: string;
	price: string;
};

export type TrendingGame = {
	appId?: number;
	name: string;
	category: string;
	playersNow: string;
	trendLabel: string;
	stores: string[];
	imageUrl: string;
};

export type IdentityRef = {
	platform: Platform;
	accountId: string;
	displayName: string;
	avatar?: string | null;
	/** Set when the friend also has a QuickCoop account (enables Epic library sharing) */
	qcoopUserId?: string | null;
	qcoopUsername?: string | null;
	/** Steam community visibility: 3 = public, 1/2 = private/friends-only */
	isPrivate?: boolean;
};

export type ConnectedAccounts = {
	steamId: string | null;
	epicAccountId: string | null;
	hasGamePass: boolean;
};

export type FriendProfile = {
	profileId: string;
	identities: IdentityRef[];
	connections: ConnectedAccounts;
	selected: boolean;
	expanded: boolean;
};

export type FriendLibrarySnapshot = {
	appIds: Set<number>;
	nameKeys: Set<string>;
	isPrivate?: boolean;
};

export type CategoryFilterMode = 'or' | 'and';

export type PlayerSystemSpecs = {
	os: string;
	cpuTier: number;
	gpuTier: number;
	ramGb: number;
	vramGb: number;
	storageGb: number;
};

export type RequirementsParticipant = {
	id: string;
	name: string;
};

export type AuthUser = {
	id: string;
	name: string;
	email: string;
	isAnonymous?: boolean;
};

export type ImportedGame = {
	title: string;
	appId?: number | null;
	imageUrl?: string | null;
	tags?: string[];
};
