-- Some Epic games got a video or a logo as their cover. They take a picture from their own listings.
UPDATE `games` SET `primary_image_url` = (
	SELECT json_extract(image.value, '$.url')
	FROM `game_listings` AS listing, json_each(listing.`images_json`) AS image
	WHERE listing.`game_id` = `games`.`id`
		AND json_extract(image.value, '$.url') LIKE 'http%'
		AND json_extract(image.value, '$.type') NOT LIKE '%video%'
		AND json_extract(image.value, '$.type') NOT LIKE '%logo%'
	ORDER BY CASE json_extract(image.value, '$.type')
		WHEN 'DieselGameBoxTall' THEN 0
		WHEN 'header' THEN 0
		WHEN 'portrait' THEN 0
		WHEN 'OfferImageWide' THEN 1
		WHEN 'DieselStoreFrontWide' THEN 2
		WHEN 'DieselGameBox' THEN 3
		WHEN 'OfferImageTall' THEN 4
		WHEN 'DieselStoreFrontTall' THEN 5
		WHEN 'Thumbnail' THEN 6
		ELSE 7
	END
	LIMIT 1
)
WHERE `primary_image_url` NOT LIKE 'http%'
	OR EXISTS (
		SELECT 1
		FROM `game_listings` AS listing, json_each(listing.`images_json`) AS image
		WHERE listing.`game_id` = `games`.`id`
			AND json_extract(image.value, '$.url') = `games`.`primary_image_url`
			AND json_extract(image.value, '$.type') LIKE '%logo%'
	);
