DROP INDEX `notifications_user_id_index`;--> statement-breakpoint
DROP INDEX `changelogs_slug_index`;--> statement-breakpoint
DROP INDEX `feedbacks_id_index`;--> statement-breakpoint
DROP INDEX `item_reports_id_index`;--> statement-breakpoint
DROP INDEX `setup_reports_id_index`;--> statement-breakpoint
DROP INDEX `user_reports_id_index`;--> statement-breakpoint
DROP INDEX `bookmarks_id_index`;--> statement-breakpoint
DROP INDEX `bookmarks_user_id_index`;--> statement-breakpoint
DROP INDEX `setup_drafts_id_index`;--> statement-breakpoint
DROP INDEX `setup_drafts_user_id_index`;--> statement-breakpoint
DROP INDEX `setup_entries_setup_id_idx`;--> statement-breakpoint
DROP INDEX `setup_entries_item_id_idx`;--> statement-breakpoint
DROP INDEX `setup_images_id_index`;--> statement-breakpoint
DROP INDEX `setup_images_setup_id_index`;--> statement-breakpoint
DROP INDEX `setups_id_index`;--> statement-breakpoint
DROP INDEX `changelog_authors_changelog_slug_index`;--> statement-breakpoint
DROP INDEX `changelog_i18ns_changelog_slug_index`;--> statement-breakpoint
DROP INDEX `follow_users_id_index`;--> statement-breakpoint
DROP INDEX `follow_users_user_id_index`;--> statement-breakpoint
DROP INDEX `publisher_source_ownerships_user_id_idx`;--> statement-breakpoint
DROP INDEX `setup_coauthors_id_index`;--> statement-breakpoint
DROP INDEX `setup_coauthors_setup_id_index`;--> statement-breakpoint
DROP INDEX `setup_draft_images_id_index`;--> statement-breakpoint
DROP INDEX `setup_draft_images_setup_draft_id_index`;--> statement-breakpoint
DROP INDEX `setup_tags_id_index`;--> statement-breakpoint
DROP INDEX `setup_tags_setup_id_index`;--> statement-breakpoint
DROP INDEX `user_badges_user_id_index`;--> statement-breakpoint
DROP INDEX `user_publishers_user_id_idx`;--> statement-breakpoint
CREATE INDEX `notifications_user_created_idx` ON `notifications` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `notifications_user_unread_idx` ON `notifications` (`user_id`) WHERE "notifications"."read_at" IS NULL;--> statement-breakpoint
CREATE INDEX `users_created_at_idx` ON `users` (`created_at`);--> statement-breakpoint
CREATE INDEX `catalog_items_created_at_idx` ON `catalog_items` (`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `item_sources_primary_avail_pop_idx` ON `item_sources` (`availability`,`popularity_count`,`item_id`) WHERE "item_sources"."primary" = 1;--> statement-breakpoint
CREATE INDEX `item_sources_provider_avail_idx` ON `item_sources` (`provider_key`,`availability`);--> statement-breakpoint
CREATE INDEX `changelogs_created_at_idx` ON `changelogs` (`created_at`);--> statement-breakpoint
CREATE INDEX `feedbacks_closed_created_idx` ON `feedbacks` (`is_closed`,`created_at`);--> statement-breakpoint
CREATE INDEX `item_reports_resolved_created_idx` ON `item_reports` (`is_resolved`,`created_at`);--> statement-breakpoint
CREATE INDEX `setup_reports_resolved_created_idx` ON `setup_reports` (`is_resolved`,`created_at`);--> statement-breakpoint
CREATE INDEX `user_reports_resolved_created_idx` ON `user_reports` (`is_resolved`,`created_at`);--> statement-breakpoint
CREATE INDEX `bookmarks_user_created_setup_idx` ON `bookmarks` (`user_id`,`created_at`,`setup_id`);--> statement-breakpoint
CREATE INDEX `setup_drafts_user_updated_idx` ON `setup_drafts` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `setup_drafts_user_setup_idx` ON `setup_drafts` (`user_id`,`setup_id`);--> statement-breakpoint
CREATE INDEX `setup_entries_setup_position_idx` ON `setup_entries` (`setup_id`,`position`);--> statement-breakpoint
CREATE INDEX `setup_entries_item_setup_idx` ON `setup_entries` (`item_id`,`setup_id`);--> statement-breakpoint
CREATE INDEX `setup_images_setup_position_idx` ON `setup_images` (`setup_id`,`position`);--> statement-breakpoint
CREATE INDEX `setups_public_visible_created_idx` ON `setups` (`created_at`,`id`) WHERE "setups"."hid_at" IS NULL AND "setups"."public" = 1;--> statement-breakpoint
CREATE INDEX `setups_user_visible_created_idx` ON `setups` (`user_id`,`hid_at`,`created_at`);