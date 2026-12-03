CREATE TABLE `provider_health` (
	`org_id` text NOT NULL,
	`host_id` text NOT NULL,
	`provider_instance_id` text NOT NULL,
	`pool` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`since` integer NOT NULL,
	`until` integer NOT NULL,
	`until_source` text NOT NULL,
	`reason` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_health_scope_unique` ON `provider_health` (`org_id`,`host_id`,`provider_instance_id`,`pool`);--> statement-breakpoint
CREATE INDEX `provider_health_org_host_until_idx` ON `provider_health` (`org_id`,`host_id`,`until`);--> statement-breakpoint
CREATE TABLE `model_levels` (
	`org_id` text NOT NULL,
	`host_id` text,
	`provider_instance_id` text NOT NULL,
	`model` text NOT NULL,
	`options` text,
	`level_key` text NOT NULL,
	`rank` integer NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `model_levels_org_host_model_unique` ON `model_levels` (`org_id`,`host_id`,`provider_instance_id`,`model`);--> statement-breakpoint
CREATE UNIQUE INDEX `model_levels_org_default_model_unique` ON `model_levels` (`org_id`,`provider_instance_id`,`model`) WHERE "model_levels"."host_id" IS NULL;--> statement-breakpoint
CREATE INDEX `model_levels_org_host_level_rank_idx` ON `model_levels` (`org_id`,`host_id`,`level_key`,`rank`);--> statement-breakpoint
CREATE TABLE `host_provider_orders` (
	`org_id` text NOT NULL,
	`host_id` text NOT NULL,
	`provider_instance_id` text NOT NULL,
	`position` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `host_provider_orders_host_provider_unique` ON `host_provider_orders` (`org_id`,`host_id`,`provider_instance_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `host_provider_orders_host_position_unique` ON `host_provider_orders` (`org_id`,`host_id`,`position`);--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `resume_at` integer;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `failover_attempt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `transient_failures` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `provider_history` text;--> statement-breakpoint
-- Existing run level models become confirmed rank-0 entries. Where one model was picked for two
-- levels on the same host, the lower-sorted level keeps it (INSERT OR IGNORE), since a model maps to one level.
INSERT OR IGNORE INTO `model_levels` (`org_id`,`host_id`,`provider_instance_id`,`model`,`options`,`level_key`,`rank`,`status`,`source`,`updated_at`)
SELECT rlm.`org_id`, rlm.`host_id`, rlm.`provider_instance_id`, rlm.`model`, rlm.`options`, rlm.`level_key`, 0, 'confirmed', 'manual', rlm.`updated_at`
FROM `run_level_models` AS rlm
LEFT JOIN `run_levels` AS rl ON rl.`org_id` = rlm.`org_id` AND rl.`key` = rlm.`level_key`
ORDER BY COALESCE(rl.`sort_order`, 0);
