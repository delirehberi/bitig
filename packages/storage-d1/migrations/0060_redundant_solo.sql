CREATE TABLE `work_stalls` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`subject` text NOT NULL,
	`subject_id` text NOT NULL,
	`task_id` text,
	`queue_id` text,
	`queue_entry_id` text,
	`code` text NOT NULL,
	`reason` text NOT NULL,
	`since` integer NOT NULL,
	`detected_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`cleared_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`queue_id`) REFERENCES `work_queues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_stalls_one_open_per_subject_idx` ON `work_stalls` (`subject`,`subject_id`) WHERE "work_stalls"."cleared_at" IS NULL;--> statement-breakpoint
CREATE INDEX `work_stalls_org_cleared_idx` ON `work_stalls` (`org_id`,`cleared_at`);