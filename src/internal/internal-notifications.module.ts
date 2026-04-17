import { Module } from '@nestjs/common';
import { InternalNotificationsController } from './internal-notifications.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthzModule } from '../authz/authz.module';

@Module({
  imports: [AuthzModule, NotificationsModule],
  controllers: [InternalNotificationsController],
})
export class InternalNotificationsModule {}
