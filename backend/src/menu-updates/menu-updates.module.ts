import { Module } from '@nestjs/common';
import { CpcaModule } from '../cpca/cpca.module';
import { RbacModule } from '../rbac/rbac.module';
import { MenuUpdatesController } from './menu-updates.controller';
import { MenuUpdatesService } from './menu-updates.service';

@Module({
  imports: [RbacModule, CpcaModule],
  controllers: [MenuUpdatesController],
  providers: [MenuUpdatesService],
})
export class MenuUpdatesModule {}
