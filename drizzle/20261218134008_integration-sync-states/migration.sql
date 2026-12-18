CREATE TABLE `integration_sync_states` (
	`key` text PRIMARY KEY,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
