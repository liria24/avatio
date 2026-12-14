ALTER TABLE `notifications` ADD `archived_at` integer;--> statement-breakpoint
ALTER TABLE `notifications` ADD `idempotency_key` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `title` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `body` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `content_hash` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `actions` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `user_id` text;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `state` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `submission_token` text;--> statement-breakpoint
ALTER TABLE `feedbacks` ADD `submission_fingerprint` text;--> statement-breakpoint
ALTER TABLE `item_reports` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `item_reports` ADD `state` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `item_reports` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `item_reports` ADD `submission_token` text;--> statement-breakpoint
ALTER TABLE `item_reports` ADD `submission_fingerprint` text;--> statement-breakpoint
ALTER TABLE `setup_reports` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `setup_reports` ADD `state` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `setup_reports` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `setup_reports` ADD `submission_token` text;--> statement-breakpoint
ALTER TABLE `setup_reports` ADD `submission_fingerprint` text;--> statement-breakpoint
ALTER TABLE `user_reports` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `user_reports` ADD `state` text DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE `user_reports` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_reports` ADD `submission_token` text;--> statement-breakpoint
ALTER TABLE `user_reports` ADD `submission_fingerprint` text;--> statement-breakpoint
DROP INDEX `notifications_user_dedupe_uidx`;--> statement-breakpoint
DROP INDEX `feedbacks_closed_created_idx`;--> statement-breakpoint
DROP INDEX `item_reports_resolved_created_idx`;--> statement-breakpoint
DROP INDEX `setup_reports_resolved_created_idx`;--> statement-breakpoint
DROP INDEX `user_reports_resolved_created_idx`;