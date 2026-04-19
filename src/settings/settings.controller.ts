import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ForwardedIdentityGuard } from '../authz/forwarded-identity.guard';
import { CurrentIdentity } from '../authz/identity.decorator';
import type { Identity } from '../authz/identity';
import { SettingsService } from './settings.service';
import { UpsertChannelSettingDto } from './dto/upsert-channel-setting.dto';
import { RegisterPushDto } from './dto/register-push.dto';
import { CHANNEL_HANDLERS, type ChannelHandler } from '../channels/channel.interface';

@Controller()
@UseGuards(ForwardedIdentityGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings')
  getSettings(@CurrentIdentity() identity: Identity) {
    return this.settings.getChannelSettings(identity.userId);
  }

  @Put('settings/:channel')
  upsertSetting(
    @Param('channel') channel: string,
    @Body() dto: UpsertChannelSettingDto,
    @CurrentIdentity() identity: Identity,
  ) {
    return this.settings.upsertChannelSetting(identity.userId, channel, dto);
  }

  @Post('push-subscription')
  registerPush(@Body() dto: RegisterPushDto, @CurrentIdentity() identity: Identity) {
    return this.settings.registerPushSubscription(identity.userId, dto);
  }

  @Delete('push-subscription')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removePush(
    @Body() dto: { endpoint: string },
    @CurrentIdentity() identity: Identity,
  ) {
    await this.settings.removePushSubscription(identity.userId, dto.endpoint);
  }
}

@Controller('vapid-public-key')
export class VapidController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  getVapidKey(): { publicKey: string } {
    return { publicKey: this.settings.getVapidPublicKey() };
  }
}

@Controller('channels')
export class ChannelsController {
  constructor(@Inject(CHANNEL_HANDLERS) private readonly handlers: ChannelHandler[]) {}

  @Get()
  list(): { channel: string; label: string; defaultRateLimitMinutes?: number }[] {
    return this.handlers.map((h) => ({
      channel: h.channel,
      label: h.label,
      ...(h.defaultRateLimitMinutes !== undefined ? { defaultRateLimitMinutes: h.defaultRateLimitMinutes } : {}),
    }));
  }
}
