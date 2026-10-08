import { IsString, IsUrl, MaxLength } from "class-validator";

export class RegisterPushDto {
  @IsUrl({ protocols: ["https"], require_protocol: true })
  @MaxLength(512)
  endpoint!: string;

  @IsString()
  p256dh!: string;

  @IsString()
  auth!: string;
}
