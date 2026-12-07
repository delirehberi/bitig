CREATE TABLE `org_role_transitions` (
	`org_id` text PRIMARY KEY NOT NULL,
	`automatic` integer NOT NULL,
	`max_hops` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);
