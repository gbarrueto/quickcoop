import { describe, expect, it } from 'vitest';
import {
	freeGamesNotShared,
	canMergeProfiles,
	combineFriendProfiles,
	dedupeGameCards,
	filterGamesByCategories,
	filterGamesBySources,
	getFriendStatus,
	hasLocalLinks,
	isLocalIdentity,
	identityKey,
	isSimilarName,
	sortGames,
	toLibrarySnapshot
} from '../src/lib/domain/matching';
import {
	buildFriendNotices,
	friendMatchPlayer,
	getProfilePlatforms,
	linkFriendProfiles,
	unlinkFriendAccount
} from '../src/lib/domain/friends';
import { filterPlayableTogether, type MatchPlayer } from '../src/lib/domain/steam-family';
import type { FriendLibrarySnapshot, FriendProfile, GameCard } from '../src/lib/types';

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
	return {
		appId: 100,
		storeGameId: '100',
		name: 'Test Game',
		imageUrl: 'https://example.com/img.jpg',
		platform: 'steam',
		tags: ['Action'],
		rating: 85,
		...overrides
	};
}

function makeProfile(overrides: Partial<FriendProfile> = {}): FriendProfile {
	return {
		profileId: 'p-1',
		identities: [
			{
				platform: 'steam',
				accountId: '76561198000000001',
				displayName: 'Alice'
			}
		],
		selected: false,
		...overrides
	};
}

function onQcoop(profile: FriendProfile, qcoopUserId: string): FriendProfile {
	return { ...profile, identities: profile.identities.map((id) => ({ ...id, qcoopUserId })) };
}

const EMPTY_SNAPSHOT = toLibrarySnapshot([]);

function playersFromFriends(
	profiles: FriendProfile[],
	identityLibraries: Record<string, FriendLibrarySnapshot>,
	secondLibraries: Parameters<typeof friendMatchPlayer>[2] = {}
): MatchPlayer[] {
	return profiles.flatMap(
		(profile) => friendMatchPlayer(profile, identityLibraries, secondLibraries) ?? []
	);
}

describe('matching domain logic', () => {
	it('dedupeGameCards preserves higher-priority store and merges fallback image, tags, rating, playtime, and DLCs', () => {
		const epicCopy = makeGame({
			appId: 1_234_567_890,
			storeGameId: 'epic-rl',
			name: 'Rocket League®',
			platform: 'epic',
			imageUrl: 'https://epic.cdn/rl.jpg',
			tags: ['Sports', 'Cross-Platform Multiplayer'],
			coopModes: ['Online Co-op'],
			rating: 88,
			description: 'Soccar with rocket cars',
			playtimeMinutes: 120,
			dlcs: [{ storeGameId: 'dlc-1', title: 'Car Pack' }]
		});

		const steamCopy = makeGame({
			appId: 252950,
			storeGameId: '252950',
			name: 'Rocket League',
			platform: 'steam',
			imageUrl: '',
			tags: ['sports', 'Action'],
			coopModes: ['Split Screen'],
			rating: null,
			description: null,
			playtimeMinutes: 45,
			dlcs: [{ storeGameId: 'dlc-2', title: 'Arena Pack' }]
		});

		const [merged] = dedupeGameCards([epicCopy, steamCopy]);
		expect(merged.platform).toBe('steam');
		expect(merged.appId).toBe(252950);
		expect(merged.imageUrl).toBe('https://epic.cdn/rl.jpg');
		expect(merged.tags).toEqual(['sports', 'Action', 'Cross-Platform Multiplayer']);
		expect(merged.coopModes).toEqual(['Split Screen', 'Online Co-op']);
		expect(merged.rating).toBe(88);
		expect(merged.description).toBe('Soccar with rocket cars');
		expect(merged.playtimeMinutes).toBe(120);
		expect(merged.dlcs).toHaveLength(2);
	});

	it('freeGamesNotShared keeps free games only a friend has, without those shared on another store', () => {
		const free = { currency: 'USD', initial: 0, final: 0, discountPercent: 0, formatted: 'Free' };
		const onSale = { ...free, initial: 1999, discountPercent: 100 };
		const shared = [makeGame({ appId: 252950, name: 'Rocket League', price: free })];
		const candidates = [
			...shared,
			makeGame({ appId: 1_999_000_001, name: 'Rocket League™', platform: 'epic', price: free }),
			makeGame({ appId: 570, name: 'Dota 2', price: free }),
			makeGame({ appId: 620, name: 'Portal 2', price: onSale }),
			makeGame({ appId: 548430, name: 'Deep Rock Galactic' })
		];

		expect(freeGamesNotShared(candidates, shared).map((game) => game.name)).toEqual(['Dota 2']);
	});

	it('filterGamesBySources keeps a game owned through two sources when only one is selected', () => {
		const portal = makeGame({ appId: 620, name: 'Portal 2' });
		const onlyFriendHas = makeGame({ appId: 1_999_000_002, name: 'Fall Guys', platform: 'epic' });
		const libraries = [
			{ source: 'steam' as const, library: toLibrarySnapshot([portal]) },
			{ source: 'epic' as const, library: toLibrarySnapshot([{ appId: 1, name: 'Portal 2™' }]) }
		];
		const bySource = (source: 'steam' | 'epic') =>
			filterGamesBySources([portal, onlyFriendHas], [source], libraries).map((game) => game.name);

		expect(bySource('steam')).toEqual(['Portal 2']);
		expect(bySource('epic')).toEqual(['Portal 2', 'Fall Guys']);
	});

	it('sortGames puts games without a rating or price last, and free games before paid ones', () => {
		const price = { currency: 'USD', initial: 999, final: 999, discountPercent: 0, formatted: '' };
		const games = [
			makeGame({ appId: 1, name: 'Unknown', rating: null }),
			makeGame({ appId: 2, name: 'Paid', rating: 60, price }),
			makeGame({ appId: 3, name: 'Free', rating: 90, price: { ...price, initial: 0, final: 0 } })
		];

		expect(sortGames(games, 'rating').map((game) => game.name)).toEqual([
			'Free',
			'Paid',
			'Unknown'
		]);
		expect(sortGames(games, 'price').map((game) => game.name)).toEqual(['Free', 'Paid', 'Unknown']);
	});

	it('filterPlayableTogether intersects friends across Steam appIds and normalized cross-store titles', () => {
		const userGames = [
			makeGame({ appId: 620, name: 'Portal 2', platform: 'steam' }),
			makeGame({ appId: 548430, name: 'Deep Rock Galactic', platform: 'steam' }),
			makeGame({ appId: 4000, name: "Garry's Mod", platform: 'steam' })
		];
		const friendA: MatchPlayer = {
			library: toLibrarySnapshot([
				{ appId: 620, name: 'Different Localized Title' },
				{ appId: 1_999_000_001, name: 'Deep Rock Galactic™' }
			]),
			outsideFamily: EMPTY_SNAPSHOT
		};
		const friendB: MatchPlayer = {
			library: toLibrarySnapshot([
				{ appId: 1_888_000_002, name: 'portal 2' },
				{ appId: 548430, name: 'Deep Rock Galactic' }
			]),
			outsideFamily: EMPTY_SNAPSHOT
		};

		expect(filterPlayableTogether(userGames, [friendA, friendB]).map((g) => g.name)).toEqual([
			'Portal 2',
			'Deep Rock Galactic'
		]);

		// A private friend must not wipe out shared games with other selected friends
		const privateFriend = makeProfile({
			identities: [{ platform: 'steam', accountId: 'priv', displayName: 'Priv', isPrivate: true }],
			selected: true
		});
		expect(
			filterPlayableTogether(userGames, [
				friendA,
				friendB,
				...playersFromFriends([privateFriend], {})
			]).map((g) => g.name)
		).toEqual(['Portal 2', 'Deep Rock Galactic']);
	});

	describe('friend status', () => {
		const userGames = [
			makeGame({ appId: 620, name: 'Portal 2' }),
			makeGame({ appId: 548430, name: 'Deep Rock Galactic' })
		];
		const publicSteam = { platform: 'steam' as const, accountId: 'pub', displayName: 'Ana' };
		const privateSteam = { ...publicSteam, accountId: 'priv', isPrivate: true };
		const epicOffQcoop = { platform: 'epic' as const, accountId: 'e1', displayName: 'Ana' };

		it('does not count a friend who is only an Epic account off QuickCoop', () => {
			const friend = makeProfile({ identities: [epicOffQcoop], selected: true });
			const players = playersFromFriends([friend], {});

			expect(getFriendStatus(friend, {})).toBe('unlinked');
			expect(filterPlayableTogether(userGames, players).map((g) => g.name)).toEqual([
				'Portal 2',
				'Deep Rock Galactic'
			]);
		});

		it('counts a friend through their public account when another account is private', () => {
			const friend = makeProfile({ identities: [publicSteam, privateSteam], selected: true });
			const libraries = {
				[identityKey(publicSteam)]: toLibrarySnapshot([makeGame({ appId: 620, name: 'Portal 2' })])
			};

			expect(getFriendStatus(friend, libraries)).toBe('ready');
			expect(
				filterPlayableTogether(userGames, playersFromFriends([friend], libraries)).map(
					(g) => g.name
				)
			).toEqual(['Portal 2']);
		});

		it("counts a friend Steam marks private once their games were read with the player's access", () => {
			const friend = makeProfile({ identities: [privateSteam], selected: true });
			const libraries = {
				[identityKey(privateSteam)]: toLibrarySnapshot([makeGame({ appId: 620, name: 'Portal 2' })])
			};

			expect(getFriendStatus(friend, libraries)).toBe('ready');
			expect(
				filterPlayableTogether(userGames, playersFromFriends([friend], libraries)).map(
					(g) => g.name
				)
			).toEqual(['Portal 2']);
		});

		it('marks a friend private only when none of their accounts can be read', () => {
			const friend = makeProfile({ identities: [privateSteam, epicOffQcoop] });
			expect(getFriendStatus(friend, {})).toBe('private');
		});

		it("counts the games of a QuickCoop friend's second account, even with a private main one", () => {
			const anaOnQcoop = { ...privateSteam, qcoopUserId: 'u-ana' };
			const friend = makeProfile({ identities: [anaOnQcoop], selected: true });
			const second = {
				'u-ana': {
					steam: toLibrarySnapshot([makeGame({ appId: 548430, name: 'Deep Rock Galactic' })])
				}
			};

			expect(getFriendStatus(friend, {}, {}, second)).toBe('ready');
			expect(
				filterPlayableTogether(userGames, playersFromFriends([friend], {}, second)).map(
					(g) => g.name
				)
			).toEqual(['Deep Rock Galactic']);
		});
	});

	describe('filterGamesByCategories', () => {
		const games = [
			makeGame({
				appId: 1,
				name: 'It Takes Two',
				tags: ['Adventure', 'Puzzle'],
				coopModes: ['Online Co-op', 'Split Screen']
			}),
			makeGame({
				appId: 2,
				name: 'Hollow Knight',
				tags: ['Adventure', 'Metroidvania', 'Single-player'],
				coopModes: []
			}),
			makeGame({
				appId: 3,
				name: 'Left 4 Dead 2',
				tags: ['Shooter', 'Zombie'],
				coopModes: ['Online Co-op']
			})
		];

		it('filters with OR mode across tags', () => {
			expect(
				filterGamesByCategories(games, ['Puzzle', 'Shooter'], 'or', false).map((g) => g.name)
			).toEqual(['It Takes Two', 'Left 4 Dead 2']);
		});

		it('filters with AND mode case-insensitively across tags and coopModes', () => {
			expect(
				filterGamesByCategories(games, ['adventure', 'split screen'], 'and', false).map(
					(g) => g.name
				)
			).toEqual(['It Takes Two']);
		});

		it('enforces coopOnly alone and combined with category filters', () => {
			expect(filterGamesByCategories(games, [], 'or', true).map((g) => g.name)).toEqual([
				'It Takes Two',
				'Left 4 Dead 2'
			]);
			expect(filterGamesByCategories(games, ['Adventure'], 'and', true).map((g) => g.name)).toEqual(
				['It Takes Two']
			);
		});

		it('keeps games whose only multiplayer label uses IGDB or Steam wording', () => {
			const labelled = [
				makeGame({ appId: 10, name: 'Overcooked', tags: ['Casual'], coopModes: ['Co-operative'] }),
				makeGame({ appId: 11, name: 'Fall Guys', tags: ['Party'], coopModes: ['Battle Royale'] }),
				makeGame({ appId: 12, name: 'Rocket League', tags: ['Sports', 'Multi-player'] }),
				makeGame({ appId: 13, name: 'Celeste', tags: ['Platformer', 'Single-player'] })
			];
			expect(filterGamesByCategories(labelled, [], 'or', true).map((g) => g.name)).toEqual([
				'Overcooked',
				'Fall Guys',
				'Rocket League'
			]);
		});
	});

	describe('profile merging', () => {
		const steamFriend = makeProfile({
			profileId: 'steam-alice',
			identities: [
				{
					platform: 'steam',
					accountId: '76561198000000001',
					displayName: 'AliceSteam',
					avatar: 'https://steam/a.jpg'
				}
			]
		});

		const epicFriend = makeProfile({
			profileId: 'epic-alice',
			identities: [
				{
					platform: 'epic',
					accountId: 'epic-acc-1',
					displayName: 'AliceEpic',
					qcoopUserId: 'user-42',
					qcoopUsername: 'alice_q'
				}
			]
		});

		it('gives the friend left behind a new id when the unlinked account owned the old one', () => {
			const main = makeProfile({
				profileId: 'steam:main',
				identities: [{ platform: 'steam', accountId: 'main', displayName: 'Bob' }]
			});
			const alt = makeProfile({
				profileId: 'steam:alt',
				identities: [{ platform: 'steam', accountId: 'alt', displayName: 'BobAlt' }]
			});
			const linked = linkFriendProfiles([main, alt], 'steam:main', ['steam:alt']);
			if (!linked.ok) throw new Error('link failed');

			const split = unlinkFriendAccount(linked.friends, 'steam:main', 'steam:main');
			const ids = split?.friends.map((friend) => friend.profileId);
			expect(ids).toHaveLength(2);
			expect(new Set(ids).size).toBe(2);
			expect(split?.kept.identities.map((id) => id.accountId)).toEqual(['alt']);
		});

		it('never links two different QuickCoop users into one friend', () => {
			const bob = makeProfile({
				profileId: 'steam-bob',
				identities: [
					{
						platform: 'steam',
						accountId: '76561198000000077',
						displayName: 'Bob',
						qcoopUserId: 'user-7'
					}
				]
			});
			expect(canMergeProfiles(bob, epicFriend).ok).toBe(false);
		});

		it('suggests store names that differ only in punctuation or a lookalike letter', () => {
			expect(isSimilarName('MysTeRiousKoi', 'MysTeRious_Koi')).toBe(true);
			expect(isSimilarName('Tallar1n', 'TaIIar1n')).toBe(true);
			expect(isSimilarName('Tallar1n', 'Tomater1n')).toBe(false);
		});

		describe('combineFriendProfiles', () => {
			const epicBob = makeProfile({
				profileId: 'epic:epic-bob',
				identities: [{ platform: 'epic', accountId: 'epic-bob', displayName: 'Bob' }]
			});

			it('shows the Steam and Epic accounts of one QuickCoop user as one friend with fixed accounts', () => {
				const friends = combineFriendProfiles(
					[],
					[onQcoop(steamFriend, 'user-42'), onQcoop(epicFriend, 'user-42')]
				);

				expect(friends).toHaveLength(1);
				expect(friends[0].identities.map((id) => id.platform).toSorted()).toEqual([
					'epic',
					'steam'
				]);
				expect(hasLocalLinks(friends[0])).toBe(false);
			});

			it('adds an account linked by hand to a QuickCoop friend as a removable account', () => {
				const manualLink = { identities: [...steamFriend.identities, ...epicBob.identities] };

				const friends = combineFriendProfiles(
					[manualLink],
					[onQcoop(steamFriend, 'user-42'), onQcoop(epicFriend, 'user-42'), epicBob]
				);

				expect(friends).toHaveLength(1);
				const bobAccount = friends[0].identities.find((id) => id.accountId === 'epic-bob')!;
				const aliceSteam = friends[0].identities.find((id) => id.platform === 'steam')!;
				expect(isLocalIdentity(friends[0], bobAccount)).toBe(true);
				expect(isLocalIdentity(friends[0], aliceSteam)).toBe(false);
			});

			it('keeps a manual link between friends who are not on QuickCoop, in list order', () => {
				const manualLink = { identities: [...steamFriend.identities, ...epicBob.identities] };
				const carol = makeProfile({
					profileId: 'steam:carol',
					identities: [{ platform: 'steam', accountId: '76561198000000055', displayName: 'Carol' }]
				});

				const friends = combineFriendProfiles([manualLink], [carol, steamFriend, epicBob]);

				expect(friends.map((f) => f.identities.length)).toEqual([1, 2]);
				expect(hasLocalLinks(friends[1])).toBe(true);
			});
		});

		it('getProfilePlatforms deduplicates repeated stores when same-platform accounts are linked', () => {
			const merged = makeProfile({
				identities: [
					{ platform: 'steam', accountId: '76561198000000001', displayName: 'Alice' },
					{ platform: 'steam', accountId: '76561198000000002', displayName: 'Alice Alt' },
					{ platform: 'epic', accountId: 'epic-alice', displayName: 'AliceEpic' }
				]
			});
			expect(getProfilePlatforms(merged)).toEqual(['steam', 'epic']);
		});

		it('buildFriendNotices deduplicates identical errors across linked accounts of one friend', () => {
			const merged = makeProfile({
				identities: [
					{ platform: 'steam', accountId: '76561198000000001', displayName: 'Alice' },
					{ platform: 'steam', accountId: '76561198000000002', displayName: 'Alice Alt' }
				]
			});
			const notices = buildFriendNotices([merged], new Map([[merged.profileId, 'ready']]), {
				[identityKey(merged.identities[0])]: 'Rate limited',
				[identityKey(merged.identities[1])]: 'Rate limited'
			});
			expect(notices).toEqual([
				{ profileId: merged.profileId, name: 'Alice', message: 'Rate limited' }
			]);
		});
	});
});

it("shows a hand-linked friend's current QuickCoop image, not the one saved when they were linked", () => {
	const account = { platform: 'steam' as const, accountId: '1', displayName: 'Beto', avatar: null };
	const saved = [
		{ profileId: 'p', identities: [{ ...account, qcoopProfileImage: 'https://blob/old.webp' }] }
	];
	const imageNow = (qcoopProfileImage: string | null) =>
		combineFriendProfiles(saved, [
			{ profileId: 'x', identities: [{ ...account, qcoopProfileImage }], selected: false }
		])[0].identities[0].qcoopProfileImage;
	expect(imageNow('https://blob/new.webp')).toBe('https://blob/new.webp');
	// The old file is deleted with it, so the saved address would be a broken image.
	expect(imageNow(null)).toBeNull();
});
