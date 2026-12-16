CREATE TABLE `secondary_account_games` (
	`account_id` text NOT NULL,
	`listing_id` text NOT NULL,
	PRIMARY KEY(`account_id`, `listing_id`),
	FOREIGN KEY (`account_id`) REFERENCES `secondary_accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`listing_id`) REFERENCES `game_listings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `secondary_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_account_id` text NOT NULL,
	`display_name` text,
	`last_synced_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `secondary_accounts_provider_id_uidx` ON `secondary_accounts` (`provider`,`provider_account_id`);--> statement-breakpoint
CREATE INDEX `secondary_accounts_user_idx` ON `secondary_accounts` (`user_id`);