CREATE TABLE `memory_curation_items` (
	`handoff_id` text NOT NULL,
	`item_index` integer NOT NULL,
	`project_id` text NOT NULL,
	`outcome` text NOT NULL,
	`entry_id` text NOT NULL,
	`superseded_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`handoff_id`, `item_index`),
	FOREIGN KEY (`handoff_id`) REFERENCES `task_handoffs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `project_brief_state` (
	`project_id` text PRIMARY KEY NOT NULL,
	`dirty_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TRIGGER `project_brief_dirty_on_insert` AFTER INSERT ON `project_memory` BEGIN
	INSERT INTO `project_brief_state` (`project_id`, `dirty_at`) VALUES (new.`project_id`, new.`updated_at`)
	ON CONFLICT (`project_id`) DO UPDATE SET `dirty_at` = excluded.`dirty_at`;
END;--> statement-breakpoint
CREATE TRIGGER `project_brief_dirty_on_update` AFTER UPDATE OF `kind`, `title`, `body`, `tags`, `role_scope`, `status` ON `project_memory` BEGIN
	INSERT INTO `project_brief_state` (`project_id`, `dirty_at`) VALUES (new.`project_id`, new.`updated_at`)
	ON CONFLICT (`project_id`) DO UPDATE SET `dirty_at` = excluded.`dirty_at`;
END;--> statement-breakpoint
-- The EXISTS guard skips entries removed by a project delete cascade, whose project row is already gone.
CREATE TRIGGER `project_brief_dirty_on_delete` AFTER DELETE ON `project_memory` BEGIN
	INSERT INTO `project_brief_state` (`project_id`, `dirty_at`)
	SELECT old.`project_id`, CAST(unixepoch('subsec') * 1000 AS INTEGER)
	WHERE EXISTS (SELECT 1 FROM `projects` WHERE `id` = old.`project_id`)
	ON CONFLICT (`project_id`) DO UPDATE SET `dirty_at` = excluded.`dirty_at`;
END;
