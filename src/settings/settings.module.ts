import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { SettingsController, VapidController } from './settings.controller';
import { AuthzModule } from '../authz/authz.module';

@Module({
  imports: [AuthzModule],
  providers: [SettingsService],
  controllers: [SettingsController, VapidController],
})
export class SettingsModule {}
