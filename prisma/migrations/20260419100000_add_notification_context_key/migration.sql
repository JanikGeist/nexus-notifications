ALTER TABLE `Notification`
  ADD COLUMN `context_key` VARCHAR(100) NULL;

CREATE INDEX `Notification_context_key_idx` ON `Notification`(`context_key`);
