/**
 * The authorization code in what the player pasted: the code alone or the whole page Epic shows.
 * Empty when that page has none, as Epic shows it to someone who is not signed in.
 */
export function epicCodeFrom(pasted: string): string {
	const field = /"authorizationCode"\s*:\s*(?:"([^"]*)"|null)/.exec(pasted);
	return field ? (field[1] ?? '') : pasted.trim();
}
