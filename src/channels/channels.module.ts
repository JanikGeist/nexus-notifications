import { Module } from '@nestjs/common';
import { CHANNEL_HANDLERS } from './channel.interface';
import { EmailChannelHandler } from './email/email.channel';
import { DiscordChannelHandler } from './discord/discord.channel';
import { BrowserChannelHandler } from './browser/browser.channel';
import { NtfyChannelHandler } from './ntfy/ntfy.channel';
import { ChannelDispatcherService } from './channel-dispatcher.service';
import { StreamModule } from '../stream/stream.module';

@Module({
  imports: [StreamModule],
  providers: [
    EmailChannelHandler,
    DiscordChannelHandler,
    BrowserChannelHandler,
    NtfyChannelHandler,
    {
      provide: CHANNEL_HANDLERS,
      useFactory: (
        email: EmailChannelHandler,
        discord: DiscordChannelHandler,
        browser: BrowserChannelHandler,
        ntfy: NtfyChannelHandler,
      ) => [email, discord, browser, ntfy],
      inject: [
        EmailChannelHandler,
        DiscordChannelHandler,
        BrowserChannelHandler,
        NtfyChannelHandler,
      ],
    },
    ChannelDispatcherService,
  ],
  exports: [ChannelDispatcherService, CHANNEL_HANDLERS],
})
export class ChannelsModule {}
