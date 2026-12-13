CREATE TABLE `run_notification_emails` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text NOT NULL,
	`task_id` text NOT NULL,
	`milestone_id` text NOT NULL,
	`available_at` integer NOT NULL,
	`sent_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organisations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `run_notification_emails_recipient_milestone_idx` ON `run_notification_emails` (`user_id`,`milestone_id`);--> statement-breakpoint
CREATE INDEX `run_notification_emails_pending_idx` ON `run_notification_emails` (`sent_at`,`available_at`);