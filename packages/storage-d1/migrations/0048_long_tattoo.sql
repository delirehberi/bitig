CREATE TABLE `project_briefs` (
	`project_id` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`generated_at` integer NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
