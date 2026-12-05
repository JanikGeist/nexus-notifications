import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ServiceTokenGuard } from "@nexusofconstructs/authz";
import { NotificationsService } from "../notifications/notifications.service";
import { SendNotificationDto } from "../notifications/dto/send-notification.dto";

@Controller("internal/notifications")
@UseGuards(ServiceTokenGuard)
export class InternalNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async send(@Body() dto: SendNotificationDto) {
    await this.notifications.send(dto, null);
    return { accepted: true };
  }
}
