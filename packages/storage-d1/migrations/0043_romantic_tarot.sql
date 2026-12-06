ALTER TABLE `agent_runs` ADD `role_id` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `role_template_version` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `role_forked_from_version` integer;--> statement-breakpoint
ALTER TABLE `tasks` ADD `role_id` text;