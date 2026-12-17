CREATE TABLE `paper_accounts` (
	`owner` text PRIMARY KEY NOT NULL,
	`account` text NOT NULL,
	`revision` text NOT NULL,
	`snapshot` text NOT NULL,
	`cursor` integer NOT NULL,
	`enabled` integer NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `accounts_due` ON `paper_accounts` (`enabled`,`cursor`);--> statement-breakpoint
CREATE TABLE `paper_archives` (
	`account` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`snapshot` text NOT NULL,
	`archived` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `archives_owner` ON `paper_archives` (`owner`,`archived`);--> statement-breakpoint
CREATE TABLE `paper_clock` (
	`id` integer PRIMARY KEY NOT NULL,
	`hour` integer NOT NULL,
	`next` integer NOT NULL,
	`checked` integer NOT NULL,
	`status` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `paper_trades` (
	`id` text PRIMARY KEY NOT NULL,
	`account` text NOT NULL,
	`opened` integer NOT NULL,
	`payload` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `trades_account` ON `paper_trades` (`account`,`opened`);