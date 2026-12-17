CREATE TABLE `collection_attempts` (
	`day` text PRIMARY KEY NOT NULL,
	`attempted_at` text NOT NULL,
	`state` text NOT NULL,
	`attempts` integer NOT NULL
);
