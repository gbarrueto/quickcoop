import type { GameTag } from './domain/game-tags';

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
	tags: GameTag[];
	/** External rating (0-100), or null when unavailable */
	rating: number | null;
	description?: string | null;
	price?: GamePrice | null;
	requirements?: ParsedRequirements | null;
	playtimeMinutes?: number;
	dlcs?: GameDlc[];
	/** Epic only: the name of its page in the store. Missing when Epic has not said. */
	storeSlug?: string;
	/** Steam only: whether Steam Families can lend it. Missing when Steam has not said. */
	familySharing?: boolean;
};

export type RecommendedGame = {
	appId: number;
	/** The Steam app id when the game is sold on Steam, for its price in the player's currency. */
	steamAppId?: number | null;
	name: string;
	imageUrl: string;
	categories: GameTag[];
	rating: number | null;
	description: string;
	price: string;
};

export type WishedGame = {
	game: GameCard;
	/** Party member ids ('self' or friend profileId) who have this game on their Steam wishlist. */
	interestedMemberIds: string[];
};

export type TrendingGame = {
	name: string;
	stores: string[];
	imageUrl: string;
};

export type IdentityRef = {
	platform: Platform;
	accountId: string;
	displayName: string;
	avatar?: string | null;
	/** Set when the friend also has a QuickCoop account */
	qcoopUserId?: string | null;
	qcoopUsername?: string | null;
	/** Profile image chosen in QuickCoop when the friend has an account */
	qcoopProfileImage?: string | null;
	/** Steam community visibility: 3 = public, 1/2 = private/friends-only */
	isPrivate?: boolean;
};

export type FriendProfile = {
	profileId: string;
	identities: IdentityRef[];
	selected: boolean;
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

export type ProfileImageSource = 'steam' | 'upload';

export type AuthUser = {
	id: string;
	name: string;
	email: string;
	profileImage: string | null;
	profileImageSource: ProfileImageSource | null;
};

export type ImportedGame = {
	title: string;
	appId?: number | null;
	imageUrl?: string | null;
	tags?: string[];
};
