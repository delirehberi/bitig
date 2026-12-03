CREATE TABLE `project_approval_gates` (
	`project_id` text PRIMARY KEY NOT NULL,
	`gates` text NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `task_approval_gates` (
	`task_id` text PRIMARY KEY NOT NULL,
	`gates` text NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `awaiting_approval` text;