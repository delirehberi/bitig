ALTER TABLE `agent_runs` ADD `pause_requested` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `control_request_id` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `control_locked_until` integer DEFAULT 0 NOT NULL;