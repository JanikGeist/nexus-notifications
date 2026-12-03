import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";

export const MAX_RECIPIENT_USER_IDS = 100;

export class NotificationMessageDto {
  @IsString()
  @MaxLength(255)
  title!: string;

  @IsString()
  body!: string;
}

export class SendNotificationDto {
  @IsIn(["user", "role", "users"])
  recipientType!: "user" | "role" | "users";

  @IsOptional()
  @IsUUID()
  recipientUserId?: string;

  @IsOptional()
  @IsString()
  recipientRole?: string;

  /** At most `MAX_RECIPIENT_USER_IDS`; a bigger audience is a role. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RECIPIENT_USER_IDS)
  @IsUUID("4", { each: true })
  recipientUserIds?: string[];

  @IsArray()
  @ArrayMinSize(0)
  @IsString({ each: true })
  channels!: string[];

  @IsDefined()
  @ValidateNested()
  @Type(() => NotificationMessageDto)
  message!: NotificationMessageDto;

  /**
   * Optional per-channel styling, keyed by channel name.
   * Each ChannelHandler reads and interprets its own sub-object.
   * Examples:
   *   email:   { subject?: string; htmlBody: string }
   *   discord: { content?: string; embeds?: object[] }
   *   browser: { title?: string; body?: string; icon?: string }
   */
  @IsOptional()
  @IsObject()
  channelOverrides?: Record<string, Record<string, unknown>>;

  /**
   * Optional arbitrary data shown in the recipient's inbox.
   * Use this for anything the UI should display or act on — links,
   * action labels, entity references, etc. Stored separately from
   * channelOverrides, which is internal delivery config.
   */
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  ttlDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  contextKey?: string;

  @IsOptional()
  @IsObject()
  channelRateLimits?: Record<string, number | null>;
}
