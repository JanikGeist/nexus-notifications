import { Module } from '@nestjs/common';
import { AdminNotificationsController } from './admin-notifications.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthzModule } from '../authz/authz.module';

@Module({
  imports: [AuthzModule, NotificationsModule],
  controllers: [AdminNotificationsController],
})
export class AdminNotificationsModule {}
