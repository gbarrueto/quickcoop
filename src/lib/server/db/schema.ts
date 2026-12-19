import {
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
	index
} from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------
// Better Auth core tables
// ---------------------------------------------------------------------------
export const user = sqliteTable('user', {
	id: text('id').primaryKey(),
	name: text('name').notNull(),
	email: text('email').notNull().unique(),
	emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
	image: text('image'),
	playerSpecsJson: text('player_specs_json'),
	/** Games with sexual content count in this player's libraries, for them and their friends. */
	showAdultGames: integer('show_adult_games', { mode: 'boolean' }).notNull().default(false),
	/** Currency code (`SteamCurrency`) this player sees Steam prices in, or null when not chosen. */
	preferredCurrency: text('preferred_currency'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

export const session = sqliteTable('session', {
	id: text('id').primaryKey(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
	token: text('token').notNull().unique(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
	ipAddress: text('ip_address'),
	userAgent: text('user_agent'),
	userId: text('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' })
});

export const account = sqliteTable('account', {
	id: text('id').primaryKey(),
	accountId: text('account_id').notNull(),
	providerId: text('provider_id').notNull(),
	userId: text('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	accessToken: text('access_token'),
	refreshToken: text('refresh_token'),
	idToken: text('id_token'),
	accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
	refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
	scope: text('scope'),
	password: text('password'),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

export const verification = sqliteTable('verification', {
	id: text('id').primaryKey(),
	identifier: text('identifier').notNull(),
	value: text('value').notNull(),
	expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
});

// ---------------------------------------------------------------------------
// QuickCoop domain tables
// ---------------------------------------------------------------------------
export const externalAccounts = sqliteTable(
	'external_accounts',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		provider: text('provider').notNull(), // 'steam' | 'epic'
		providerAccountId: text('provider_account_id').notNull(),
		displayName: text('display_name'),
		friendsJson: text('friends_json'),
		lastSyncedAt: integer('last_synced_at'),
		createdAt: integer('created_at').notNull()
	},
	(t) => [
		uniqueIndex('ext_accounts_provider_id_uidx').on(t.provider, t.providerAccountId),
		uniqueIndex('ext_accounts_user_provider_uidx').on(t.userId, t.provider)
	]
);

export const games = sqliteTable(
	'games',
	{
		id: text('id').primaryKey(),
		normalizedName: text('normalized_name').notNull(),
		name: text('name').notNull(),
		description: text('description'),
		primaryImageUrl: text('primary_image_url'),
		tagsJson: text('tags_json').notNull().default('[]'),
		coopModesJson: text('coop_modes_json').notNull().default('[]'),
		rating: integer('rating'), // 0-100 (real external rating or null)
		maxPlayers: text('max_players'),
		kind: text('kind').notNull().default('game'), // 'game' | 'dlc'
		isNsfw: integer('is_nsfw', { mode: 'boolean' }).notNull().default(false),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [index('games_normalized_name_idx').on(t.normalizedName)]
);

export const gameListings = sqliteTable(
	'game_listings',
	{
		id: text('id').primaryKey(),
		gameId: text('game_id')
			.notNull()
			.references(() => games.id, { onDelete: 'cascade' }),
		provider: text('provider').notNull(), // 'steam' | 'epic' | 'xbox'
		storeGameId: text('store_game_id').notNull(),
		title: text('title').notNull(),
		description: text('description'),
		imagesJson: text('images_json').notNull().default('[]'),
		requirementsJson: text('requirements_json'),
		tagsJson: text('tags_json').notNull().default('[]'),
		priceJson: text('price_json'),
		providerMetaJson: text('provider_meta_json').notNull().default('{}'),
		parentListingId: text('parent_listing_id'),
		fetchedAt: integer('fetched_at').notNull()
	},
	(t) => [
		uniqueIndex('game_listings_provider_store_id_uidx').on(t.provider, t.storeGameId),
		index('game_listings_game_id_idx').on(t.gameId)
	]
);

export const userGames = sqliteTable(
	'user_games',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		listingId: text('listing_id')
			.notNull()
			.references(() => gameListings.id, { onDelete: 'cascade' }),
		playtimeMinutes: integer('playtime_minutes').notNull().default(0),
		lastSyncedAt: integer('last_synced_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.listingId] })]
);

/**
 * A user's Steam family (Steam Families). One group per QuickCoop user. `source` is how it was set up: `manual` (members picked in
 * QuickCoop) or `steam_sync` (read from Steam).
 */
export const steamFamilyGroups = sqliteTable('steam_family_groups', {
	id: text('id').primaryKey(),
	ownerUserId: text('owner_user_id')
		.notNull()
		.unique()
		.references(() => user.id, { onDelete: 'cascade' }),
	source: text('source').notNull(), // 'manual' | 'steam_sync'
	/** Off keeps the members but leaves the family library out of matching. */
	enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
	/** Steam's own id for the family, known only when read from Steam. */
	steamFamilyGroupId: text('steam_family_group_id'),
	name: text('name'),
	syncedAt: integer('synced_at'),
	createdAt: integer('created_at').notNull(),
	updatedAt: integer('updated_at').notNull()
});

/** Members of a Steam family by SteamID64. */
export const steamFamilyMembers = sqliteTable(
	'steam_family_members',
	{
		groupId: text('group_id')
			.notNull()
			.references(() => steamFamilyGroups.id, { onDelete: 'cascade' }),
		steamId: text('steam_id').notNull(),
		addedAt: integer('added_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.steamId] })]
);

/**
 * A family's shared library as Steam reports it, kept only for families read from Steam: it also
 * covers members whose own library is private.
 */
export const steamFamilyApps = sqliteTable(
	'steam_family_apps',
	{
		groupId: text('group_id')
			.notNull()
			.references(() => steamFamilyGroups.id, { onDelete: 'cascade' }),
		appId: integer('app_id').notNull(),
		/** Steam's name for the game, shown until the catalog has its details. */
		name: text('name'),
		/** JSON array of the SteamID64 of each member with a license. */
		ownerSteamIdsJson: text('owner_steam_ids_json').notNull(),
		/** False when Steam says Family Sharing can't lend it. */
		shareable: integer('shareable', { mode: 'boolean' }).notNull()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.appId] })]
);

/** Extra store accounts of a user that only add games to their library. */
export const secondaryAccounts = sqliteTable(
	'secondary_accounts',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		provider: text('provider').notNull(), // 'steam' | 'epic'
		providerAccountId: text('provider_account_id').notNull(),
		displayName: text('display_name'),
		/** When its games were last read. */
		lastSyncedAt: integer('last_synced_at').notNull(),
		createdAt: integer('created_at').notNull()
	},
	(t) => [
		uniqueIndex('secondary_accounts_provider_id_uidx').on(t.provider, t.providerAccountId),
		index('secondary_accounts_user_idx').on(t.userId)
	]
);

/** Games of a second Epic account, as read at its last sync. */
export const secondaryAccountGames = sqliteTable(
	'secondary_account_games',
	{
		accountId: text('account_id')
			.notNull()
			.references(() => secondaryAccounts.id, { onDelete: 'cascade' }),
		listingId: text('listing_id')
			.notNull()
			.references(() => gameListings.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.accountId, t.listingId] })]
);

/**
 * A user's own Steam library and friend list, read with access to Steam they gave and kept until
 * their next read. `steamId` is their linked main account at the time of the read.
 */
export const steamAccess = sqliteTable('steam_access', {
	userId: text('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	steamId: text('steam_id').notNull().unique(),
	/** When the friend list was read; null when that read did not include it. */
	friendsReadAt: integer('friends_read_at'),
	syncedAt: integer('synced_at').notNull()
});

/** Games in a `steam_access` read. */
export const steamAccessGames = sqliteTable(
	'steam_access_games',
	{
		userId: text('user_id')
			.notNull()
			.references(() => steamAccess.userId, { onDelete: 'cascade' }),
		appId: integer('app_id').notNull(),
		name: text('name'),
		playtimeMinutes: integer('playtime_minutes').notNull().default(0)
	},
	(t) => [primaryKey({ columns: [t.userId, t.appId] })]
);

/** Steam friends in a `steam_access` read, by SteamID64. */
export const steamAccessFriends = sqliteTable(
	'steam_access_friends',
	{
		userId: text('user_id')
			.notNull()
			.references(() => steamAccess.userId, { onDelete: 'cascade' }),
		friendSteamId: text('friend_steam_id').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.friendSteamId] })]
);

/** Games a player left out of every library counted as theirs, by `gameMatchKey`. */
export const hiddenGames = sqliteTable(
	'hidden_games',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		matchKey: text('match_key').notNull(),
		/** The name shown in the list of hidden games. */
		name: text('name').notNull(),
		createdAt: integer('created_at').notNull()
	},
	(t) => [primaryKey({ columns: [t.userId, t.matchKey] })]
);

/** Key-value cache with an expiry time. */
export const kvCache = sqliteTable('kv_cache', {
	key: text('key').primaryKey(),
	valueJson: text('value_json').notNull(),
	expiresAt: integer('expires_at').notNull(), // epoch ms
	updatedAt: integer('updated_at').notNull()
});
