import { Module } from "@nestjs/common";
import { NotificationsService } from "./notifications.service";
import { NotificationsController } from "./notifications.controller";
import { ChannelsModule } from "../channels/channels.module";
import { LiveModule } from "../live/live.module";
import { UserModule } from "../user/user.module";

@Module({
  imports: [ChannelsModule, UserModule, LiveModule],
  providers: [NotificationsService],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
