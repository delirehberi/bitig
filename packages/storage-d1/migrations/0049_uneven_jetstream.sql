CREATE TABLE `org_role_routing` (
	`org_id` text PRIMARY KEY NOT NULL,
	`rules` text NOT NULL,
	`confidence_threshold` real NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);
