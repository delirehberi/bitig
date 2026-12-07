ALTER TABLE `projects` ADD `org_id` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `projects_org_id_idx` ON `projects` (`org_id`)
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `projects_org_key_unique` ON `projects` (`org_id`,`key`)
--> statement-breakpoint
ALTER TABLE `comments` ADD `author_id` text
--> statement-breakpoint
ALTER TABLE `comments` ADD `author_avatar_url` text
--> statement-breakpoint
ALTER TABLE `t3_connections` ADD `org_id` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL
--> statement-breakpoint
ALTER TABLE `t3_connections` ADD `label` text
--> statement-breakpoint
ALTER TABLE `t3_connections` ADD `kind` text DEFAULT 'user' NOT NULL
--> statement-breakpoint
ALTER TABLE `t3_connections` ADD `projects_root` text DEFAULT '~/www' NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `t3_connections_org_id_idx` ON `t3_connections` (`org_id`)
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `t3_connections_org_mcp_url_unique` ON `t3_connections` (`org_id`, `mcp_url`)
--> statement-breakpoint
ALTER TABLE `t3_oauth_states` ADD `org_id` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL
--> statement-breakpoint
ALTER TABLE `t3_oauth_states` ADD `host_id` text
--> statement-breakpoint
ALTER TABLE `t3_oauth_states` ADD `label` text
--> statement-breakpoint
ALTER TABLE `t3_oauth_states` ADD `kind` text DEFAULT 'user' NOT NULL
--> statement-breakpoint
ALTER TABLE `t3_oauth_states` ADD `projects_root` text DEFAULT '~/www' NOT NULL
--> statement-breakpoint
ALTER TABLE `mcp_tokens` ADD `org_id` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `mcp_tokens_org_id_idx` ON `mcp_tokens` (`org_id`)
