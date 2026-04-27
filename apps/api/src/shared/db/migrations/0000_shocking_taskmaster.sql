CREATE TABLE `deployments` (
	`container_id` text,
	`created_at` integer NOT NULL,
	`error` text,
	`id` text PRIMARY KEY NOT NULL,
	`image_tag` text,
	`source_ref` text NOT NULL,
	`source_type` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`updated_at` integer NOT NULL,
	`url` text
);
--> statement-breakpoint
CREATE TABLE `uploads` (
	`created_at` integer NOT NULL,
	`filename` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`mime_type` text,
	`path` text NOT NULL,
	`size` integer NOT NULL
);
