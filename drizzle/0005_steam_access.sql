CREATE TABLE `steam_access` (
	`user_id` text PRIMARY KEY NOT NULL,
	`steam_id` text NOT NULL,
	`friends_read_at` integer,
	`synced_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `steam_access_steam_id_unique` ON `steam_access` (`steam_id`);--> statement-breakpoint
CREATE TABLE `steam_access_friends` (
	`user_id` text NOT NULL,
	`friend_steam_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `friend_steam_id`),
	FOREIGN KEY (`user_id`) REFERENCES `steam_access`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `steam_access_games` (
	`user_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`name` text,
	`playtime_minutes` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `app_id`),
	FOREIGN KEY (`user_id`) REFERENCES `steam_access`(`user_id`) ON UPDATE no action ON DELETE cascade
);
