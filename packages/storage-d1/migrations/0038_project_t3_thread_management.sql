ALTER TABLE `project_t3_threads` ADD `title_source` text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `pinned_at` integer;--> statement-breakpoint
ALTER TABLE `project_t3_threads` ADD `archived_at` integer;