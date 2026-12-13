DELETE FROM `setup_image_points`
WHERE `image_id` NOT IN (SELECT `stable_id` FROM `setup_images`);
--> statement-breakpoint
DELETE FROM `setup_entries`
WHERE EXISTS (
	SELECT 1
	FROM `setup_entries` AS `keep`
	WHERE `keep`.`setup_id` = `setup_entries`.`setup_id`
	  AND `keep`.`item_id` = `setup_entries`.`item_id`
	  AND (
		  `keep`.`position` < `setup_entries`.`position`
		  OR (`keep`.`position` = `setup_entries`.`position` AND `keep`.`id` < `setup_entries`.`id`)
	  )
);
--> statement-breakpoint
UPDATE `item_sources`
SET `external_id` = lower(`external_id`)
WHERE `provider_key` = 'github'
  AND `external_id` <> lower(`external_id`)
  AND NOT EXISTS (
	  SELECT 1
	  FROM `item_sources` AS `existing`
	  WHERE `existing`.`provider_key` = 'github'
		AND lower(`existing`.`external_id`) = lower(`item_sources`.`external_id`)
		AND (`existing`.`external_id` = lower(`item_sources`.`external_id`) OR `existing`.`id` < `item_sources`.`id`)
  );
--> statement-breakpoint
UPDATE `publisher_sources`
SET `external_id` = lower(`external_id`)
WHERE `provider_key` = 'github'
  AND `external_id` <> lower(`external_id`)
  AND NOT EXISTS (
	  SELECT 1
	  FROM `publisher_sources` AS `existing`
	  WHERE `existing`.`provider_key` = 'github'
		AND lower(`existing`.`external_id`) = lower(`publisher_sources`.`external_id`)
		AND (`existing`.`external_id` = lower(`publisher_sources`.`external_id`) OR `existing`.`id` < `publisher_sources`.`id`)
  );
