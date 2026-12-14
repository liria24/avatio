PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_feedbacks` (
	`id` text PRIMARY KEY,
	`user_id` text,
	`state` text DEFAULT 'open' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`submission_token` text UNIQUE,
	`submission_fingerprint` text,
	`fingerprint` text NOT NULL,
	`comment` text NOT NULL,
	`context_path` text,
	CONSTRAINT `feedbacks_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE SET NULL
);
--> statement-breakpoint
INSERT INTO `__new_feedbacks`(`id`, `user_id`, `created_at`, `updated_at`, `fingerprint`, `comment`, `context_path`, `state`, `revision`, `submission_token`, `submission_fingerprint`) SELECT `id`, `user_id`, `created_at`, `updated_at`, `fingerprint`, `comment`, `context_path`, `state`, `revision`, `submission_token`, `submission_fingerprint` FROM `feedbacks`;--> statement-breakpoint
DROP TABLE `feedbacks`;--> statement-breakpoint
ALTER TABLE `__new_feedbacks` RENAME TO `feedbacks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_item_reports` (
	`id` text PRIMARY KEY,
	`reporter_id` text NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`submission_token` text UNIQUE,
	`submission_fingerprint` text,
	`comment` text,
	`catalog_item_id` text NOT NULL,
	`name_error` integer DEFAULT false NOT NULL,
	`irrelevant` integer DEFAULT false NOT NULL,
	`other` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_item_reports_catalog_item_id_catalog_items_id_fk` FOREIGN KEY (`catalog_item_id`) REFERENCES `catalog_items`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
	CONSTRAINT `item_reports_reporter_id_fkey` FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_item_reports`(`id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `catalog_item_id`, `name_error`, `irrelevant`, `other`) SELECT `id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `catalog_item_id`, `name_error`, `irrelevant`, `other` FROM `item_reports`;--> statement-breakpoint
DROP TABLE `item_reports`;--> statement-breakpoint
ALTER TABLE `__new_item_reports` RENAME TO `item_reports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_setup_reports` (
	`id` text PRIMARY KEY,
	`reporter_id` text NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`submission_token` text UNIQUE,
	`submission_fingerprint` text,
	`comment` text,
	`setup_id` text NOT NULL,
	`spam` integer DEFAULT false NOT NULL,
	`hate` integer DEFAULT false NOT NULL,
	`infringe` integer DEFAULT false NOT NULL,
	`bad_image` integer DEFAULT false NOT NULL,
	`other` integer DEFAULT false NOT NULL,
	CONSTRAINT `setup_reports_reporter_id_fkey` FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
	CONSTRAINT `setup_reports_setup_id_fkey` FOREIGN KEY (`setup_id`) REFERENCES `setups`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_setup_reports`(`id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `setup_id`, `spam`, `hate`, `infringe`, `bad_image`, `other`) SELECT `id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `setup_id`, `spam`, `hate`, `infringe`, `bad_image`, `other` FROM `setup_reports`;--> statement-breakpoint
DROP TABLE `setup_reports`;--> statement-breakpoint
ALTER TABLE `__new_setup_reports` RENAME TO `setup_reports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_user_reports` (
	`id` text PRIMARY KEY,
	`reporter_id` text NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`submission_token` text UNIQUE,
	`submission_fingerprint` text,
	`comment` text,
	`reportee_id` text NOT NULL,
	`spam` integer DEFAULT false NOT NULL,
	`hate` integer DEFAULT false NOT NULL,
	`infringe` integer DEFAULT false NOT NULL,
	`bad_image` integer DEFAULT false NOT NULL,
	`other` integer DEFAULT false NOT NULL,
	CONSTRAINT `user_reports_reporter_id_fkey` FOREIGN KEY (`reporter_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
	CONSTRAINT `user_reports_reportee_id_fkey` FOREIGN KEY (`reportee_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_user_reports`(`id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `reportee_id`, `spam`, `hate`, `infringe`, `bad_image`, `other`) SELECT `id`, `created_at`, `updated_at`, `reporter_id`, `comment`, `state`, `revision`, `submission_token`, `submission_fingerprint`, `reportee_id`, `spam`, `hate`, `infringe`, `bad_image`, `other` FROM `user_reports`;--> statement-breakpoint
DROP TABLE `user_reports`;--> statement-breakpoint
ALTER TABLE `__new_user_reports` RENAME TO `user_reports`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`content_hash` text,
	`actions` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`read_at` integer,
	`archived_at` integer,
	`payload` text NOT NULL,
	`action_url` text,
	`banner` integer DEFAULT false NOT NULL,
	CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_notifications`(`id`, `created_at`, `user_id`, `type`, `read_at`, `archived_at`, `payload`, `action_url`, `banner`, `idempotency_key`, `title`, `body`, `content_hash`, `actions`) SELECT `id`, `created_at`, `user_id`, `type`, `read_at`, `archived_at`, `payload`, `action_url`, `banner`, `idempotency_key`, `title`, `body`, `content_hash`, `actions` FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `feedbacks_user_id_index` ON `feedbacks` (`user_id`);--> statement-breakpoint
CREATE INDEX `feedbacks_fingerprint_index` ON `feedbacks` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `feedbacks_state_created_idx` ON `feedbacks` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `item_reports_catalog_item_id_index` ON `item_reports` (`catalog_item_id`);--> statement-breakpoint
CREATE INDEX `item_reports_reporter_id_index` ON `item_reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `item_reports_state_created_idx` ON `item_reports` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `setup_reports_setup_id_index` ON `setup_reports` (`setup_id`);--> statement-breakpoint
CREATE INDEX `setup_reports_reporter_id_index` ON `setup_reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `setup_reports_state_created_idx` ON `setup_reports` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `user_reports_reporter_id_index` ON `user_reports` (`reporter_id`);--> statement-breakpoint
CREATE INDEX `user_reports_reportee_id_index` ON `user_reports` (`reportee_id`);--> statement-breakpoint
CREATE INDEX `user_reports_state_created_idx` ON `user_reports` (`state`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_type_index` ON `notifications` (`type`);--> statement-breakpoint
CREATE INDEX `notifications_user_created_idx` ON `notifications` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_user_unread_idx` ON `notifications` (`user_id`) WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_user_idempotency_key_uidx` ON `notifications` (`user_id`,`idempotency_key`);