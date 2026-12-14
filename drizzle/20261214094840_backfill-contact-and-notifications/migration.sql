UPDATE `notifications`
SET
	`idempotency_key` = COALESCE(NULLIF(`dedupe_key`, ''), 'legacy:' || `id`),
	`title` = COALESCE(NULLIF(TRIM(json_extract(`payload`, '$.content')), ''), `type`),
	`actions` = COALESCE(`actions`, '[]')
WHERE `idempotency_key` IS NULL OR `title` IS NULL;
--> statement-breakpoint
UPDATE `feedbacks`
SET
	`state` = CASE WHEN `is_closed` = 1 THEN 'closed' ELSE 'open' END,
	`updated_at` = `created_at`;
--> statement-breakpoint
UPDATE `item_reports`
SET
	`state` = CASE WHEN `is_resolved` = 1 THEN 'resolved' ELSE 'open' END,
	`updated_at` = `created_at`;
--> statement-breakpoint
UPDATE `setup_reports`
SET
	`state` = CASE WHEN `is_resolved` = 1 THEN 'resolved' ELSE 'open' END,
	`updated_at` = `created_at`;
--> statement-breakpoint
UPDATE `user_reports`
SET
	`state` = CASE WHEN `is_resolved` = 1 THEN 'resolved' ELSE 'open' END,
	`updated_at` = `created_at`;
