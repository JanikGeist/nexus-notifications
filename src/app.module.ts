import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { PrismaModule } from "./prisma/prisma.module";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "./prisma/prisma.service";
import { AuthzModule } from "@nexusofconstructs/authz";
import {
  MessagingModule,
  prismaIdempotencyStore,
} from "@nexusofconstructs/messaging";
import { StreamModule } from "./stream/stream.module";
import { ChannelsModule } from "./channels/channels.module";
import { UserModule } from "./user/user.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { AdminNotificationsModule } from "./admin/admin-notifications.module";
import { InternalNotificationsModule } from "./internal/internal-notifications.module";
import { SettingsModule } from "./settings/settings.module";
import { ExpiryModule } from "./expiry/expiry.module";
import { HealthController } from "./health/health.controller";
import { UserCleanupConsumer } from "./users/user-cleanup.consumer";

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    AuthzModule.forRoot({
      serviceName: "nexus-notifications",
      callsServices: true,
    }),
    MessagingModule.forRoot({
      serviceName: "notifications",
      idempotency: {
        inject: [PrismaService],
        useFactory: (prisma: PrismaService) =>
          prismaIdempotencyStore<Prisma.TransactionClient>(prisma),
      },
    }),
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
  providers: [UserCleanupConsumer],
})
export class AppModule {}
