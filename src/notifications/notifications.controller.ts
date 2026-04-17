import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ForwardedIdentityGuard } from '../authz/forwarded-identity.guard';
import { CurrentIdentity } from '../authz/identity.decorator';
import type { Identity } from '../authz/identity';
import { NotificationsService } from './notifications.service';
import { ListNotificationsDto } from './dto/list-notifications.dto';

@Controller()
@UseGuards(ForwardedIdentityGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(@CurrentIdentity() identity: Identity, @Query() dto: ListNotificationsDto) {
    return this.notifications.listForUser(identity.userId, dto);
  }

  @Patch(':id/read')
  async markRead(@Param('id') id: string, @CurrentIdentity() identity: Identity) {
    return this.notifications.markRead(id, identity.userId);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllRead(@CurrentIdentity() identity: Identity) {
    await this.notifications.markAllRead(identity.userId);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id') id: string, @CurrentIdentity() identity: Identity) {
    await this.notifications.softDelete(id, identity.userId);
  }
}
