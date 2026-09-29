import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { AuthzModule } from '@janikgeist/nexus-authz';
import { StreamModule } from './stream/stream.module';
import { ChannelsModule } from './channels/channels.module';
import { UserModule } from './user/user.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminNotificationsModule } from './admin/admin-notifications.module';
import { InternalNotificationsModule } from './internal/internal-notifications.module';
import { SettingsModule } from './settings/settings.module';
import { ExpiryModule } from './expiry/expiry.module';
import { HealthController } from './health/health.controller';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthzModule.forRoot({ serviceName: 'nexus-notifications' }),
    StreamModule,
    ChannelsModule,
    UserModule,
    SettingsModule,
    NotificationsModule,
    AdminNotificationsModule,
    InternalNotificationsModule,
    ExpiryModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
