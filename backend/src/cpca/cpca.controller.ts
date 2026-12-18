import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import {
  ExcludeRoles,
  RequirePermission,
} from '../rbac/require-permission.decorator';
import { RbacGuard } from '../rbac/rbac.guard';
import type { RbacUser } from '../rbac/rbac.types';
import { ROLE_COORDENACAO_CIPAVD } from '../rbac/role-access';
import { AddCpcaCaseCommentDto } from './dto/add-cpca-case-comment.dto';
import { CreateCpcaCaseCipavdThreadDto } from './dto/create-cpca-case-cipavd-thread.dto';
import {
  CreateCpcaCaseDto,
  LookupComplaintMilitaryDto,
} from './dto/create-cpca-case.dto';
import { FinalizeCpcaCaseCipavdThreadDto } from './dto/finalize-cpca-case-cipavd-thread.dto';
import { ReopenCpcaCaseCipavdThreadDto } from './dto/reopen-cpca-case-cipavd-thread.dto';
import { ResolveCpcaCaseCipavdThreadDto } from './dto/resolve-cpca-case-cipavd-thread.dto';
import { UpdateCpcaCaseCipavdThreadDto } from './dto/update-cpca-case-cipavd-thread.dto';
import { UpdateCpcaCaseDto } from './dto/update-cpca-case.dto';
import { CpcaService } from './cpca.service';

@Controller('cpca-cases')
@UseGuards(JwtAuthGuard, RbacGuard)
@ExcludeRoles(ROLE_COORDENACAO_CIPAVD)
export class CpcaController {
  constructor(private readonly cpca: CpcaService) {}

  // The CPCA dashboard also uses these OM options.
  @Get('locality-options')
  @ExcludeRoles()
  @RequirePermission('cpca_cases', 'view')
  localityOptions(@CurrentUser() user: RbacUser) {
    return this.cpca.localityOptions(user);
  }

  @Get()
  @RequirePermission('cpca_cases', 'view')
  list(
    @Query('scope') scope: string | undefined,
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('detailedViolenceType') detailedViolenceType: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('validationStatus') validationStatus: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('q') q: string | undefined,
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.list(
      {
        scope,
        localityId: omId ?? localityId,
        status,
        complaintType,
        detailedViolenceType,
        procedureType,
        validationStatus,
        incidentYear,
        reportedYear,
        q,
        page,
        pageSize,
      },
      user,
    );
  }

  @Get('stats')
  @ExcludeRoles()
  @RequirePermission('cpca_dashboard', 'view')
  stats(
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.stats({ localityId: omId ?? localityId, from, to }, user);
  }

  @Get('cipavd-pending-summary')
  @RequirePermission('cpca_cases', 'view')
  cipavdPendingSummary(
    @Query('scope') scope: string | undefined,
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('detailedViolenceType') detailedViolenceType: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('validationStatus') validationStatus: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.pendingSummary(
      {
        scope,
        localityId: omId ?? localityId,
        status,
        complaintType,
        detailedViolenceType,
        procedureType,
        validationStatus,
        incidentYear,
        reportedYear,
        q,
      },
      user,
    );
  }

  @Get('validation-summary')
  @RequirePermission('cpca_cases', 'view')
  validationSummary(
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('detailedViolenceType') detailedViolenceType: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.validationSummary(
      {
        localityId: omId ?? localityId,
        status,
        complaintType,
        detailedViolenceType,
        procedureType,
        incidentYear,
        reportedYear,
        q,
      },
      user,
    );
  }

  @Get('procedure-summary')
  @RequirePermission('cpca_cases', 'view')
  procedureSummary(
    @Query('scope') scope: string | undefined,
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('detailedViolenceType') detailedViolenceType: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('validationStatus') validationStatus: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('q') q: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.procedureSummary(
      {
        scope,
        localityId: omId ?? localityId,
        status,
        complaintType,
        detailedViolenceType,
        procedureType,
        validationStatus,
        incidentYear,
        reportedYear,
        q,
      },
      user,
    );
  }

  @Get('history')
  @RequirePermission('cpca_cases', 'view')
  history(
    @Query('omId') omId: string | undefined,
    @Query('localityId') localityId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('detailedViolenceType') detailedViolenceType: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('q') q: string | undefined,
    @Query('action') action: string | undefined,
    @Query('actor') actor: string | undefined,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.history(
      {
        localityId: omId ?? localityId,
        status,
        complaintType,
        detailedViolenceType,
        procedureType,
        incidentYear,
        reportedYear,
        q,
        action,
        actor,
        from,
        to,
        page,
        pageSize,
      },
      user,
    );
  }

  @Get('participant-stats')
  @RequirePermission('cpca_cases', 'view')
  participantStats(
    @CurrentUser() user: RbacUser,
    @Query('localityId') localityId: string | undefined,
    @Query('complaintType') complaintType: string | undefined,
    @Query('incidentYear') incidentYear: string | undefined,
    @Query('reportedYear') reportedYear: string | undefined,
    @Query('procedureType') procedureType: string | undefined,
    @Query('status') status: string | undefined,
  ) {
    return this.cpca.participantStats(user, undefined, {
      localityId,
      complaintType,
      incidentYear,
      reportedYear,
      procedureType,
      status,
    });
  }

  @Post('military-lookup')
  @RequirePermission('cpca_cases', 'view')
  lookupMilitary(
    @Body() dto: LookupComplaintMilitaryDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.lookupMilitary(dto.saram, user);
  }

  @Get(':id')
  @RequirePermission('cpca_cases', 'view')
  getById(@Param('id') id: string, @CurrentUser() user: RbacUser) {
    return this.cpca.getById(id, user);
  }

  @Post(':id/seen')
  @RequirePermission('cpca_cases', 'view')
  markSeen(@Param('id') id: string, @CurrentUser() user: RbacUser) {
    return this.cpca.markComplaintSeen(id, user);
  }

  @Post()
  @RequirePermission('cpca_cases', 'create')
  create(@Body() dto: CreateCpcaCaseDto, @CurrentUser() user: RbacUser) {
    return this.cpca.create(dto, user);
  }

  @Put(':id')
  @RequirePermission('cpca_cases', 'update')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCpcaCaseDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.update(id, dto, user);
  }

  @Post(':id/validate')
  @RequirePermission('cpca_cases', 'update')
  validate(@Param('id') id: string, @CurrentUser() user: RbacUser) {
    return this.cpca.validateComplaintCase(id, user);
  }

  @Delete(':id')
  @RequirePermission('cpca_cases', 'delete')
  remove(@Param('id') id: string, @CurrentUser() user: RbacUser) {
    return this.cpca.remove(id, user);
  }

  @Post(':id/cipavd-threads')
  @RequirePermission('cpca_cases', 'view')
  createCipavdThread(
    @Param('id') id: string,
    @Body() dto: CreateCpcaCaseCipavdThreadDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.createCipavdThread(id, dto, user);
  }

  @Put(':id/cipavd-threads/:threadId')
  @RequirePermission('cpca_cases', 'view')
  updateCipavdThread(
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Body() dto: UpdateCpcaCaseCipavdThreadDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.updateCipavdThread(id, threadId, dto, user);
  }

  @Delete(':id/cipavd-threads/:threadId')
  @RequirePermission('cpca_cases', 'view')
  removeCipavdThread(
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.removeCipavdThread(id, threadId, user);
  }

  @Post(':id/cipavd-threads/:threadId/resolve')
  @RequirePermission('cpca_cases', 'view')
  resolveCipavdThread(
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Body() dto: ResolveCpcaCaseCipavdThreadDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.resolveCipavdThread(id, threadId, dto, user);
  }

  @Post(':id/cipavd-threads/:threadId/reopen')
  @RequirePermission('cpca_cases', 'view')
  reopenCipavdThread(
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Body() dto: ReopenCpcaCaseCipavdThreadDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.reopenCipavdThread(id, threadId, dto, user);
  }

  @Post(':id/cipavd-threads/:threadId/finalize')
  @RequirePermission('cpca_cases', 'view')
  finalizeCipavdThread(
    @Param('id') id: string,
    @Param('threadId') threadId: string,
    @Body() dto: FinalizeCpcaCaseCipavdThreadDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.finalizeCipavdThread(id, threadId, dto, user);
  }

  @Get(':id/comments')
  @RequirePermission('cpca_cases', 'view')
  comments(@Param('id') id: string, @CurrentUser() user: RbacUser) {
    return this.cpca.listComments(id, user);
  }

  @Post(':id/comments')
  @RequirePermission('cpca_cases', 'comment')
  addComment(
    @Param('id') id: string,
    @Body() dto: AddCpcaCaseCommentDto,
    @CurrentUser() user: RbacUser,
  ) {
    return this.cpca.addComment(id, dto.text, user);
  }
}
