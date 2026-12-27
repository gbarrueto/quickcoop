import { z } from 'zod/mini';
import { STORE_IDS } from '../platforms';
import type { IdentityRef, ImportedGame, PlayerSystemSpecs } from '../types';
import { GAME_SORTS, type GameSort } from './matching';
import { sanitizePlayerSpecs } from './specs';

const LOCAL_STATE_STORAGE_KEY = 'qcoop:local-state:v2';

export type MergedFriendGroup = {
	profileId: string;
	identities: IdentityRef[];
};

type LocalAppState = {
	steamId: string | null;
	epicAccountId: string | null;
	hasGamePass: boolean;
	importedGames: ImportedGame[];
	playerSpecs: PlayerSystemSpecs | null;
	mergedFriendGroups: MergedFriendGroup[];
	/** Whether the Steam access dialog shows the how-to steps next to each way to read. */
	showSteamSteps: boolean;
	/** The order of the games in the library. */
	gameSort: GameSort;
};

const nonEmptyStr = z.string().check(z.trim(), z.minLength(1));
const optNonEmptyStr = z.catch(z.nullable(nonEmptyStr), null);
const nullableStr = z.catch(z.nullable(z.string()), null);
const platformSchema = z.enum(['import', ...STORE_IDS]);

function validItems<T>(item: z.ZodMiniType<T>) {
	return z.catch(
		z.pipe(
			z.array(z.unknown()),
			z.transform((arr) =>
				arr.flatMap((v) => {
					const parsed = item.safeParse(v);
					return parsed.success ? [parsed.data] : [];
				})
			)
		),
		[]
	);
}

const importedGameSchema: z.ZodMiniType<ImportedGame> = z.object({
	title: nonEmptyStr,
	appId: z.catch(z.optional(z.number()), undefined),
	imageUrl: z.catch(z.optional(z.string()), undefined),
	tags: z.optional(validItems(z.string().check(z.refine((tag) => tag.trim().length > 0))))
});

const identitySchema: z.ZodMiniType<IdentityRef> = z.object({
	platform: platformSchema,
	accountId: nonEmptyStr,
	displayName: z.string(),
	avatar: nullableStr,
	qcoopUserId: nullableStr,
	qcoopUsername: nullableStr,
	isPrivate: z.catch(z.optional(z.boolean()), undefined)
});

const mergedGroupSchema: z.ZodMiniType<MergedFriendGroup> = z.object({
	profileId: nonEmptyStr,
	identities: validItems(identitySchema).check(z.minLength(1))
});

function defaultState(): LocalAppState {
	return {
		steamId: null,
		epicAccountId: null,
		hasGamePass: false,
		importedGames: [],
		playerSpecs: null,
		mergedFriendGroups: [],
		showSteamSteps: true,
		gameSort: 'library'
	};
}

const localStateSchema: z.ZodMiniType<LocalAppState> = z.catch(
	z.object({
		steamId: optNonEmptyStr,
		epicAccountId: optNonEmptyStr,
		hasGamePass: z.catch(z.boolean(), false),
		importedGames: validItems(importedGameSchema),
		playerSpecs: z.transform(sanitizePlayerSpecs),
		mergedFriendGroups: validItems(mergedGroupSchema),
		showSteamSteps: z.catch(z.boolean(), true),
		gameSort: z.catch(z.enum(GAME_SORTS), 'library')
	}),
	defaultState
);

export function loadLocalState(): LocalAppState {
	if (typeof window === 'undefined') return defaultState();
	try {
		const raw = window.localStorage.getItem(LOCAL_STATE_STORAGE_KEY);
		return raw ? localStateSchema.parse(JSON.parse(raw)) : defaultState();
	} catch {
		return defaultState();
	}
}

export function saveLocalState(patch: Partial<LocalAppState>): LocalAppState {
	const next = localStateSchema.parse({
		...loadLocalState(),
		...patch
	});

	if (typeof window !== 'undefined') {
		try {
			window.localStorage.setItem(LOCAL_STATE_STORAGE_KEY, JSON.stringify(next));
		} catch {
			// Ignore quota / privacy mode storage errors
		}
	}

	return next;
}

export function clearLocalState(): void {
	if (typeof window === 'undefined') return;
	try {
		window.localStorage.removeItem(LOCAL_STATE_STORAGE_KEY);
	} catch {
		// Ignore storage access errors
	}
}
