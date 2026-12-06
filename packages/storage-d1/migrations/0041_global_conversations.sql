CREATE TABLE `t3_idea_workspaces` (
	`org_id` text PRIMARY KEY NOT NULL,
	`host_id` text NOT NULL,
	`t3_project_id` text NOT NULL,
	`t3_project_title` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_project_t3_threads` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`org_id` text,
	`host_id` text,
	`t3_project_id` text NOT NULL,
	`thread_id` text NOT NULL,
	`title` text NOT NULL,
	`title_source` text DEFAULT 'auto' NOT NULL,
	`link` text,
	`state` text NOT NULL,
	`model` text,
	`provider_instance_id` text,
	`model_options` text,
	`workspace_strategy` text NOT NULL,
	`mode` text DEFAULT 'work' NOT NULL,
	`started_by` text,
	`pinned_at` integer,
	`archived_at` integer,
	`distill_summary` text,
	`distilled_at` integer,
	`distill_requested_at` integer,
	`distill_archive_requested` integer,
	`project_proposal` text,
	`proposal_requested_at` integer,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_project_t3_threads`("id", "project_id", "host_id", "t3_project_id", "thread_id", "title", "title_source", "link", "state", "model", "provider_instance_id", "model_options", "workspace_strategy", "mode", "started_by", "pinned_at", "archived_at", "distill_summary", "distilled_at", "distill_requested_at", "distill_archive_requested", "started_at", "updated_at") SELECT "id", "project_id", "host_id", "t3_project_id", "thread_id", "title", "title_source", "link", "state", "model", "provider_instance_id", "model_options", "workspace_strategy", "mode", "started_by", "pinned_at", "archived_at", "distill_summary", "distilled_at", "distill_requested_at", "distill_archive_requested", "started_at", "updated_at" FROM `project_t3_threads`;--> statement-breakpoint
DROP TABLE `project_t3_threads`;--> statement-breakpoint
ALTER TABLE `__new_project_t3_threads` RENAME TO `project_t3_threads`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `project_t3_threads_host_thread_idx` ON `project_t3_threads` (`host_id`,`thread_id`);--> statement-breakpoint
CREATE INDEX `project_t3_threads_thread_id_idx` ON `project_t3_threads` (`thread_id`);--> statement-breakpoint
CREATE INDEX `project_t3_threads_project_id_idx` ON `project_t3_threads` (`project_id`);