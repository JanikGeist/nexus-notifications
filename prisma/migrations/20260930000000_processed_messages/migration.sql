-- CreateTable
CREATE TABLE `ProcessedMessage` (
    `messageId` CHAR(36) NOT NULL,
    `consumer` VARCHAR(255) NOT NULL,
    `processedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ProcessedMessage_processedAt_idx`(`processedAt`),
    PRIMARY KEY (`messageId`, `consumer`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

