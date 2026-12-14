CREATE TABLE `steam_family_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`source` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`steam_family_group_id` text,
	`name` text,
	`synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `steam_family_groups_owner_user_id_unique` ON `steam_family_groups` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `steam_family_members` (
	`group_id` text NOT NULL,
	`steam_id` text NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`group_id`, `steam_id`),
	FOREIGN KEY (`group_id`) REFERENCES `steam_family_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
