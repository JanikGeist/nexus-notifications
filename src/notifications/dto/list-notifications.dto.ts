import { IsIn, IsInt, IsOptional, Min } from "class-validator";
import { Type } from "class-transformer";

export class ListNotificationsDto {
  @IsOptional()
  @IsIn(["all", "unread"])
  filter?: "all" | "unread" = "all";

  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number = 1;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  limit?: number = 20;
}
