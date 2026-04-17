import { IsBoolean, IsObject, IsOptional } from 'class-validator';

export class UpsertChannelSettingDto {
  @IsBoolean()
  enabled!: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}
