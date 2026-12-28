import { createClient } from '@libsql/client';
import { getAuth } from '../auth';
import { saveExternalAccount, saveSecondaryAccount } from '../db/accounts';
import { writeSteamFamily } from '../db/steam-family';
import { createServerDeps, type ServerDeps } from '../deps';
import { createMemoryImageStore } from '../image-store';
import { fetchSteamFamilyWithToken } from '../providers/steam-access';
import { GAMES, SCENARIOS } from './scenarios';
import { createSimulatedSteam, simulatedSteamId, webToken } from './steam';

export const SIMULATED_PASSWORD = 'quickcoop-prueba';

export function simulatedEmail(index: number): string {
	return `prueba${index + 1}@quickcoop.test`;
}

/** Dependencies on an in-memory database and a simulated Steam, with one user per scenario. */
export async function createSimulatedDeps(): Promise<ServerDeps> {
	const deps = createServerDeps({
		client: createClient({ url: ':memory:' }),
		fetch: createSimulatedSteam(SCENARIOS, GAMES),
		imageStore: createMemoryImageStore(),
		migrate: true
	});
	await deps.ready();

	for (const [index, scenario] of SCENARIOS.entries()) {
		const { user } = await getAuth(deps).api.signUpEmail({
			body: {
				email: simulatedEmail(index),
				password: SIMULATED_PASSWORD,
				name: `Prueba ${index + 1}`
			}
		});
		const mainId = simulatedSteamId(index, 'main');
		await saveExternalAccount(deps, user.id, 'steam', mainId, { displayName: scenario.main.name });
		if (scenario.second) {
			const secondId = simulatedSteamId(index, 'second');
			await saveSecondaryAccount(deps, user.id, 'steam', secondId, scenario.second.name);
		}
		const sync = await fetchSteamFamilyWithToken(deps, webToken(mainId));
		if (sync) await writeSteamFamily(deps, user.id, mainId, { source: 'steam_sync', sync });
	}
	return deps;
}

function describeScenarios(): string {
	const lines = SCENARIOS.flatMap((scenario, index) => [
		`${index + 1}. ${scenario.title}`,
		`   Correo:   ${simulatedEmail(index)}`,
		`   Esperado: ${scenario.expected}`,
		`   steamLoginSecure de ${scenario.main.name}: ${webToken(simulatedSteamId(index, 'main'))}`,
		...(scenario.second
			? [
					`   steamLoginSecure de ${scenario.second.name}: ${webToken(simulatedSteamId(index, 'second'))}`
				]
			: [])
	]);
	return [
		'',
		`Steam simulado. Contraseña de todos los usuarios: ${SIMULATED_PASSWORD}`,
		...lines,
		''
	].join('\n');
}

const shared = globalThis as { quickcoopSimulatedDeps?: Promise<ServerDeps> };

/** The same dependencies until the process ends, also when Vite reloads the server modules. */
export function sharedSimulatedDeps(): Promise<ServerDeps> {
	shared.quickcoopSimulatedDeps ??= createSimulatedDeps().then((deps) => {
		console.log(describeScenarios());
		return deps;
	});
	return shared.quickcoopSimulatedDeps;
}
