CREATE TABLE `memory_anchors` (
	`entry_id` text NOT NULL,
	`path` text NOT NULL,
	PRIMARY KEY(`entry_id`, `path`),
	FOREIGN KEY (`entry_id`) REFERENCES `project_memory`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `memory_anchors_path_idx` ON `memory_anchors` (`path`);--> statement-breakpoint
CREATE TABLE `project_memory` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`role_scope` text DEFAULT 'all' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`source_task_id` text,
	`source_role_id` text,
	`source_commit` text,
	`superseded_by` text,
	`verified_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`superseded_by`) REFERENCES `project_memory`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "project_memory_kind_check" CHECK("project_memory"."kind" IN ('architecture', 'convention', 'decision', 'gotcha', 'command', 'glossary', 'file_map')),
	CONSTRAINT "project_memory_status_check" CHECK("project_memory"."status" IN ('active', 'needs_verify', 'superseded'))
);
--> statement-breakpoint
CREATE INDEX `project_memory_project_status_idx` ON `project_memory` (`project_id`,`status`);--> statement-breakpoint
CREATE VIRTUAL TABLE `project_memory_fts` USING fts5(`entry_id` UNINDEXED, `title`, `body`, `tags`);--> statement-breakpoint
CREATE TRIGGER `project_memory_fts_insert` AFTER INSERT ON `project_memory` BEGIN
	INSERT INTO `project_memory_fts` (`entry_id`, `title`, `body`, `tags`)
	VALUES (new.`id`, new.`title`, new.`body`, (SELECT coalesce(group_concat(value, ' '), '') FROM json_each(new.`tags`)));
END;--> statement-breakpoint
CREATE TRIGGER `project_memory_fts_update` AFTER UPDATE OF `title`, `body`, `tags` ON `project_memory` BEGIN
	DELETE FROM `project_memory_fts` WHERE `entry_id` = old.`id`;
	INSERT INTO `project_memory_fts` (`entry_id`, `title`, `body`, `tags`)
	VALUES (new.`id`, new.`title`, new.`body`, (SELECT coalesce(group_concat(value, ' '), '') FROM json_each(new.`tags`)));
END;--> statement-breakpoint
CREATE TRIGGER `project_memory_fts_delete` AFTER DELETE ON `project_memory` BEGIN
	DELETE FROM `project_memory_fts` WHERE `entry_id` = old.`id`;
END;
