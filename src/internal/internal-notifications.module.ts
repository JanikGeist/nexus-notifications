import { Module } from "@nestjs/common";
import { InternalNotificationsController } from "./internal-notifications.controller";
import { NotificationsSendConsumer } from "./notifications-send.consumer";
import { NotificationsModule } from "../notifications/notifications.module";

@Module({
  imports: [NotificationsModule],
  controllers: [InternalNotificationsController],
  providers: [NotificationsSendConsumer],
})
export class InternalNotificationsModule {}
