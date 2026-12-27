/** The authorization code in what the player pasted: the code alone or the whole page Epic shows. */
export function epicCodeFrom(pasted: string): string {
	return /"authorizationCode"\s*:\s*"([^"]*)"/.exec(pasted)?.[1] ?? pasted.trim();
}
