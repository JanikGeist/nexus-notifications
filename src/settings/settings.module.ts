import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { ChannelsController, SettingsController, VapidController } from './settings.controller';
import { UnsubscribeController } from './unsubscribe.controller';
import { AuthzModule } from '../authz/authz.module';
import { ChannelsModule } from '../channels/channels.module';

@Module({
  imports: [AuthzModule, ChannelsModule],
  providers: [SettingsService],
  controllers: [SettingsController, VapidController, ChannelsController, UnsubscribeController],
})
export class SettingsModule {}
