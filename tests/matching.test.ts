import { describe, expect, it } from 'vitest';
import {
	canMergeProfiles,
	combineFriendProfiles,
	dedupeGameCards,
	filterGamesByCategories,
	filterSharedGames,
	isAccountLinked,
	isSimilarName,
	mergeProfileIdentities,
	toLibrarySnapshot
} from '../src/lib/domain/matching';
import type { FriendProfile, GameCard } from '../src/lib/types';

function makeGame(overrides: Partial<GameCard> = {}): GameCard {
	return {
		appId: 100,
		storeGameId: '100',
		name: 'Test Game',
		imageUrl: 'https://example.com/img.jpg',
		platform: 'steam',
		tags: ['Action'],
		rating: 85,
		players: 'Up to 4 players',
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
		connections: {
			steamId: '76561198000000001',
			epicAccountId: null,
			hasGamePass: false
		},
		selected: false,
		...overrides
	};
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

	it('filterSharedGames intersects friends across Steam appIds and normalized cross-store titles', () => {
		const userGames = [
			makeGame({ appId: 620, name: 'Portal 2', platform: 'steam' }),
			makeGame({ appId: 548430, name: 'Deep Rock Galactic', platform: 'steam' }),
			makeGame({ appId: 4000, name: "Garry's Mod", platform: 'steam' })
		];
		const friendA = toLibrarySnapshot([
			{ appId: 620, name: 'Different Localized Title' },
			{ appId: 1_999_000_001, name: 'Deep Rock Galactic™' }
		]);
		const friendB = toLibrarySnapshot([
			{ appId: 1_888_000_002, name: 'portal 2' },
			{ appId: 548430, name: 'Deep Rock Galactic' }
		]);

		expect(filterSharedGames(userGames, [friendA, friendB]).map((g) => g.name)).toEqual([
			'Portal 2',
			'Deep Rock Galactic'
		]);

		// A private friend snapshot must not wipe out shared games with other selected friends
		const privateFriend = {
			appIds: new Set<number>(),
			nameKeys: new Set<string>(),
			isPrivate: true
		};
		expect(
			filterSharedGames(userGames, [friendA, friendB, privateFriend]).map((g) => g.name)
		).toEqual(['Portal 2', 'Deep Rock Galactic']);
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
			],
			connections: { steamId: null, epicAccountId: 'epic-acc-1', hasGamePass: false }
		});

		it('rejects merging profiles with conflicting accounts on the same platform', () => {
			const otherSteam = makeProfile({
				profileId: 'steam-bob',
				identities: [{ platform: 'steam', accountId: '76561198000000099', displayName: 'Bob' }]
			});
			const result = canMergeProfiles(otherSteam, steamFriend, 2);
			expect(result.ok).toBe(false);
		});

		it('merges complementary Steam + Epic identities while preserving QCoop metadata', () => {
			expect(canMergeProfiles(epicFriend, steamFriend, 2)).toEqual({ ok: true });

			const mergedIds = mergeProfileIdentities(epicFriend, steamFriend);
			expect(mergedIds).toHaveLength(2);
			expect(mergedIds.find((i) => i.platform === 'epic')).toMatchObject({
				accountId: 'epic-acc-1',
				qcoopUserId: 'user-42',
				qcoopUsername: 'alice_q'
			});
		});

		it('suggests store names that differ only in punctuation or a lookalike letter', () => {
			expect(isSimilarName('MysTeRiousKoi', 'MysTeRious_Koi')).toBe(true);
			expect(isSimilarName('Tallar1n', 'TaIIar1n')).toBe(true);
			expect(isSimilarName('Tallar1n', 'Tomater1n')).toBe(false);
		});

		describe('combineFriendProfiles', () => {
			const onQcoop = (profile: FriendProfile, qcoopUserId: string): FriendProfile => ({
				...profile,
				identities: profile.identities.map((id) => ({ ...id, qcoopUserId }))
			});

			it('shows the Steam and Epic accounts of one QuickCoop user as one friend that cannot be split', () => {
				const friends = combineFriendProfiles(
					[],
					[onQcoop(steamFriend, 'user-42'), onQcoop(epicFriend, 'user-42')]
				);

				expect(friends).toHaveLength(1);
				expect(friends[0].identities.map((id) => id.platform).sort()).toEqual(['epic', 'steam']);
				expect(isAccountLinked(friends[0])).toBe(true);
			});

			it('drops a manual link that conflicts with a QuickCoop account link', () => {
				const otherEpic = makeProfile({
					profileId: 'epic-bob',
					identities: [{ platform: 'epic', accountId: 'epic-bob', displayName: 'Bob' }],
					connections: { steamId: null, epicAccountId: 'epic-bob', hasGamePass: false }
				});
				const staleManualLink = makeProfile({
					profileId: 'steam-alice',
					identities: [...steamFriend.identities, ...otherEpic.identities]
				});

				const friends = combineFriendProfiles(
					[staleManualLink],
					[onQcoop(steamFriend, 'user-42'), onQcoop(epicFriend, 'user-42'), otherEpic]
				);

				expect(friends).toHaveLength(2);
				const bob = friends.find((f) => f.identities.some((id) => id.accountId === 'epic-bob'));
				expect(bob?.identities).toHaveLength(1);
			});

			it('keeps a manual link between friends who are not on QuickCoop', () => {
				const manualLink = makeProfile({
					profileId: 'steam-alice',
					identities: [...steamFriend.identities, ...epicFriend.identities].map((id) => ({
						...id,
						qcoopUserId: null
					}))
				});
				const plainEpic = { ...epicFriend, identities: manualLink.identities.slice(1) };

				const friends = combineFriendProfiles([manualLink], [steamFriend, plainEpic]);

				expect(friends).toHaveLength(1);
				expect(isAccountLinked(friends[0])).toBe(false);
			});
		});
	});
});
