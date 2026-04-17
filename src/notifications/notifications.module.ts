import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { ChannelsModule } from '../channels/channels.module';
import { UserModule } from '../user/user.module';
import { AuthzModule } from '../authz/authz.module';

@Module({
  imports: [AuthzModule, ChannelsModule, UserModule],
  providers: [NotificationsService],
  controllers: [NotificationsController],
  exports: [NotificationsService],
})
export class NotificationsModule {}
