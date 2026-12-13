ALTER TABLE `external_accounts` DROP COLUMN `avatar_url`;--> statement-breakpoint
ALTER TABLE `external_accounts` DROP COLUMN `encrypted_access_token`;--> statement-breakpoint
ALTER TABLE `external_accounts` DROP COLUMN `encrypted_refresh_token`;--> statement-breakpoint
ALTER TABLE `external_accounts` DROP COLUMN `token_expires_at`;--> statement-breakpoint
ALTER TABLE `user` DROP COLUMN `is_anonymous`;--> statement-breakpoint
-- Legacy Epic session entries could hold tokens; nothing reads this prefix anymore.
DELETE FROM `kv_cache` WHERE `key` LIKE 'epic:ephemeral:%';
