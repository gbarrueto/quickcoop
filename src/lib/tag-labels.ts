import { genres, playModes, toGameTags, type ShownTag } from '$lib/domain/game-tags';
import * as m from '$lib/paraglide/messages.js';

/** The name of each tag in the player's language. */
export const TAG_LABEL: Record<ShownTag, () => string> = {
	coop: m.tag_coop,
	'online-coop': m.tag_online_coop,
	'local-coop': m.tag_local_coop,
	'split-screen': m.tag_split_screen,
	pvp: m.tag_pvp,
	'cross-platform': m.tag_cross_platform,
	multiplayer: m.tag_multiplayer,
	action: m.tag_action,
	adventure: m.tag_adventure,
	rpg: m.tag_rpg,
	strategy: m.tag_strategy,
	'turn-based': m.tag_turn_based,
	simulation: m.tag_simulation,
	shooter: m.tag_shooter,
	mmo: m.tag_mmo,
	'battle-royale': m.tag_battle_royale,
	moba: m.tag_moba,
	puzzle: m.tag_puzzle,
	platformer: m.tag_platformer,
	metroidvania: m.tag_metroidvania,
	racing: m.tag_racing,
	sports: m.tag_sports,
	fighting: m.tag_fighting,
	'hack-and-slash': m.tag_hack_and_slash,
	arcade: m.tag_arcade,
	roguelike: m.tag_roguelike,
	roguelite: m.tag_roguelite,
	survival: m.tag_survival,
	horror: m.tag_horror,
	'open-world': m.tag_open_world,
	exploration: m.tag_exploration,
	stealth: m.tag_stealth,
	'city-builder': m.tag_city_builder,
	'tower-defense': m.tag_tower_defense,
	'card-board': m.tag_card_board,
	party: m.tag_party,
	music: m.tag_music,
	'visual-novel': m.tag_visual_novel,
	'point-and-click': m.tag_point_and_click,
	mystery: m.tag_mystery,
	comedy: m.tag_comedy,
	casual: m.tag_casual,
	indie: m.tag_indie,
	free: m.tag_free,
	'early-access': m.tag_early_access
};

/** The names of the first genres of a game, and of the ways to play it together. */
export function tagNames(labels: ReadonlyArray<string> | undefined, maxGenres: number): string[] {
	const tags = toGameTags(labels ?? []);
	return [...genres(tags).slice(0, maxGenres), ...playModes(tags)].map((tag) => TAG_LABEL[tag]());
}
