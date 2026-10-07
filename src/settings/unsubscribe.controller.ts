import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Res,
} from "@nestjs/common";
import type { Response } from "express";
import { EmailChannelHandler } from "../channels/email/email.channel";
import { SettingsService } from "./settings.service";

@Controller("unsubscribe")
export class UnsubscribeController {
  constructor(private readonly settings: SettingsService) {}

  @Get("email")
  async unsubscribeEmail(
    @Query("userId") userId: string,
    @Query("token") token: string,
    @Res() res: Response,
  ): Promise<void> {
    if (!userId || !token) throw new ForbiddenException("Missing parameters");

    const expected = EmailChannelHandler.buildToken(userId);
    if (token !== expected) throw new ForbiddenException("Invalid token");

    await this.settings.upsertChannelSetting(userId, "email", {
      enabled: false,
    });

    res.status(200).send(`
      <!DOCTYPE html><html><head><meta charset="UTF-8"/>
      <style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f4f4f7}
      .box{background:#fff;padding:40px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.08);text-align:center;max-width:400px}
      h2{margin:0 0 12px;color:#1a1a2e}p{color:#555;line-height:1.6;margin:0}</style></head>
      <body><div class="box"><h2>Unsubscribed</h2>
      <p>You will no longer receive email notifications from NexusOfConstructs.<br/>
      You can re-enable them at any time in your notification settings.</p></div></body></html>
    `);
  }
}
