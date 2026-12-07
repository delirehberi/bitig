CREATE TABLE `run_outcomes` (
	`run_id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`task_id` text NOT NULL,
	`role_id` text NOT NULL,
	`role_template_version` integer,
	`labels` text NOT NULL,
	`outcome` text NOT NULL,
	`elapsed_ms` integer,
	`bounce_reason` text,
	`ended_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `run_outcomes_org_role_version_idx` ON `run_outcomes` (`org_id`,`role_id`,`role_template_version`);