CREATE TABLE `project_decision_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`source_thread_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `project_decision_notes_project_id_idx` ON `project_decision_notes` (`project_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `distill_summary` text;--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `distilled_at` integer;--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `distill_requested_at` integer;--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `distill_archive_requested` integer;