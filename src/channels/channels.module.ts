import { Module } from '@nestjs/common';
import { CHANNEL_HANDLERS } from './channel.interface';
import { EmailChannelHandler } from './email/email.channel';
import { DiscordChannelHandler } from './discord/discord.channel';
import { BrowserChannelHandler } from './browser/browser.channel';
import { ChannelDispatcherService } from './channel-dispatcher.service';
import { StreamModule } from '../stream/stream.module';

@Module({
  imports: [StreamModule],
  providers: [
    EmailChannelHandler,
    DiscordChannelHandler,
    BrowserChannelHandler,
    {
      provide: CHANNEL_HANDLERS,
      useFactory: (
        email: EmailChannelHandler,
        discord: DiscordChannelHandler,
        browser: BrowserChannelHandler,
      ) => [email, discord, browser],
      inject: [EmailChannelHandler, DiscordChannelHandler, BrowserChannelHandler],
    },
    ChannelDispatcherService,
  ],
  exports: [ChannelDispatcherService, CHANNEL_HANDLERS],
})
export class ChannelsModule {}
