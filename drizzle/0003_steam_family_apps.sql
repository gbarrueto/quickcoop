CREATE TABLE `steam_family_apps` (
	`group_id` text NOT NULL,
	`app_id` integer NOT NULL,
	`name` text,
	`owner_steam_ids_json` text NOT NULL,
	`shareable` integer NOT NULL,
	PRIMARY KEY(`group_id`, `app_id`),
	FOREIGN KEY (`group_id`) REFERENCES `steam_family_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
