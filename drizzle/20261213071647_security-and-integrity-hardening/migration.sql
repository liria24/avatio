ALTER TABLE `emails` ADD `envelope_from` text;--> statement-breakpoint
ALTER TABLE `emails` ADD `auth_results` text;--> statement-breakpoint
ALTER TABLE `publisher_source_verification_challenges` ADD `failed_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_setup_image_points` (
	`id` text PRIMARY KEY,
	`setup_id` text NOT NULL,
	`image_id` text NOT NULL,
	`setup_entry_id` text NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	CONSTRAINT `setup_image_points_setup_id_fkey` FOREIGN KEY (`setup_id`) REFERENCES `setups`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
	CONSTRAINT `setup_image_points_image_id_fkey` FOREIGN KEY (`image_id`) REFERENCES `setup_images`(`stable_id`) ON UPDATE CASCADE ON DELETE CASCADE,
	CONSTRAINT `setup_image_points_entry_id_fkey` FOREIGN KEY (`setup_entry_id`) REFERENCES `setup_entries`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_setup_image_points`(`id`, `setup_id`, `image_id`, `setup_entry_id`, `x`, `y`) SELECT `id`, `setup_id`, `image_id`, `setup_entry_id`, `x`, `y` FROM `setup_image_points`;--> statement-breakpoint
DROP TABLE `setup_image_points`;--> statement-breakpoint
ALTER TABLE `__new_setup_image_points` RENAME TO `setup_image_points`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `setup_image_points_setup_id_idx` ON `setup_image_points` (`setup_id`);--> statement-breakpoint
CREATE INDEX `setup_image_points_image_id_idx` ON `setup_image_points` (`image_id`);--> statement-breakpoint
CREATE INDEX `setup_image_points_entry_id_idx` ON `setup_image_points` (`setup_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `setup_entries_setup_item_uidx` ON `setup_entries` (`setup_id`,`item_id`);