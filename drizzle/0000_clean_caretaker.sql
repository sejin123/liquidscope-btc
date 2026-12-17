CREATE TABLE `observations` (
	`day` text PRIMARY KEY NOT NULL,
	`queried_at` text NOT NULL,
	`source_at` text NOT NULL,
	`source_url` text NOT NULL,
	`unit` text NOT NULL,
	`total` integer NOT NULL,
	`long` integer NOT NULL,
	`short` integer NOT NULL,
	`count` integer NOT NULL,
	`evidence` text NOT NULL
);
