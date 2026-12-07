CREATE TABLE `attachments` (`id` text PRIMARY KEY NOT NULL, `task_id` text NOT NULL, `name` text NOT NULL, `mime_type` text NOT NULL, `size` integer NOT NULL, `created_at` integer NOT NULL, `created_by` text)
--> statement-breakpoint
CREATE TABLE `projects` (
        `id` text PRIMARY KEY NOT NULL,
        `name` text NOT NULL,
        `description` text DEFAULT '' NOT NULL,
        `kind` text DEFAULT 'hobby' NOT NULL,
        `resources` text,
        `key` text,
        `archived` integer,
        `run_notification_level` text,
        `created_at` integer NOT NULL,
        `updated_at` integer NOT NULL
      )
--> statement-breakpoint
CREATE TABLE `tasks` (
        `id` text PRIMARY KEY NOT NULL,
        `project_id` text NOT NULL,
        `title` text NOT NULL,
        `description` text DEFAULT '' NOT NULL,
        `status` text DEFAULT 'todo' NOT NULL,
        `is_public` integer DEFAULT 0 NOT NULL,
        `due_date` text,
        `priority` text,
        `labels` text,
        `order` real,
        `checklist` text,
        `needs_human` text,
        `pending_approval` integer,
        `depends_on` text,
        `run_notification_level` text,
        `source_thread_id` text,
        `parent_id` text,
        `number` integer,
        `started_at` integer,
        `completed_at` integer,
        `created_by` text,
        `started_by` text,
        `completed_by` text,
        `updated_by` text,
        `activity` text,
        `created_at` integer NOT NULL,
        `updated_at` integer NOT NULL,
        FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
      )
--> statement-breakpoint
CREATE TABLE `comments` (
        `id` text PRIMARY KEY NOT NULL,
        `task_id` text NOT NULL,
        `body` text NOT NULL,
        `author_type` text NOT NULL,
        `author` text,
        `created_at` integer NOT NULL,
        FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
      )
--> statement-breakpoint
CREATE TABLE `checkpoints` (
        `id` text PRIMARY KEY NOT NULL,
        `task_id` text NOT NULL,
        `step_index` integer NOT NULL,
        `status` text NOT NULL,
        `state_snapshot` text NOT NULL,
        `created_at` integer NOT NULL,
        `created_by` text,
        FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
      )
--> statement-breakpoint
CREATE TABLE `webhooks` (
        `id` text PRIMARY KEY NOT NULL,
        `project_id` text NOT NULL,
        `name` text NOT NULL,
        `source` text NOT NULL,
        `token` text NOT NULL,
        `secret` text,
        `enabled` integer DEFAULT 1 NOT NULL,
        `default_status` text DEFAULT 'todo' NOT NULL,
        `default_priority` text,
        `default_labels` text,
        `trigger_count` integer DEFAULT 0 NOT NULL,
        `last_triggered_at` integer,
        `created_at` integer NOT NULL,
        `updated_at` integer NOT NULL,
        FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
      )
--> statement-breakpoint
CREATE TABLE `t3_connections` (
        `id` text PRIMARY KEY NOT NULL,
        `mcp_url` text NOT NULL,
        `issuer` text NOT NULL,
        `client_id` text NOT NULL,
        `encrypted_access_token` text NOT NULL,
        `token_iv` text NOT NULL,
        `scope` text NOT NULL,
        `expires_at` integer NOT NULL,
        `connected_at` integer NOT NULL,
        `updated_at` integer NOT NULL,
        `max_parallel_runs` integer
      )
--> statement-breakpoint
CREATE TABLE `t3_oauth_states` (
        `state` text PRIMARY KEY NOT NULL,
        `mcp_url` text NOT NULL,
        `issuer` text NOT NULL,
        `token_endpoint` text NOT NULL,
        `client_id` text NOT NULL,
        `code_verifier` text NOT NULL,
        `redirect_uri` text NOT NULL,
        `created_at` integer NOT NULL,
        `expires_at` integer NOT NULL
      )
--> statement-breakpoint
CREATE TABLE `mcp_tokens` (
        `id` text PRIMARY KEY NOT NULL,
        `label` text NOT NULL,
        `transport` text NOT NULL,
        `digest` text NOT NULL UNIQUE,
        `created_at` text NOT NULL,
        `expires_at` text,
        `revoked_at` text
      )
