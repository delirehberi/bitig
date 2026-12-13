CREATE TABLE `where_you_left_off` (
	`user_id` text PRIMARY KEY NOT NULL,
	`last_dismissed_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
