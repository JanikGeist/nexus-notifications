import { BadRequestException, Injectable } from "@nestjs/common";
import {
  Prisma,
  type UserChannelSetting,
  type WebPushSubscription,
} from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { PushEndpointValidator } from "../channels/browser/push-endpoint.validator";

export interface UpsertChannelSettingDto {
  enabled: boolean;
  config?: Record<string, unknown>;
}

export interface RegisterPushDto {
  endpoint: string;
  p256dh: string;
  auth: string;
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pushEndpoints: PushEndpointValidator,
  ) {}

  async getChannelSettings(userId: string): Promise<UserChannelSetting[]> {
    return this.prisma.userChannelSetting.findMany({ where: { userId } });
  }

  async upsertChannelSetting(
    userId: string,
    channel: string,
    dto: UpsertChannelSettingDto,
  ): Promise<UserChannelSetting> {
    if (channel === "discord" && dto.config?.["webhookUrl"]) {
      const url = String(dto.config["webhookUrl"]);
      if (!url.startsWith("https://discord.com/api/webhooks/")) {
        throw new BadRequestException(
          "Discord webhook URL must start with https://discord.com/api/webhooks/",
        );
      }
    }

    if (channel === "ntfy" && dto.config?.["topic"]) {
      const topic = String(dto.config["topic"]);
      // ntfy topic rules: 1-64 chars, only [-_A-Za-z0-9]. Reject anything else
      // so it maps to a safe URL/topic segment.
      if (!/^[-_A-Za-z0-9]{1,64}$/.test(topic)) {
        throw new BadRequestException(
          'ntfy topic may only contain letters, numbers, "-" and "_" (max 64 chars)',
        );
      }
    }

    return this.prisma.userChannelSetting.upsert({
      where: { userId_channel: { userId, channel } },
      create: {
        userId,
        channel,
        enabled: dto.enabled,
        config: (dto.config as Prisma.InputJsonValue) ?? Prisma.DbNull,
      },
      update: {
        enabled: dto.enabled,
        config: dto.config
          ? (dto.config as Prisma.InputJsonValue)
          : Prisma.DbNull,
      },
    });
  }

  async registerPushSubscription(
    userId: string,
    dto: RegisterPushDto,
  ): Promise<WebPushSubscription> {
    const problem = await this.pushEndpoints.problem(dto.endpoint);
    if (problem) throw new BadRequestException(problem);

    return this.prisma.webPushSubscription.upsert({
      where: { userId_endpoint: { userId, endpoint: dto.endpoint } },
      create: {
        userId,
        endpoint: dto.endpoint,
        p256dh: dto.p256dh,
        auth: dto.auth,
      },
      update: { p256dh: dto.p256dh, auth: dto.auth },
    });
  }

  async removePushSubscription(
    userId: string,
    endpoint: string,
  ): Promise<void> {
    await this.prisma.webPushSubscription.deleteMany({
      where: { userId, endpoint },
    });
  }

  getVapidPublicKey(): string {
    return process.env["VAPID_PUBLIC_KEY"] ?? "";
  }
}
