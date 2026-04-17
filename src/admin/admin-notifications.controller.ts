import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../authz/admin.guard';
import { CurrentIdentity } from '../authz/identity.decorator';
import type { Identity } from '../authz/identity';
import { NotificationsService } from '../notifications/notifications.service';
import { SendNotificationDto } from '../notifications/dto/send-notification.dto';

@Controller('admin/notifications')
@UseGuards(AdminGuard)
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  async send(@Body() dto: SendNotificationDto, @CurrentIdentity() identity: Identity) {
    await this.notifications.send(dto, identity.userId);
    return { accepted: true };
  }
}
