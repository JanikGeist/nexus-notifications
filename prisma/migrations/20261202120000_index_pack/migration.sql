-- The expiry purge deletes by expiresAt OR deletedAt: one index per column
-- lets MySQL merge two range scans instead of scanning the whole table. The
-- user cleanup nulls senderId. The per-channel rate limit looks up the
-- recipient's notifications with one context key; context keys are shared by
-- all users (e.g. the daily reminder), so (recipientId, context_key) replaces
-- the index on context_key alone, which nothing else reads. Each table is
-- changed in one ALTER: secondary index changes run in place without blocking
-- reads or writes.
ALTER TABLE `Notification`
    ADD INDEX `Notification_recipientId_context_key_idx`(`recipientId`, `context_key`),
    ADD INDEX `Notification_senderId_idx`(`senderId`),
    ADD INDEX `Notification_expiresAt_idx`(`expiresAt`),
    ADD INDEX `Notification_deletedAt_idx`(`deletedAt`),
    DROP INDEX `Notification_context_key_idx`;

-- Single-column indexes that are left prefixes of a unique key. The unique
-- (notificationId, channel) also serves the foreign key on notificationId.
ALTER TABLE `NotificationChannel` DROP INDEX `NotificationChannel_notificationId_idx`;

ALTER TABLE `UserChannelSetting` DROP INDEX `UserChannelSetting_userId_idx`;

ALTER TABLE `WebPushSubscription` DROP INDEX `WebPushSubscription_userId_idx`;
