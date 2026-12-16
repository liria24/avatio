CREATE VIRTUAL TABLE `catalog_items_fts` USING fts5(
	`item_id` UNINDEXED,
	`display_name`,
	`display_name_override`,
	`publisher_name`,
	`metadata`,
	tokenize = 'trigram'
);--> statement-breakpoint
INSERT INTO `catalog_items_fts` (`item_id`, `display_name`, `display_name_override`, `publisher_name`, `metadata`)
SELECT
	ci.`id`,
	coalesce(src.`display_name`, ''),
	coalesce(ci.`display_name_override`, ''),
	coalesce(ps.`name`, ''),
	coalesce(src.`metadata`, '')
FROM `catalog_items` ci
INNER JOIN `item_sources` src ON src.`item_id` = ci.`id` AND src.`primary` = 1
LEFT JOIN `publisher_sources` ps ON ps.`id` = src.`publisher_source_id`;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_item_update`
AFTER UPDATE OF `display_name_override` ON `catalog_items`
BEGIN
	DELETE FROM `catalog_items_fts` WHERE `item_id` = OLD.`id`;
	INSERT INTO `catalog_items_fts` (`item_id`, `display_name`, `display_name_override`, `publisher_name`, `metadata`)
	SELECT
		NEW.`id`,
		coalesce(src.`display_name`, ''),
		coalesce(NEW.`display_name_override`, ''),
		coalesce(ps.`name`, ''),
		coalesce(src.`metadata`, '')
	FROM `item_sources` src
	LEFT JOIN `publisher_sources` ps ON ps.`id` = src.`publisher_source_id`
	WHERE src.`item_id` = NEW.`id` AND src.`primary` = 1;
END;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_item_delete`
AFTER DELETE ON `catalog_items`
BEGIN
	DELETE FROM `catalog_items_fts` WHERE `item_id` = OLD.`id`;
END;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_source_insert`
AFTER INSERT ON `item_sources`
WHEN NEW.`primary` = 1
BEGIN
	DELETE FROM `catalog_items_fts` WHERE `item_id` = NEW.`item_id`;
	INSERT INTO `catalog_items_fts` (`item_id`, `display_name`, `display_name_override`, `publisher_name`, `metadata`)
	SELECT
		NEW.`item_id`,
		coalesce(NEW.`display_name`, ''),
		coalesce((SELECT ci.`display_name_override` FROM `catalog_items` ci WHERE ci.`id` = NEW.`item_id`), ''),
		coalesce((SELECT ps.`name` FROM `publisher_sources` ps WHERE ps.`id` = NEW.`publisher_source_id`), ''),
		coalesce(NEW.`metadata`, '');
END;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_source_update`
AFTER UPDATE OF `primary`, `display_name`, `publisher_source_id`, `metadata`, `item_id` ON `item_sources`
BEGIN
	DELETE FROM `catalog_items_fts` WHERE `item_id` = OLD.`item_id` OR `item_id` = NEW.`item_id`;
	INSERT INTO `catalog_items_fts` (`item_id`, `display_name`, `display_name_override`, `publisher_name`, `metadata`)
	SELECT
		src.`item_id`,
		coalesce(src.`display_name`, ''),
		coalesce(ci.`display_name_override`, ''),
		coalesce(ps.`name`, ''),
		coalesce(src.`metadata`, '')
	FROM `item_sources` src
	INNER JOIN `catalog_items` ci ON ci.`id` = src.`item_id`
	LEFT JOIN `publisher_sources` ps ON ps.`id` = src.`publisher_source_id`
	WHERE src.`item_id` IN (OLD.`item_id`, NEW.`item_id`) AND src.`primary` = 1;
END;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_source_delete`
AFTER DELETE ON `item_sources`
WHEN OLD.`primary` = 1
BEGIN
	DELETE FROM `catalog_items_fts` WHERE `item_id` = OLD.`item_id`;
END;--> statement-breakpoint
CREATE TRIGGER `catalog_items_fts_publisher_update`
AFTER UPDATE OF `name` ON `publisher_sources`
BEGIN
	DELETE FROM `catalog_items_fts`
	WHERE `item_id` IN (
		SELECT `item_id` FROM `item_sources`
		WHERE `publisher_source_id` = NEW.`id` AND `primary` = 1
	);
	INSERT INTO `catalog_items_fts` (`item_id`, `display_name`, `display_name_override`, `publisher_name`, `metadata`)
	SELECT
		src.`item_id`,
		coalesce(src.`display_name`, ''),
		coalesce(ci.`display_name_override`, ''),
		coalesce(NEW.`name`, ''),
		coalesce(src.`metadata`, '')
	FROM `item_sources` src
	INNER JOIN `catalog_items` ci ON ci.`id` = src.`item_id`
	WHERE src.`publisher_source_id` = NEW.`id` AND src.`primary` = 1;
END;
