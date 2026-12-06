CREATE TABLE `org_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`template_id` text NOT NULL,
	`forked_from_version` integer NOT NULL,
	`ignored_version` integer,
	`customized` integer NOT NULL,
	`name` text,
	`description` text,
	`system_prompt` text,
	`capabilities` text,
	`tool_allowlist` text,
	`default_run_profile` text,
	`handoff_targets` text,
	`autonomy` text,
	`budget_tokens` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `role_templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_roles_org_template_unique` ON `org_roles` (`org_id`,`template_id`);--> statement-breakpoint
CREATE TABLE `role_template_versions` (
	`template_id` text NOT NULL,
	`version` integer NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`template_id`, `version`),
	FOREIGN KEY (`template_id`) REFERENCES `role_templates`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `role_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`version` integer NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`system_prompt` text NOT NULL,
	`capabilities` text NOT NULL,
	`tool_allowlist` text NOT NULL,
	`default_run_profile` text NOT NULL,
	`handoff_targets` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `role_templates_slug_unique` ON `role_templates` (`slug`);