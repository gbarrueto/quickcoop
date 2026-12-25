CREATE TABLE `secondary_steam_games` (
	`account_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`name` text,
	`playtime_minutes` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`account_id`, `app_id`),
	FOREIGN KEY (`account_id`) REFERENCES `secondary_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `secondary_accounts` ADD `steam_read_at` integer;