CREATE TABLE `run_milestones` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`run_id` text NOT NULL,
	`key` text NOT NULL,
	`detail` text NOT NULL,
	`run_started_at` integer NOT NULL,
	`run_model` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_milestones_run_key_idx` ON `run_milestones` (`run_id`,`key`);--> statement-breakpoint
CREATE INDEX `run_milestones_task_id_idx` ON `run_milestones` (`task_id`);