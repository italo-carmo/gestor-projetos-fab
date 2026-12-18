import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { formatOmLabel } from '../common/om-label';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { throwError } from '../common/http-error';
import { sanitizeText } from '../common/sanitize';
import { parsePagination } from '../common/pagination';
import { MailService } from '../mail/mail.service';
import { buildCpcaApprovalDecisionEmail } from '../mail/templates/cpca-approval-decision-email';
import {
  canViewComplaintReports,
  hasAnyRole,
  hasPermission,
  ROLE_COMANDANTE_COMGEP,
  ROLE_COORDENACAO_CIPAVD,
  ROLE_TI,
} from '../rbac/role-access';
import type { RbacUser } from '../rbac/rbac.types';
import {
  getCpcaCaseInconsistencies,
  type CpcaCaseInconsistency,
} from './cpca-case-inconsistency';
import { FabLdapService } from '../ldap/fab-ldap.service';
import {
  rankParticipants,
  resolveParticipants,
  type Participant,
} from './complaint-participants';
import {
  inferComplaintType,
  parseComplaintViolenceTypeFilter,
  readComplaintViolenceTypes,
} from './complaint-violence-types';
import {
  CPCA_SELECTABLE_DETAILED_VIOLENCE_TYPES,
  CreateCpcaCaseDto,
} from './dto/create-cpca-case.dto';
import { UpdateCpcaCaseDto } from './dto/update-cpca-case.dto';
import {
  readComplaintVictims,
  resolveComplaintVictims,
} from './complaint-victims';
import {
  getComplaintReportStatus,
  getComplaintStatusFilter,
  CPCA_OPEN_STATUSES,
  isArchiveProcedureSituation,
  syncWorkflowStatusWithProcedureSituation,
} from './cpca-workflow';

const CPCA_STATUS_ORDER = ['INVESTIGATION', 'CONCLUDED'] as const;
const CPCA_PROCEDURE_ORDER = [
  'NOT_DEFINED',
  'PATD',
  'APF',
  'SINDICANCIA',
  'PAD',
  'IPM',
  'BOLETIM_OCORRENCIA',
  'INQUERITO_CIVIL',
  'NAO_HOUVE',
  'INQUERITO_POLICIAL_COMUM',
  'NOTICIA_FATO',
  'CONSELHO_DISCIPLINA',
  'CONSELHO_JUSTIFICACAO',
] as const;
const CPCA_OPENED_PROCEDURE_SET = new Set<string>(
  CPCA_PROCEDURE_ORDER.filter(
    (procedureType) =>
      procedureType !== 'NOT_DEFINED' && procedureType !== 'NAO_HOUVE',
  ),
);
const CPCA_COMPLAINT_TYPE_ORDER = ['MORAL', 'SEXUAL'] as const;
const CPCA_SELECTABLE_DETAILED_VIOLENCE_TYPE_SET = new Set<string>(
  CPCA_SELECTABLE_DETAILED_VIOLENCE_TYPES,
);
const CPCA_OPEN_STATUS_SET = new Set<string>([
  'RECEIVED',
  'PROTECTION_MEASURES',
  'PRELIMINARY_ANALYSIS',
  'PROCEDURE_DEFINED',
  'INVESTIGATION',
]);
const CPCA_TRIAGE_STATUS_SET = new Set<string>([
  'RECEIVED',
  'PROTECTION_MEASURES',
  'PRELIMINARY_ANALYSIS',
]);
// The fourth workflow step (Acompanhamento) uses this legacy status name.
const CPCA_FOLLOW_UP_STATUS = 'INVESTIGATION';
const CIPAVD_MANAGEMENT_ROLES = [
  ROLE_COORDENACAO_CIPAVD,
  ROLE_COMANDANTE_COMGEP,
  ROLE_TI,
] as const;
const CPCA_VALIDATION_ROLES = [ROLE_COMANDANTE_COMGEP, ROLE_TI] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ComplaintWorkflowScope = 'CPCA' | 'SMIF';

export type ComplaintWorkflowContext = {
  workflowScope: ComplaintWorkflowScope;
  resource: 'cpca_cases' | 'smif_complaints';
  caseNumberPrefix: 'CPCA' | 'SMIF';
};

export type ComplaintListFilters = {
  scope?: string;
  localityId?: string;
  status?: string;
  complaintType?: string;
  detailedViolenceType?: string;
  procedureType?: string;
  validationStatus?: string;
  incidentYear?: string;
  reportedYear?: string;
  q?: string;
  page?: string;
  pageSize?: string;
};

export type ComplaintParticipantStatsFilters = Pick<
  ComplaintListFilters,
  | 'localityId'
  | 'complaintType'
  | 'incidentYear'
  | 'reportedYear'
  | 'procedureType'
  | 'status'
>;

type ComplaintHistoryFilters = ComplaintListFilters & {
  action?: string;
  actor?: string;
  from?: string;
  to?: string;
};

type ScopeConstraints = {
  localityId?: string;
  userId?: string;
  odgsaRoleIds?: string[];
  cpcaCommissionScope?: boolean;
};

type ComplaintHistoryChange = {
  field: string;
  label: string;
  previous?: unknown;
  next?: unknown;
  type?: 'inserted' | 'modified' | 'removed';
};

export type CpcaAiContextReference = {
  id: string;
  label: string;
  description?: string;
  href: string;
};

export type CpcaAiContextCase = {
  caseId: string;
  caseNumber: string;
  omId: string | null;
  omLabel: string;
  status: string;
  complaintType: string;
  detailedViolenceType: string;
  detailedViolenceTypes: string[];
  procedureType: string;
  procedureCurrentSituation: string;
  reportedAt: string | null;
  incidentDate: string | null;
  openDays: number;
  retaliationRisk: boolean;
  link: string;
  inconsistencyCodes: string[];
  inconsistencies: Array<{
    code: string;
    badgeLabel: string;
    headline: string;
    summary: string;
    referenceTitle: string;
    tone: 'warning' | 'info';
  }>;
};

export type CpcaAiContext = {
  generatedAt: string;
  summary: {
    totalCases: number;
    openCases: number;
    concludedCases: number;
    archivedCases: number;
    moralCases: number;
    sexualCases: number;
    inconsistentCases: number;
  };
  topStatus: Array<{ status: string; count: number }>;
  topProcedures: Array<{ procedureType: string; count: number }>;
  topOms: Array<{ omId: string; omLabel: string; count: number }>;
  recentCases: CpcaAiContextCase[];
  matchedCases: CpcaAiContextCase[];
  criticalCases: CpcaAiContextCase[];
  inconsistentCases: CpcaAiContextCase[];
  inconsistencySummary: Array<{
    code: string;
    badgeLabel: string;
    headline: string;
    tone: 'warning' | 'info';
    count: number;
  }>;
  normativeReferences: Array<{
    code: string;
    referenceTitle: string;
    referenceBody: string;
  }>;
  references: CpcaAiContextReference[];
};

export const CPCA_WORKFLOW_CONTEXT: ComplaintWorkflowContext = {
  workflowScope: 'CPCA',
  resource: 'cpca_cases',
  caseNumberPrefix: 'CPCA',
};

export const SMIF_WORKFLOW_CONTEXT: ComplaintWorkflowContext = {
  workflowScope: 'SMIF',
  resource: 'smif_complaints',
  caseNumberPrefix: 'SMIF',
};

const COMPLAINT_HISTORY_FIELD_LABELS: Record<string, string> = {
  caseNumber: 'Número do caso',
  omId: 'OM',
  complaintType: 'Tipo',
  notifierType: 'Tipo de noticiante',
  status: 'Status',
  processOpened: 'Abriu processo apuratório',
  processNotOpenedReason: 'Justificativa para não abertura de processo',
  procedureType: 'Procedimento administrativo',
  procedureCurrentSituation: 'Resultado',
  reportedAt: 'Data de recebimento',
  incidentDate: 'Data do fato',
  aggressorRank: 'Posto/graduação do agressor',
  aggressorGender: 'Gênero do agressor',
  aggressorAgeRange: 'Faixa etária do agressor',
  victimRank: 'Posto/graduação da vítima',
  victims: 'Vítimas e características das ocorrências',
  victimGender: 'Gênero da vítima',
  victimAgeRange: 'Faixa etária da vítima',
  victimIsNotifier: 'Noticiante é a vítima',
  notifierRank: 'Posto/graduação do noticiante',
  notifierGender: 'Gênero do noticiante',
  notifierAgeRange: 'Faixa etária do noticiante',
  detailedViolenceType: 'Natureza do Relato',
  harassmentContext: 'Contexto',
  occurrenceLocation: 'Local de ocorrência',
  incidentFrequency: 'Frequência',
  hierarchicalFunctionalRelation: 'Relação hierárquica/funcional',
  occurrenceForms: 'Forma de ocorrência',
  administrativeProcedure: 'Procedimento administrativo informado',
  retaliationReported: 'Retaliação reportada',
  retaliationAgainst: 'Retaliação contra',
  evidenceCount: 'Quantidade de evidências',
  evidenceSummary: 'Resumo do fato',
  confidentialityTermSigned: 'Termo de confidencialidade',
  confidentialityHandlingNotes: 'Notas de confidencialidade',
  cpcaMembersExcludedFromInquiry: 'Membros da CPCA afastados da apuração',
  immediateProtectionMeasures: 'Medidas imediatas de proteção',
  privateSupportActions: 'Ações reservadas de suporte',
  psychologicalSupportProvided: 'Apoio psicológico',
  medicalSupportProvided: 'Apoio médico',
  socialSupportProvided: 'Apoio social',
  legalSupportProvided: 'Apoio jurídico',
  contactRestrictionApplied: 'Restrição de contato',
  preliminaryAnalysis: 'Análise preliminar',
  preliminaryReportGenerated: 'Relatório preliminar gerado',
  preliminaryReportDate: 'Data do relatório preliminar',
  procedureReference: 'Referência do procedimento',
  procedureStartDate: 'Data de início do procedimento',
  procedureEndDate: 'Data de término do procedimento',
  subsequentProcedureOpened: 'Abriu novo procedimento ao final da Sindicância',
  subsequentProcedureNotOpenedReason:
    'Justificativa para não abertura de novo procedimento',
  subsequentProcedureType: 'Novo procedimento administrativo',
  subsequentProcedureStatus: 'Status do novo procedimento',
  subsequentProcedureReference: 'Referência do novo procedimento',
  subsequentProcedureCurrentSituation: 'Resultado do novo procedimento',
  subsequentProcedureStartDate: 'Data de início do novo procedimento',
  subsequentProcedureEndDate: 'Data de conclusão do novo procedimento',
  procedureNotes: 'Notas do procedimento',
  womenLedHandlingPrioritized: 'Tratamento por mulheres priorizado',
  victimAccusedSeparationEvaluated: 'Separação vítima/acusado avaliada',
  victimAccusedSeparationApplied: 'Separação vítima/acusado aplicada',
  accusedDefenseEnsured: 'Defesa do acusado assegurada',
  outcomeSummary: 'Resumo do desfecho',
  archiveReason: 'Motivo de arquivamento',
  archivedAt: 'Data de arquivamento',
  notifierFeedbackSummary: 'Retorno ao noticiante',
  victimFeedbackSummary: 'Retorno à vítima',
  notifierFeedbackDate: 'Data do retorno ao noticiante',
  victimFeedbackDate: 'Data do retorno à vítima',
  victimInformedOfOutcome: 'Vítima informada do resultado',
  accusedInformedOfOutcome: 'Acusado informado do resultado',
  retaliationRisk: 'Risco de retaliação',
  retaliationNotes: 'Notas sobre retaliação',
  outsourcedAccused: 'Acusado terceirizado',
  contractorReferralDate: 'Data de encaminhamento terceirizado',
  contractorFollowUpNotes: 'Acompanhamento terceirizado',
};

const COMPLAINT_HISTORY_CREATE_FIELDS = [
  'caseNumber',
  'omId',
  'complaintType',
  'status',
  'processOpened',
  'procedureType',
  'detailedViolenceType',
  'reportedAt',
] as const;

const COMPLAINT_HISTORY_EXCLUDED_ACTION_PREFIXES = [
  'cpca_commission_',
  'cpca_president_',
] as const;

@Injectable()
export class CpcaService {
  private readonly logger = new Logger(CpcaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional()
    private readonly fabLdap?: FabLdapService,
    @Optional() private readonly mail?: MailService,
  ) {}

  async lookupMilitary(
    saram: string,
    user: RbacUser | undefined,
    context = CPCA_WORKFLOW_CONTEXT,
  ) {
    if (
      user?.executiveHidePii ||
      !['create', 'update'].some((action) =>
        hasPermission(user, context.resource, action),
      )
    ) {
      throwError('RBAC_FORBIDDEN');
    }
    if (!this.fabLdap)
      throwError('VALIDATION_ERROR', { reason: 'LDAP_UNREACHABLE' });
    const profile = await this.fabLdap.lookupBySaram(saram);
    const fullName = profile?.name?.trim().replace(/\s+/g, ' ');
    if (!fullName || profile?.numeroOrdem !== saram) {
      throwError('VALIDATION_ERROR', { reason: 'SARAM_NOT_FOUND' });
    }
    return { identifier: saram, fullName };
  }

  async participantStats(
    user: RbacUser,
    context = CPCA_WORKFLOW_CONTEXT,
    filters: ComplaintParticipantStatsFilters = {},
  ) {
    const report = await this.buildReportListWhere(
      { ...filters, scope: 'ALL' },
      user,
      context,
    );
    if (user.executiveHidePii) {
      const counts = await this.prisma.complaintParticipant.groupBy({
        by: ['role', 'kind', 'identifier'],
        where: { report },
        _count: { _all: true },
      });
      const distribution = new Map<
        string,
        { role: Participant['role']; reports: number; people: number }
      >();
      for (const { role, _count } of counts) {
        const key = role + _count._all;
        const bucket = distribution.get(key) ?? {
          role,
          reports: _count._all,
          people: 0,
        };
        bucket.people++;
        distribution.set(key, bucket);
      }
      return {
        distribution: [...distribution.values()].sort(
          (a, b) => b.reports - a.reports,
        ),
      };
    }
    const rows = await this.prisma.complaintParticipant.findMany({
      where: { report },
      orderBy: [
        { report: { reportedAt: 'desc' } },
        { caseId: 'asc' },
        { slot: 'asc' },
      ],
      include: {
        report: {
          select: {
            id: true,
            caseNumber: true,
            workflowScope: true,
            om: { select: { code: true, name: true } },
            locality: { select: { code: true, name: true } },
            complaintType: true,
            incidentDate: true,
            reportedAt: true,
            procedureType: true,
            status: true,
            procedureCurrentSituation: true,
          },
        },
      },
    });
    const items = rankParticipants(rows).map(({ cases, ...person }) => ({
      ...person,
      cases: cases.map((item) => ({
        id: item.id,
        caseNumber: item.caseNumber,
        workflowScope: item.workflowScope,
        om: item.om ?? item.locality,
        complaintType: item.complaintType,
        incidentYear: item.incidentDate?.getUTCFullYear() ?? null,
        reportedYear: item.reportedAt.getUTCFullYear(),
        procedureType: item.procedureType,
        status: getComplaintReportStatus(item),
      })),
    }));
    return { items };
  }

  async localityOptions(
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const constraints = this.getScopeConstraints(user, context);
    const allowedLocalityIds = this.resolveAllowedLocalityIdsFromScope(
      constraints,
      await this.resolveCpcaScopedLocalityIds(constraints, context),
      context,
    );
    if (allowedLocalityIds && allowedLocalityIds.length === 0) {
      return { items: [] };
    }
    const items = await this.prisma.om.findMany({
      where: {
        ...(allowedLocalityIds ? { id: { in: allowedLocalityIds } } : {}),
      },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
    });
    return { items };
  }

  async list(
    filters: ComplaintListFilters,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const where = await this.buildReportListWhere(
      filters,
      user,
      workflowContext,
    );
    const { page, pageSize, skip, take } = parsePagination(
      filters.page,
      filters.pageSize,
    );

    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const threadModel = (this.prisma as any).cpcComplaintCipavdThread;

    const [items, total] = await this.prisma.$transaction([
      complaintModel.findMany({
        where,
        orderBy: [
          { reportedAt: 'desc' },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        include: {
          om: { select: { id: true, code: true, name: true } },
          locality: { select: { id: true, code: true, name: true } },
          comments: {
            select: { createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        skip,
        take,
      }),
      complaintModel.count({ where }),
    ]);

    const complaintCaseIds = (items ?? [])
      .map((item: any) => String(item?.id ?? '').trim())
      .filter(Boolean);
    const cipavdThreads = complaintCaseIds.length
      ? await threadModel.findMany({
          where: { complaintCaseId: { in: complaintCaseIds } },
          select: {
            complaintCaseId: true,
            type: true,
            status: true,
            resolvedAt: true,
            lastMessageAt: true,
          },
        })
      : [];
    const shouldTrackViewerNotifications =
      this.shouldTrackComplaintViewerNotifications(user);
    const readRows =
      shouldTrackViewerNotifications && complaintCaseIds.length
        ? await (this.prisma as any).cpcComplaintCaseRead.findMany({
            where: {
              userId: String(user?.id ?? ''),
              complaintCaseId: { in: complaintCaseIds },
            },
            select: { complaintCaseId: true, seenAt: true },
          })
        : [];
    const seenAtByCaseId = new Map<string, Date | null>(
      (readRows ?? []).map((row: any) => [
        String(row?.complaintCaseId ?? ''),
        row?.seenAt ?? null,
      ]),
    );
    const cipavdThreadsByCaseId =
      this.groupCipavdThreadsByCaseId(cipavdThreads);
    const cipavdSummaryByCaseId =
      this.buildCipavdSummaryByCaseId(cipavdThreads);

    return {
      items: (items ?? []).map((item: any) => {
        const caseId = String(item?.id ?? '');
        const serialized = this.serializeComplaint(item, user);
        const cipavdCommentsSummary =
          cipavdSummaryByCaseId.get(caseId) ?? this.buildEmptyCipavdSummary();
        const viewerNotification = shouldTrackViewerNotifications
          ? this.buildComplaintViewerNotification(
              item,
              cipavdThreadsByCaseId.get(caseId) ?? [],
              seenAtByCaseId.get(caseId) ?? null,
            )
          : null;
        const inconsistencies =
          serialized.workflowScope === 'CPCA'
            ? getCpcaCaseInconsistencies(serialized)
            : [];

        return {
          ...serialized,
          lastCommentAt: this.resolveLatestIsoDate(
            item.comments?.[0]?.createdAt ?? null,
            cipavdCommentsSummary.lastActivityAt,
          ),
          comments: undefined,
          cipavdCommentsSummary,
          inconsistencies,
          viewerNotification,
          isNewForViewer: Boolean(viewerNotification?.isNew),
        };
      }),
      page,
      pageSize,
      total,
    };
  }

  async history(
    filters: ComplaintHistoryFilters,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const constraints = this.getScopeConstraints(user, workflowContext);
    const scopedLocalityIds = await this.resolveCpcaScopedLocalityIds(
      constraints,
      workflowContext,
    );
    const allowedLocalityIds = this.resolveAllowedLocalityIdsFromScope(
      constraints,
      scopedLocalityIds,
      workflowContext,
    );
    const requestedLocalityId = String(filters.localityId ?? '').trim();

    if (allowedLocalityIds && allowedLocalityIds.length === 0) {
      const { page, pageSize } = parsePagination(
        filters.page,
        filters.pageSize,
      );
      return { items: [], page, pageSize, total: 0 };
    }

    if (
      requestedLocalityId &&
      allowedLocalityIds &&
      !allowedLocalityIds.includes(requestedLocalityId)
    ) {
      const { page, pageSize } = parsePagination(
        filters.page,
        filters.pageSize,
      );
      return { items: [], page, pageSize, total: 0 };
    }

    const { page, pageSize, skip, take } = parsePagination(
      filters.page,
      filters.pageSize,
    );
    const action = String(filters.action ?? '').trim();
    const actor = String(filters.actor ?? '').trim();
    const q = String(filters.q ?? '').trim();
    const from = this.parseDateValue(filters.from ?? null);
    const to = this.parseDateValue(filters.to ?? null);
    const omExpression = Prisma.sql`COALESCE(c."omId", c."localityId", al."diffJson"->>'omId', al."diffJson"->>'localityId')`;
    const caseNumberExpression = Prisma.sql`COALESCE(c."caseNumber", al."diffJson"->>'caseNumber', al."diffJson"->>'caseId', al."entityId")`;
    const violenceTypeExpression = Prisma.sql`CASE WHEN c."id" IS NOT NULL THEN c."detailedViolenceType" ELSE al."diffJson"->>'detailedViolenceType' END`;
    const violenceTypesExpression = Prisma.sql`COALESCE(to_jsonb(c."detailedViolenceTypes"), al."diffJson"->'detailedViolenceTypes')`;
    const whereClauses: Prisma.Sql[] = [
      Prisma.sql`al."resource" = ${workflowContext.resource}`,
      Prisma.sql`COALESCE(c."workflowScope"::text, al."diffJson"->>'workflowScope', ${workflowContext.workflowScope}) = ${workflowContext.workflowScope}`,
    ];

    for (const prefix of COMPLAINT_HISTORY_EXCLUDED_ACTION_PREFIXES) {
      whereClauses.push(Prisma.sql`al."action" NOT LIKE ${`${prefix}%`}`);
    }

    if (allowedLocalityIds) {
      whereClauses.push(
        Prisma.sql`${omExpression} IN (${Prisma.join(allowedLocalityIds)})`,
      );
    }
    if (requestedLocalityId) {
      whereClauses.push(Prisma.sql`${omExpression} = ${requestedLocalityId}`);
    }
    if (filters.status) {
      const statusExpression = Prisma.sql`CASE WHEN
        COALESCE(c."status"::text, al."diffJson"->>'status') IN ('CONCLUDED', 'ARCHIVED')
        OR COALESCE(c."procedureCurrentSituation", al."diffJson"->>'procedureCurrentSituation') IN ('ARQUIVADO_PELA_JUSTICA', 'ARQUIVADO_PELA_ADMINISTRACAO')
        THEN 'CONCLUDED' ELSE 'INVESTIGATION' END`;
      whereClauses.push(
        Prisma.sql`${statusExpression} = ${getComplaintReportStatus({ status: filters.status })}`,
      );
    }
    if (filters.complaintType) {
      whereClauses.push(
        Prisma.sql`COALESCE(c."complaintType"::text, al."diffJson"->>'complaintType') = ${filters.complaintType}`,
      );
    }
    const violenceTypes = parseComplaintViolenceTypeFilter(
      filters.detailedViolenceType,
    );
    if (violenceTypes.length) {
      const types = Prisma.join(violenceTypes);
      whereClauses.push(
        Prisma.sql`(
          ${violenceTypeExpression} IN (${types})
          OR ${violenceTypesExpression} ?| ARRAY[${types}]::text[]
        )`,
      );
    }
    if (filters.procedureType) {
      whereClauses.push(
        Prisma.sql`COALESCE(c."procedureType"::text, al."diffJson"->>'procedureType') = ${filters.procedureType}`,
      );
    }
    const incidentDate = this.parseComplaintYearRange(filters, 'incidentYear');
    const reportedAt = this.parseComplaintYearRange(filters, 'reportedYear');
    if (incidentDate) {
      whereClauses.push(
        Prisma.sql`c."incidentDate" >= ${incidentDate.gte} AND c."incidentDate" < ${incidentDate.lt}`,
      );
    }
    if (reportedAt) {
      whereClauses.push(
        Prisma.sql`c."reportedAt" >= ${reportedAt.gte} AND c."reportedAt" < ${reportedAt.lt}`,
      );
    }
    if (q) {
      whereClauses.push(Prisma.sql`${caseNumberExpression} ILIKE ${`%${q}%`}`);
    }
    if (action) {
      whereClauses.push(Prisma.sql`al."action" = ${action}`);
    }
    if (actor) {
      whereClauses.push(
        Prisma.sql`(u."name" ILIKE ${`%${actor}%`} OR u."email" ILIKE ${`%${actor}%`})`,
      );
    }
    if (from) {
      whereClauses.push(Prisma.sql`al."createdAt" >= ${from}`);
    }
    if (to) {
      whereClauses.push(Prisma.sql`al."createdAt" <= ${to}`);
    }

    const whereSql = Prisma.sql`WHERE ${Prisma.join(whereClauses, ' AND ')}`;
    const paginationSql =
      take === undefined
        ? Prisma.empty
        : Prisma.sql`LIMIT ${take} OFFSET ${skip}`;

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        action: string;
        entityId: string | null;
        diffJson: Prisma.JsonValue | null;
        createdAt: Date;
        userId: string | null;
        userName: string | null;
        userEmail: string | null;
        caseId: string | null;
        caseNumber: string | null;
        omId: string | null;
        omCode: string | null;
        omName: string | null;
        status: string | null;
        complaintType: string | null;
        detailedViolenceType: string | null;
        detailedViolenceTypes: Prisma.JsonValue | null;
        procedureType: string | null;
      }>
    >(Prisma.sql`
      SELECT
        al."id" AS "id",
        al."action" AS "action",
        al."entityId" AS "entityId",
        al."diffJson" AS "diffJson",
        al."createdAt" AS "createdAt",
        u."id" AS "userId",
        u."name" AS "userName",
        u."email" AS "userEmail",
        c."id" AS "caseId",
        ${caseNumberExpression} AS "caseNumber",
        ${omExpression} AS "omId",
        om."code" AS "omCode",
        om."name" AS "omName",
        COALESCE(c."status"::text, al."diffJson"->>'status') AS "status",
        COALESCE(c."complaintType"::text, al."diffJson"->>'complaintType') AS "complaintType",
        ${violenceTypeExpression} AS "detailedViolenceType",
        ${violenceTypesExpression} AS "detailedViolenceTypes",
        COALESCE(c."procedureType"::text, al."diffJson"->>'procedureType') AS "procedureType"
      FROM "AuditLog" al
      LEFT JOIN "User" u
        ON u."id" = al."userId"
      LEFT JOIN "CpcComplaintCase" c
        ON c."id" = al."entityId"
      LEFT JOIN "Om" om
        ON om."id" = ${omExpression}
      ${whereSql}
      ORDER BY al."createdAt" DESC
      ${paginationSql}
    `);

    const totalRows = await this.prisma.$queryRaw<Array<{ total: number }>>(
      Prisma.sql`
        SELECT COUNT(*)::int AS "total"
        FROM "AuditLog" al
        LEFT JOIN "User" u
          ON u."id" = al."userId"
        LEFT JOIN "CpcComplaintCase" c
          ON c."id" = al."entityId"
        ${whereSql}
      `,
    );

    return {
      items: rows.map((row) => this.serializeComplaintHistoryEntry(row)),
      page,
      pageSize,
      total: Number(totalRows[0]?.total ?? 0),
    };
  }

  async pendingSummary(
    filters: ComplaintListFilters,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const where = await this.buildReportListWhere(
      filters,
      user,
      workflowContext,
    );
    const threadModel = (this.prisma as any).cpcComplaintCipavdThread;
    const canReviewResolvedPendencies = this.isCipavdManagementUser(user);
    const detailsLimit = 200;

    const [
      openPendingCount,
      resolvedPendingCount,
      openThreads,
      resolvedThreads,
    ] = await Promise.all([
      threadModel.count({
        where: {
          type: 'PENDENCY',
          status: 'OPEN',
          complaintCase: where,
        },
      }),
      canReviewResolvedPendencies
        ? threadModel.count({
            where: {
              type: 'PENDENCY',
              status: 'RESOLVED',
              complaintCase: where,
            },
          })
        : Promise.resolve(0),
      threadModel.findMany({
        where: {
          type: 'PENDENCY',
          status: 'OPEN',
          complaintCase: where,
        },
        include: {
          complaintCase: {
            select: {
              id: true,
              caseNumber: true,
              status: true,
              procedureType: true,
              reportedAt: true,
              workflowScope: true,
              om: { select: { id: true, code: true, name: true } },
              locality: { select: { id: true, code: true, name: true } },
            },
          },
          messages: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: {
              createdBy: { select: { id: true, name: true, email: true } },
            },
          },
        },
        orderBy: { lastMessageAt: 'desc' },
        take: detailsLimit,
      }),
      canReviewResolvedPendencies
        ? threadModel.findMany({
            where: {
              type: 'PENDENCY',
              status: 'RESOLVED',
              complaintCase: where,
            },
            include: {
              complaintCase: {
                select: {
                  id: true,
                  caseNumber: true,
                  status: true,
                  procedureType: true,
                  reportedAt: true,
                  workflowScope: true,
                  om: { select: { id: true, code: true, name: true } },
                  locality: { select: { id: true, code: true, name: true } },
                },
              },
              messages: {
                orderBy: { createdAt: 'desc' },
                take: 1,
                include: {
                  createdBy: {
                    select: { id: true, name: true, email: true },
                  },
                },
              },
            },
            orderBy: { lastMessageAt: 'desc' },
            take: detailsLimit,
          })
        : Promise.resolve([]),
    ]);

    return {
      summary: {
        openPendingCount: Number(openPendingCount ?? 0),
        resolvedPendingCount: canReviewResolvedPendencies
          ? Number(resolvedPendingCount ?? 0)
          : 0,
        totalPendingCount:
          Number(openPendingCount ?? 0) +
          (canReviewResolvedPendencies ? Number(resolvedPendingCount ?? 0) : 0),
      },
      openItems: (openThreads ?? []).map((item: any) =>
        this.serializePendingSummaryItem(item),
      ),
      resolvedItems: canReviewResolvedPendencies
        ? (resolvedThreads ?? []).map((item: any) =>
            this.serializePendingSummaryItem(item),
          )
        : [],
    };
  }

  async validationSummary(
    filters: ComplaintListFilters,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    if (workflowContext.workflowScope !== 'CPCA') {
      return {
        summary: {
          pendingValidationCount: 0,
          validatedCount: 0,
          totalCount: 0,
        },
        pendingItems: [],
      };
    }
    this.assertCanValidateComplaint(user);
    const where = await this.buildComplaintWhere(
      { ...filters, validationStatus: undefined },
      user,
      workflowContext,
    );
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const detailsLimit = 200;

    const [pendingValidationCount, validatedCount, totalCount, pendingItems] =
      await Promise.all([
        complaintModel.count({
          where: { ...where, validatedAt: null },
        }),
        complaintModel.count({
          where: { ...where, validatedAt: { not: null } },
        }),
        complaintModel.count({ where }),
        complaintModel.findMany({
          where: { ...where, validatedAt: null },
          orderBy: [{ updatedAt: 'desc' }, { reportedAt: 'desc' }],
          include: {
            om: { select: { id: true, code: true, name: true } },
            locality: { select: { id: true, code: true, name: true } },
          },
          take: detailsLimit,
        }),
      ]);

    return {
      summary: {
        pendingValidationCount: Number(pendingValidationCount ?? 0),
        validatedCount: Number(validatedCount ?? 0),
        totalCount: Number(totalCount ?? 0),
      },
      pendingItems: (pendingItems ?? []).map((item: any) => {
        const serialized = this.serializeComplaint(item, user);
        return {
          id: serialized.id,
          caseNumber: serialized.caseNumber,
          status: serialized.status,
          procedureType: serialized.procedureType,
          complaintType: serialized.complaintType,
          detailedViolenceType: serialized.detailedViolenceType,
          detailedViolenceTypes: serialized.detailedViolenceTypes,
          reportedAt: serialized.reportedAt,
          updatedAt: serialized.updatedAt,
          localityId: serialized.localityId,
          locality: serialized.locality,
          validation: serialized.validation,
        };
      }),
    };
  }

  async procedureSummary(
    filters: ComplaintListFilters,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const where = await this.buildReportListWhere(
      filters,
      user,
      workflowContext,
    );
    const procedureWhere = {
      AND: [
        where,
        {
          processOpened: true,
          procedureType: { notIn: ['NOT_DEFINED', 'NAO_HOUVE'] },
        },
      ],
    };
    const complaintModel = (this.prisma as any).cpcComplaintCase;

    const [procedureCaseCount, items] = await Promise.all([
      complaintModel.count({ where: procedureWhere }),
      complaintModel.findMany({
        where: procedureWhere,
        orderBy: [{ reportedAt: 'desc' }, { createdAt: 'desc' }],
        select: {
          id: true,
          caseNumber: true,
          workflowScope: true,
          complaintType: true,
          detailedViolenceType: true,
          detailedViolenceTypes: true,
          status: true,
          processOpened: true,
          procedureType: true,
          procedureCurrentSituation: true,
          subsequentProcedureOpened: true,
          subsequentProcedureType: true,
          subsequentProcedureStatus: true,
          subsequentProcedureReference: true,
          subsequentProcedureCurrentSituation: true,
          subsequentProcedureStartDate: true,
          subsequentProcedureEndDate: true,
          reportedAt: true,
          updatedAt: true,
          omId: true,
          localityId: true,
          om: { select: { id: true, code: true, name: true } },
          locality: { select: { id: true, code: true, name: true } },
        },
      }),
    ]);

    return {
      summary: {
        procedureCaseCount: Number(procedureCaseCount ?? 0),
      },
      items: (items ?? []).map((item: any) =>
        this.serializeComplaint(item, user),
      ),
    };
  }

  async stats(
    filters: {
      localityId?: string;
      from?: string;
      to?: string;
    },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const constraints = this.getScopeConstraints(user, workflowContext);
    const cpcaScopedLocalityIds = await this.resolveCpcaScopedLocalityIds(
      constraints,
      workflowContext,
    );
    const where: any = {
      workflowScope: workflowContext.workflowScope,
    };
    const andConditions: any[] = [];

    if (filters.localityId) {
      where.omId = filters.localityId;
    }
    if (this.hasRestrictedLocalityScope(constraints)) {
      if (workflowContext.workflowScope === 'CPCA') {
        const allowedLocalityIds = cpcaScopedLocalityIds ?? [];
        if (
          filters.localityId &&
          !allowedLocalityIds.includes(filters.localityId)
        ) {
          where.omId = '__none__';
        } else {
          where.omId = filters.localityId
            ? filters.localityId
            : allowedLocalityIds.length
              ? { in: allowedLocalityIds }
              : '__none__';
        }
      } else if (
        filters.localityId &&
        constraints.localityId !== filters.localityId
      ) {
        where.omId = '__none__';
      } else {
        where.omId = constraints.localityId;
      }
    }
    if (andConditions.length === 1) {
      Object.assign(where, andConditions[0]);
    } else if (andConditions.length > 1) {
      where.AND = andConditions;
    }

    const fromDate = this.parseDateBoundary(filters.from, 'from', false);
    const toDate = this.parseDateBoundary(filters.to, 'to', true);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throwError('VALIDATION_ERROR', {
        field: 'from',
        reason: 'INVALID_DATE_RANGE',
      });
    }
    if (fromDate || toDate) {
      where.reportedAt = {};
      if (fromDate) where.reportedAt.gte = fromDate;
      if (toDate) where.reportedAt.lte = toDate;
    }

    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const historyModel = (this.prisma as any).cpcComplaintStatusHistory;
    const rawItems = await complaintModel.findMany({
      where,
      select: {
        id: true,
        caseNumber: true,
        omId: true,
        localityId: true,
        complaintType: true,
        status: true,
        procedureType: true,
        procedureCurrentSituation: true,
        reportedAt: true,
        updatedAt: true,
        archivedAt: true,
        retaliationRisk: true,
        aggressorRank: true,
        aggressorAgeRange: true,
        victimRank: true,
        victims: true,
        victimAgeRange: true,
        detailedViolenceType: true,
        detailedViolenceTypes: true,
        om: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
      },
    });
    const items = (rawItems ?? []).map((item: any) =>
      this.serializeComplaint(item, user),
    );

    const statusCounter = new Map<string, number>(
      CPCA_STATUS_ORDER.map((status) => [status, 0]),
    );
    const procedureCounter = new Map<string, number>(
      CPCA_PROCEDURE_ORDER.map((proc) => [proc, 0]),
    );
    const complaintTypeCounter = new Map<string, number>(
      CPCA_COMPLAINT_TYPE_ORDER.map((type) => [type, 0]),
    );
    const detailedTypeCounter = new Map<string, number>();
    const aggressorAgeRangeCounter = new Map<string, number>();
    const victimAgeRangeCounter = new Map<string, number>();

    if (!items.length) {
      return {
        filters: {
          localityId: where.omId ?? null,
          from: fromDate ? fromDate.toISOString().slice(0, 10) : null,
          to: toDate ? toDate.toISOString().slice(0, 10) : null,
        },
        generatedAt: new Date().toISOString(),
        summary: {
          totalCases: 0,
          totalVictims: 0,
          openCases: 0,
          concludedCases: 0,
          archivedCases: 0,
          closureRatePercent: 0,
          averageDaysToClosure: 0,
          moralCases: 0,
          sexualCases: 0,
          retaliationRiskCases: 0,
          triageOver7Days: 0,
          investigationOver30Days: 0,
          followUpOver30Days: 0,
          followUpWithoutStartDate: 0,
          stalledOver30Days: 0,
          stalledOver60Days: 0,
          noUpdateOver14Days: 0,
        },
        statusDistribution: Array.from(statusCounter.entries()).map(
          ([status, count]) => ({
            status,
            count,
          }),
        ),
        procedureDistribution: Array.from(procedureCounter.entries()).map(
          ([procedureType, count]) => ({
            procedureType,
            count,
          }),
        ),
        complaintTypeDistribution: Array.from(
          complaintTypeCounter.entries(),
        ).map(([complaintType, count]) => ({
          complaintType,
          count,
        })),
        detailedTypeDistribution: [],
        aggressorAgeRangeDistribution: [],
        victimAgeRangeDistribution: [],
        monthlyTrend: [],
        openByAgeBuckets: [
          { bucket: '0-7', count: 0 },
          { bucket: '8-14', count: 0 },
          { bucket: '15-30', count: 0 },
          { bucket: '31-60', count: 0 },
          { bucket: '61+', count: 0 },
        ],
        topRiskLocalities: [],
        topAggressorRanks: [],
        topVictimRanks: [],
        criticalOpenCases: [],
        kpiDetails: {
          totalCases: [],
          openCases: [],
          closureRate: [],
          averageClosureTime: [],
          triageOver7Days: [],
          investigationOver30Days: [],
          followUpOver30Days: [],
        },
      };
    }

    const caseIds = items.map((item: any) => item.id);
    const closureTransitions = await historyModel.findMany({
      where: {
        complaintCaseId: { in: caseIds },
        toStatus: { in: ['CONCLUDED', 'ARCHIVED'] },
      },
      select: {
        complaintCaseId: true,
        changedAt: true,
      },
      orderBy: { changedAt: 'asc' },
    });
    const closedAtByCaseId = new Map<string, Date>();
    for (const entry of closureTransitions ?? []) {
      const complaintCaseId = String(entry.complaintCaseId ?? '');
      if (!complaintCaseId || closedAtByCaseId.has(complaintCaseId)) continue;
      if (
        entry.changedAt instanceof Date &&
        !Number.isNaN(entry.changedAt.getTime())
      ) {
        closedAtByCaseId.set(complaintCaseId, entry.changedAt);
      }
    }

    const now = new Date();
    const followUpTransitions = await historyModel.findMany({
      where: {
        complaintCaseId: {
          in: items
            .filter((item: any) => item.status === CPCA_FOLLOW_UP_STATUS)
            .map((item: any) => item.id),
        },
      },
      select: {
        complaintCaseId: true,
        fromStatus: true,
        toStatus: true,
        changedAt: true,
      },
      orderBy: { changedAt: 'asc' },
    });
    const followUpStartedAtByCaseId = new Map<string, Date>();
    for (const entry of followUpTransitions ?? []) {
      if (entry.toStatus !== CPCA_FOLLOW_UP_STATUS) {
        followUpStartedAtByCaseId.delete(entry.complaintCaseId);
      } else if (entry.fromStatus !== CPCA_FOLLOW_UP_STATUS) {
        if (entry.changedAt instanceof Date && !Number.isNaN(entry.changedAt.getTime())) {
          followUpStartedAtByCaseId.set(entry.complaintCaseId, entry.changedAt);
        } else {
          followUpStartedAtByCaseId.delete(entry.complaintCaseId);
        }
      }
    }
    const KPI_DETAILS_LIMIT = 300;
    const toDateIso = (value: Date | null | undefined) =>
      value instanceof Date && !Number.isNaN(value.getTime())
        ? value.toISOString()
        : null;
    const toCaseDetailItem = (item: any) => {
      const status = String(item.status ?? '');
      const reportedAt =
        item.reportedAt instanceof Date &&
        !Number.isNaN(item.reportedAt.getTime())
          ? item.reportedAt
          : null;
      const updatedAt =
        item.updatedAt instanceof Date &&
        !Number.isNaN(item.updatedAt.getTime())
          ? item.updatedAt
          : null;
      const isOpen = CPCA_OPEN_STATUS_SET.has(status);
      const openDays =
        reportedAt && isOpen ? this.daysBetween(reportedAt, now) : 0;
      const idleDays =
        reportedAt && isOpen
          ? this.daysBetween(updatedAt ?? reportedAt, now)
          : 0;
      const closedAt =
        closedAtByCaseId.get(item.id) ??
        (status === 'ARCHIVED'
          ? (item.archivedAt ?? updatedAt ?? null)
          : status === 'CONCLUDED'
            ? (item.archivedAt ?? updatedAt ?? null)
            : null);
      const daysToClosure =
        reportedAt &&
        closedAt instanceof Date &&
        !Number.isNaN(closedAt.getTime())
          ? this.daysBetween(reportedAt, closedAt)
          : null;

      return {
        caseId: String(item.id ?? ''),
        caseNumber: String(item.caseNumber ?? ''),
        localityId: String(item.localityId ?? ''),
        localityCode: String(item.locality?.code ?? ''),
        localityName: String(item.locality?.name ?? ''),
        status,
        complaintType: String(item.complaintType ?? ''),
        detailedViolenceType: String(item.detailedViolenceType ?? ''),
        detailedViolenceTypes: item.detailedViolenceTypes,
        procedureType: String(item.procedureType ?? ''),
        retaliationRisk: Boolean(item.retaliationRisk),
        reportedAt: toDateIso(reportedAt),
        updatedAt: toDateIso(updatedAt),
        closedAt: toDateIso(closedAt instanceof Date ? closedAt : null),
        openDays,
        followUpStartedAt: toDateIso(followUpStartedAtByCaseId.get(item.id)),
        followUpDays: followUpStartedAtByCaseId.has(item.id)
          ? this.daysBetween(followUpStartedAtByCaseId.get(item.id)!, now)
          : null,
        idleDays,
        daysToClosure,
      };
    };
    const sortByReportedAtDesc = (a: any, b: any) =>
      new Date(b.reportedAt ?? 0).getTime() -
      new Date(a.reportedAt ?? 0).getTime();
    const sortByOpenCriticality = (a: any, b: any) => {
      if (Number(b.retaliationRisk) !== Number(a.retaliationRisk)) {
        return Number(b.retaliationRisk) - Number(a.retaliationRisk);
      }
      if (b.openDays !== a.openDays) return b.openDays - a.openDays;
      if (b.idleDays !== a.idleDays) return b.idleDays - a.idleDays;
      return sortByReportedAtDesc(a, b);
    };
    const sortByClosureTimeDesc = (a: any, b: any) => {
      if (Number(b.daysToClosure ?? 0) !== Number(a.daysToClosure ?? 0)) {
        return Number(b.daysToClosure ?? 0) - Number(a.daysToClosure ?? 0);
      }
      return sortByReportedAtDesc(a, b);
    };
    const caseDetailItems = items.map((item: any) => toCaseDetailItem(item));
    const totalCaseDetailItems = caseDetailItems
      .slice()
      .sort(sortByReportedAtDesc)
      .slice(0, KPI_DETAILS_LIMIT);
    const openCaseDetailItems = caseDetailItems
      .filter((item: any) =>
        CPCA_OPEN_STATUS_SET.has(String(item.status ?? '')),
      )
      .sort(sortByOpenCriticality)
      .slice(0, KPI_DETAILS_LIMIT);
    const closedCaseDetailItems = caseDetailItems
      .filter((item: any) =>
        ['CONCLUDED', 'ARCHIVED'].includes(String(item.status ?? '')),
      )
      .sort(sortByClosureTimeDesc)
      .slice(0, KPI_DETAILS_LIMIT);
    const triageOver7CaseDetailItems = openCaseDetailItems
      .filter(
        (item: any) =>
          CPCA_TRIAGE_STATUS_SET.has(String(item.status ?? '')) &&
          Number(item.openDays ?? 0) > 7,
      )
      .slice(0, KPI_DETAILS_LIMIT);
    const investigationOver30CaseDetailItems = caseDetailItems
      .filter(
        (item: any) =>
          item.status === CPCA_FOLLOW_UP_STATUS &&
          item.followUpDays != null && item.followUpDays > 30,
      )
      .sort((a: any, b: any) => b.followUpDays - a.followUpDays)
      .slice(0, KPI_DETAILS_LIMIT);

    const monthCounter = new Map<
      string,
      {
        month: string;
        total: number;
        moral: number;
        sexual: number;
        open: number;
      }
    >();
    const localityCounter = new Map<
      string,
      {
        localityId: string;
        localityCode: string;
        localityName: string;
        totalCases: number;
        openCases: number;
        sexualCases: number;
        retaliationRiskCases: number;
        stalledOver30Days: number;
        openDaysTotal: number;
      }
    >();
    const aggressorRankCounter = new Map<string, number>();
    const victimRankCounter = new Map<string, number>();
    const openAgeBuckets = {
      '0-7': 0,
      '8-14': 0,
      '15-30': 0,
      '31-60': 0,
      '61+': 0,
    };
    const criticalOpenCases: Array<{
      caseId: string;
      caseNumber: string;
      localityId: string;
      localityCode: string;
      localityName: string;
      status: string;
      complaintType: string;
      detailedViolenceType: string;
      detailedViolenceTypes: string[];
      reportedAt: string;
      openDays: number;
      idleDays: number;
      retaliationRisk: boolean;
    }> = [];

    let openCases = 0;
    let concludedCases = 0;
    const archivedCases = 0;
    let retaliationRiskCases = 0;
    let triageOver7Days = 0;
    let investigationOver30Days = 0;
    let followUpWithoutStartDate = 0;
    let stalledOver30Days = 0;
    let stalledOver60Days = 0;
    let noUpdateOver14Days = 0;
    let closureDaysTotal = 0;
    let closureSamples = 0;

    for (const item of items) {
      const status = String(item.status ?? '');
      const procedureType = String(item.procedureType ?? '');
      const complaintType = String(item.complaintType ?? '');
      const detailedViolenceType = String(item.detailedViolenceType ?? '');
      const detailedViolenceTypes = item.detailedViolenceTypes;

      const reportStatus = getComplaintReportStatus(item);
      statusCounter.set(reportStatus, (statusCounter.get(reportStatus) ?? 0) + 1);
      procedureCounter.set(
        procedureType,
        (procedureCounter.get(procedureType) ?? 0) + 1,
      );
      complaintTypeCounter.set(
        complaintType,
        (complaintTypeCounter.get(complaintType) ?? 0) + 1,
      );
      for (const type of detailedViolenceTypes) {
        detailedTypeCounter.set(type, (detailedTypeCounter.get(type) ?? 0) + 1);
      }
      if (item.aggressorAgeRange) {
        const key = String(item.aggressorAgeRange);
        aggressorAgeRangeCounter.set(
          key,
          (aggressorAgeRangeCounter.get(key) ?? 0) + 1,
        );
      }
      for (const victim of readComplaintVictims(item)) {
        if (victim.victimAgeRange) {
          const key = victim.victimAgeRange;
          victimAgeRangeCounter.set(
            key,
            (victimAgeRangeCounter.get(key) ?? 0) + 1,
          );
        }
      }

      if (item.retaliationRisk) {
        retaliationRiskCases += 1;
      }

      const month = item.reportedAt.toISOString().slice(0, 7);
      const monthEntry = monthCounter.get(month) ?? {
        month,
        total: 0,
        moral: 0,
        sexual: 0,
        open: 0,
      };
      monthEntry.total += 1;
      if (complaintType === 'MORAL') monthEntry.moral += 1;
      if (complaintType === 'SEXUAL') monthEntry.sexual += 1;

      const localityEntry = localityCounter.get(item.localityId) ?? {
        localityId: item.localityId,
        localityCode: String(item.locality?.code ?? ''),
        localityName: String(item.locality?.name ?? item.localityId),
        totalCases: 0,
        openCases: 0,
        sexualCases: 0,
        retaliationRiskCases: 0,
        stalledOver30Days: 0,
        openDaysTotal: 0,
      };
      localityEntry.totalCases += 1;
      if (complaintType === 'SEXUAL') localityEntry.sexualCases += 1;
      if (item.retaliationRisk) localityEntry.retaliationRiskCases += 1;

      const aggressorRank = this.normalizeRankForStats(item.aggressorRank);
      if (aggressorRank) {
        aggressorRankCounter.set(
          aggressorRank,
          (aggressorRankCounter.get(aggressorRank) ?? 0) + 1,
        );
      }
      for (const victim of readComplaintVictims(item)) {
        const rank = this.normalizeRankForStats(victim.victimRank);
        if (rank) {
          victimRankCounter.set(rank, (victimRankCounter.get(rank) ?? 0) + 1);
        }
      }

      if (CPCA_OPEN_STATUS_SET.has(status)) {
        openCases += 1;
        monthEntry.open += 1;
        localityEntry.openCases += 1;

        const openDays = this.daysBetween(item.reportedAt, now);
        localityEntry.openDaysTotal += openDays;

        const idleDays = this.daysBetween(
          item.updatedAt ?? item.reportedAt,
          now,
        );
        if (idleDays > 14) {
          noUpdateOver14Days += 1;
        }
        if (CPCA_TRIAGE_STATUS_SET.has(status) && openDays > 7) {
          triageOver7Days += 1;
        }
        if (status === CPCA_FOLLOW_UP_STATUS) {
          const startedAt = followUpStartedAtByCaseId.get(item.id);
          if (!startedAt) followUpWithoutStartDate += 1;
          else if (this.daysBetween(startedAt, now) > 30) {
            investigationOver30Days += 1;
          }
        }
        if (openDays > 30) {
          stalledOver30Days += 1;
          localityEntry.stalledOver30Days += 1;
        }
        if (openDays > 60) {
          stalledOver60Days += 1;
        }

        if (openDays <= 7) openAgeBuckets['0-7'] += 1;
        else if (openDays <= 14) openAgeBuckets['8-14'] += 1;
        else if (openDays <= 30) openAgeBuckets['15-30'] += 1;
        else if (openDays <= 60) openAgeBuckets['31-60'] += 1;
        else openAgeBuckets['61+'] += 1;

        criticalOpenCases.push({
          caseId: item.id,
          caseNumber: item.caseNumber,
          localityId: item.localityId,
          localityCode: String(item.locality?.code ?? ''),
          localityName: String(item.locality?.name ?? ''),
          status,
          complaintType,
          detailedViolenceType,
          detailedViolenceTypes,
          reportedAt: item.reportedAt.toISOString(),
          openDays,
          idleDays,
          retaliationRisk: Boolean(item.retaliationRisk),
        });
      } else {
        if (status === 'CONCLUDED') concludedCases += 1;
      }

      const closedAt =
        closedAtByCaseId.get(item.id) ??
        (status === 'ARCHIVED'
          ? (item.archivedAt ?? item.updatedAt ?? null)
          : status === 'CONCLUDED'
            ? (item.archivedAt ?? item.updatedAt ?? null)
            : null);
      if (closedAt instanceof Date && !Number.isNaN(closedAt.getTime())) {
        closureDaysTotal += this.daysBetween(item.reportedAt, closedAt);
        closureSamples += 1;
      }

      localityCounter.set(item.localityId, localityEntry);
      monthCounter.set(month, monthEntry);
    }

    const totalCases = items.length;
    const closedCases = concludedCases + archivedCases;
    const topRiskLocalities = Array.from(localityCounter.values())
      .map((entry) => {
        const averageOpenDays = entry.openCases
          ? Number((entry.openDaysTotal / entry.openCases).toFixed(1))
          : 0;
        const riskScore =
          entry.openCases * 2 +
          entry.retaliationRiskCases * 3 +
          entry.stalledOver30Days +
          entry.sexualCases;
        return {
          ...entry,
          averageOpenDays,
          riskScore,
        };
      })
      .sort((a, b) => {
        if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
        if (b.openCases !== a.openCases) return b.openCases - a.openCases;
        return a.localityName.localeCompare(b.localityName, 'pt-BR');
      })
      .slice(0, 12);
    const sortedCriticalOpenCases = criticalOpenCases
      .sort((a, b) => {
        if (Number(b.retaliationRisk) !== Number(a.retaliationRisk)) {
          return Number(b.retaliationRisk) - Number(a.retaliationRisk);
        }
        if (b.openDays !== a.openDays) return b.openDays - a.openDays;
        return b.idleDays - a.idleDays;
      })
      .slice(0, 20);

    return {
      filters: {
        localityId: where.omId ?? null,
        from: fromDate ? fromDate.toISOString().slice(0, 10) : null,
        to: toDate ? toDate.toISOString().slice(0, 10) : null,
      },
      generatedAt: now.toISOString(),
      summary: {
        totalCases,
        totalVictims: items.reduce(
          (total: number, item: any) => total + readComplaintVictims(item).length,
          0,
        ),
        openCases,
        concludedCases,
        archivedCases,
        closureRatePercent: totalCases
          ? Math.round((closedCases / totalCases) * 100)
          : 0,
        averageDaysToClosure: closureSamples
          ? Number((closureDaysTotal / closureSamples).toFixed(1))
          : 0,
        moralCases: complaintTypeCounter.get('MORAL') ?? 0,
        sexualCases: complaintTypeCounter.get('SEXUAL') ?? 0,
        retaliationRiskCases,
        triageOver7Days,
        investigationOver30Days,
        followUpOver30Days: investigationOver30Days,
        followUpWithoutStartDate,
        stalledOver30Days,
        stalledOver60Days,
        noUpdateOver14Days,
      },
      statusDistribution: Array.from(statusCounter.entries()).map(
        ([status, count]) => ({
          status,
          count,
        }),
      ),
      procedureDistribution: Array.from(procedureCounter.entries()).map(
        ([procedureType, count]) => ({
          procedureType,
          count,
        }),
      ),
      complaintTypeDistribution: Array.from(complaintTypeCounter.entries()).map(
        ([complaintType, count]) => ({
          complaintType,
          count,
        }),
      ),
      detailedTypeDistribution: this.toSortedGenericDistribution(
        detailedTypeCounter,
        'detailedViolenceType',
      ),
      aggressorAgeRangeDistribution: this.toSortedGenericDistribution(
        aggressorAgeRangeCounter,
        'ageRange',
      ),
      victimAgeRangeDistribution: this.toSortedGenericDistribution(
        victimAgeRangeCounter,
        'ageRange',
      ),
      monthlyTrend: Array.from(monthCounter.values()).sort((a, b) =>
        a.month.localeCompare(b.month),
      ),
      openByAgeBuckets: [
        { bucket: '0-7', count: openAgeBuckets['0-7'] },
        { bucket: '8-14', count: openAgeBuckets['8-14'] },
        { bucket: '15-30', count: openAgeBuckets['15-30'] },
        { bucket: '31-60', count: openAgeBuckets['31-60'] },
        { bucket: '61+', count: openAgeBuckets['61+'] },
      ],
      topRiskLocalities,
      topAggressorRanks: this.toTopRankDistribution(aggressorRankCounter, 10),
      topVictimRanks: this.toTopRankDistribution(victimRankCounter, 10),
      criticalOpenCases: sortedCriticalOpenCases,
      kpiDetails: {
        totalCases: totalCaseDetailItems,
        openCases: openCaseDetailItems,
        closureRate: closedCaseDetailItems,
        averageClosureTime: closedCaseDetailItems,
        triageOver7Days: triageOver7CaseDetailItems,
        investigationOver30Days: investigationOver30CaseDetailItems,
        followUpOver30Days: investigationOver30CaseDetailItems,
      },
    };
  }

  async buildAiContext(args?: {
    query?: string;
    includeInconsistencies?: boolean;
    limit?: number;
  }): Promise<CpcaAiContext> {
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const now = new Date();
    const safeLimit = Math.min(12, Math.max(4, Number(args?.limit ?? 8) || 8));
    const includeInconsistencies = args?.includeInconsistencies !== false;
    const rows = await complaintModel.findMany({
      where: { workflowScope: CPCA_WORKFLOW_CONTEXT.workflowScope },
      select: {
        id: true,
        caseNumber: true,
        omId: true,
        localityId: true,
        complaintType: true,
        detailedViolenceType: true,
        detailedViolenceTypes: true,
        incidentFrequency: true,
        victims: true,
        hierarchicalFunctionalRelation: true,
        status: true,
        procedureType: true,
        procedureCurrentSituation: true,
        reportedAt: true,
        incidentDate: true,
        updatedAt: true,
        retaliationRisk: true,
        om: { select: { id: true, code: true, name: true } },
        locality: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ reportedAt: 'desc' }, { createdAt: 'desc' }],
    });

    const statusCounter = new Map<string, number>();
    const procedureCounter = new Map<string, number>();
    const omCounter = new Map<
      string,
      { omId: string; omLabel: string; count: number }
    >();
    const inconsistencyCounter = new Map<
      string,
      {
        code: string;
        badgeLabel: string;
        headline: string;
        tone: 'warning' | 'info';
        count: number;
      }
    >();
    const normativeReferences = new Map<
      string,
      { code: string; referenceTitle: string; referenceBody: string }
    >();

    let moralCases = 0;
    let sexualCases = 0;
    let openCases = 0;
    let concludedCases = 0;
    const archivedCases = 0;

    const caseItems: CpcaAiContextCase[] = (rows ?? []).map((raw: any) => {
      const item = this.serializeComplaint(raw);
      const status = getComplaintReportStatus(item);
      const complaintType = String(item.complaintType ?? '').trim();
      const reportedAt =
        item.reportedAt instanceof Date &&
        !Number.isNaN(item.reportedAt.getTime())
          ? item.reportedAt
          : null;
      const incidentDate =
        item.incidentDate instanceof Date &&
        !Number.isNaN(item.incidentDate.getTime())
          ? item.incidentDate
          : null;
      const isOpen = CPCA_OPEN_STATUS_SET.has(status);
      const om = item.locality ?? item.om ?? null;
      const omId =
        String(item.omId ?? item.localityId ?? om?.id ?? '').trim() || null;
      const omLabel = this.formatCpcaAiOmLabel(om);
      const inconsistencies = includeInconsistencies
        ? getCpcaCaseInconsistencies(
            {
              complaintType,
              detailedViolenceType: item.detailedViolenceType,
              detailedViolenceTypes: item.detailedViolenceTypes,
              victims: item.victims,
              incidentFrequency: item.incidentFrequency,
              hierarchicalFunctionalRelation:
                item.hierarchicalFunctionalRelation,
              reportedAt,
              incidentDate,
            },
            now,
          )
        : [];

      statusCounter.set(
        status || 'NAO_INFORMADO',
        (statusCounter.get(status || 'NAO_INFORMADO') ?? 0) + 1,
      );
      const procedureType =
        String(item.procedureType ?? '').trim() || 'NAO_INFORMADO';
      procedureCounter.set(
        procedureType,
        (procedureCounter.get(procedureType) ?? 0) + 1,
      );
      if (complaintType === 'MORAL') moralCases += 1;
      if (complaintType === 'SEXUAL') sexualCases += 1;
      if (isOpen) openCases += 1;
      if (status === 'CONCLUDED') concludedCases += 1;
      if (omId) {
        const current = omCounter.get(omId) ?? { omId, omLabel, count: 0 };
        current.count += 1;
        omCounter.set(omId, current);
      }
      for (const inconsistency of inconsistencies) {
        const current = inconsistencyCounter.get(inconsistency.code) ?? {
          code: inconsistency.code,
          badgeLabel: inconsistency.badgeLabel,
          headline: inconsistency.headline,
          tone: inconsistency.tone,
          count: 0,
        };
        current.count += 1;
        inconsistencyCounter.set(inconsistency.code, current);
        if (!normativeReferences.has(inconsistency.code)) {
          normativeReferences.set(inconsistency.code, {
            code: inconsistency.code,
            referenceTitle: inconsistency.referenceTitle,
            referenceBody: inconsistency.referenceBody,
          });
        }
      }

      return {
        caseId: String(item.id ?? ''),
        caseNumber: String(item.caseNumber ?? ''),
        omId,
        omLabel,
        status,
        complaintType,
        detailedViolenceType: String(item.detailedViolenceType ?? ''),
        detailedViolenceTypes: readComplaintViolenceTypes(item),
        procedureType,
        procedureCurrentSituation:
          String(item.procedureCurrentSituation ?? '').trim() ||
          'NAO_INFORMADO',
        reportedAt: reportedAt ? reportedAt.toISOString() : null,
        incidentDate: incidentDate ? incidentDate.toISOString() : null,
        openDays: reportedAt && isOpen ? this.daysBetween(reportedAt, now) : 0,
        retaliationRisk: Boolean(item.retaliationRisk),
        link: `/cpca-cases?q=${encodeURIComponent(String(item.caseNumber ?? ''))}`,
        inconsistencyCodes: inconsistencies.map((entry) => entry.code),
        inconsistencies: inconsistencies.map((entry) => ({
          code: entry.code,
          badgeLabel: entry.badgeLabel,
          headline: entry.headline,
          summary: entry.summary,
          referenceTitle: entry.referenceTitle,
          tone: entry.tone,
        })),
      };
    });

    const query = String(args?.query ?? '').trim();
    const matchedCases = caseItems
      .filter((item) => this.matchesCpcaAiQuery(item, query))
      .slice(0, safeLimit);
    const recentCases = caseItems
      .slice()
      .sort(
        (a, b) =>
          new Date(b.reportedAt ?? 0).getTime() -
          new Date(a.reportedAt ?? 0).getTime(),
      )
      .slice(0, safeLimit);
    const criticalCases = caseItems
      .filter((item) => CPCA_OPEN_STATUS_SET.has(item.status))
      .sort((a, b) => {
        if (Number(b.retaliationRisk) !== Number(a.retaliationRisk)) {
          return Number(b.retaliationRisk) - Number(a.retaliationRisk);
        }
        if (b.openDays !== a.openDays) return b.openDays - a.openDays;
        return a.caseNumber.localeCompare(b.caseNumber, 'pt-BR');
      })
      .slice(0, safeLimit);
    const allInconsistentCases = caseItems.filter(
      (item) => item.inconsistencyCodes.length > 0,
    );
    const inconsistentCases = allInconsistentCases
      .filter((item) => item.inconsistencyCodes.length > 0)
      .sort((a, b) => {
        if (b.inconsistencyCodes.length !== a.inconsistencyCodes.length) {
          return b.inconsistencyCodes.length - a.inconsistencyCodes.length;
        }
        if (Number(b.retaliationRisk) !== Number(a.retaliationRisk)) {
          return Number(b.retaliationRisk) - Number(a.retaliationRisk);
        }
        return (
          new Date(b.reportedAt ?? 0).getTime() -
          new Date(a.reportedAt ?? 0).getTime()
        );
      })
      .slice(0, safeLimit);

    const references = Array.from(
      new Map<string, CpcaAiContextReference>(
        [...matchedCases, ...inconsistentCases, ...criticalCases].map(
          (item) => [
            item.link,
            {
              id: item.caseId,
              label: `${item.caseNumber} • ${item.omLabel}`,
              description:
                item.inconsistencies[0]?.headline ??
                `${item.status} • ${item.complaintType || 'tipo não informado'}`,
              href: item.link,
            },
          ],
        ),
      ).values(),
    ).slice(0, safeLimit + 4);

    return {
      generatedAt: now.toISOString(),
      summary: {
        totalCases: caseItems.length,
        openCases,
        concludedCases,
        archivedCases,
        moralCases,
        sexualCases,
        inconsistentCases: allInconsistentCases.length,
      },
      topStatus: Array.from(statusCounter.entries())
        .map(([status, count]) => ({ status, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
      topProcedures: Array.from(procedureCounter.entries())
        .map(([procedureType, count]) => ({ procedureType, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
      topOms: Array.from(omCounter.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
      recentCases,
      matchedCases,
      criticalCases,
      inconsistentCases,
      inconsistencySummary: Array.from(inconsistencyCounter.values()).sort(
        (a, b) => b.count - a.count,
      ),
      normativeReferences: Array.from(normativeReferences.values()),
      references,
    };
  }

  async summarizeNeverViewedReports(
    user: RbacUser,
    context: ComplaintWorkflowContext,
  ) {
    const canView =
      canViewComplaintReports(user, context.resource, 'NATIONAL') ||
      canViewComplaintReports(user, context.resource, 'LOCALITY');
    if (
      !canView ||
      (context.workflowScope === 'SMIF' &&
        !user.omId &&
        !this.hasNationalScope(user, context))
    ) {
      return { count: 0, lastEventAt: null };
    }

    const where = await this.buildComplaintWhere({}, user, context);
    const result = await this.prisma.cpcComplaintCase.aggregate({
      where: { ...where, hasBeenViewed: false, reads: { none: {} } },
      _count: { _all: true },
      _max: { createdAt: true },
    });

    return { count: result._count._all, lastEventAt: result._max.createdAt };
  }

  async getById(
    id: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const item = await complaintModel.findUnique({
      where: { id },
      include: {
        participants: true,
        om: { select: { id: true, code: true, name: true } },
        locality: { select: { id: true, code: true, name: true } },
        cipavdThreads: {
          orderBy: [{ lastMessageAt: 'desc' }, { createdAt: 'desc' }],
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            resolvedBy: { select: { id: true, name: true, email: true } },
            closedBy: { select: { id: true, name: true, email: true } },
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                createdBy: { select: { id: true, name: true, email: true } },
              },
            },
          },
        },
        comments: {
          orderBy: { createdAt: 'asc' },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
          },
        },
        statusHistory: {
          orderBy: { changedAt: 'asc' },
          include: {
            changedBy: { select: { id: true, name: true, email: true } },
          },
        },
        validationLogs: {
          orderBy: { validatedAt: 'desc' },
          take: 20,
          include: {
            validatedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!item) throwError('NOT_FOUND');
    if (item.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }
    await this.assertCaseAccess(
      {
        localityId: item.omId ?? item.localityId ?? '',
        caseNumber: item.caseNumber,
      },
      user,
      workflowContext,
    );

    const cipavdAccess = await this.resolveCipavdAccess(item, user);
    const viewerNotification = await this.markComplaintSeenRecord(item, user);
    return {
      ...this.serializeComplaint(item, user),
      viewerNotification,
      isNewForViewer: Boolean(viewerNotification?.isNew),
      cipavdComments: {
        access: cipavdAccess,
        summary: this.buildCipavdSummary(item.cipavdThreads ?? []),
        threads: (item.cipavdThreads ?? []).map((thread: any) =>
          this.serializeCipavdThread(thread),
        ),
      },
    };
  }

  async markComplaintSeen(
    id: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const item = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        caseNumber: true,
        workflowScope: true,
        omId: true,
        localityId: true,
        hasBeenViewed: true,
        createdAt: true,
        reportedAt: true,
        cipavdThreads: {
          select: {
            type: true,
            status: true,
            resolvedAt: true,
            lastMessageAt: true,
          },
        },
      },
    });

    if (!item) throwError('NOT_FOUND');
    if (item.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }

    await this.assertCaseAccess(
      {
        localityId: item.omId ?? item.localityId ?? '',
        caseNumber: item.caseNumber,
      },
      user,
      workflowContext,
    );

    const viewerNotification = await this.markComplaintSeenRecord(item, user);
    return {
      ok: true,
      tracked: Boolean(viewerNotification?.tracked),
      viewerNotification,
    };
  }

  async create(
    payload: CreateCpcaCaseDto,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    if (user?.executiveHidePii) throwError('RBAC_FORBIDDEN');
    const detailedViolenceTypes = this.cleanMultiSelect(
      payload.detailedViolenceTypes === undefined
        ? payload.detailedViolenceType
        : payload.detailedViolenceTypes,
    );
    this.assertSelectableDetailedViolenceTypes(detailedViolenceTypes);
    const complaintType =
      (payload.detailedViolenceTypes !== undefined
        ? inferComplaintType(detailedViolenceTypes)
        : undefined) ?? payload.complaintType;
    const constraints = this.getScopeConstraints(user, workflowContext);
    const localityId = await this.resolveTargetLocalityId(
      payload.omId ?? payload.localityId,
      user,
      workflowContext,
    );
    const actorId = this.requireUserId(user);
    const reportedAt = this.resolveRequiredComplaintDate(
      payload.reportedAt,
      'reportedAt',
    );
    const incidentDate = this.resolveRequiredComplaintDate(
      payload.incidentDate,
      'incidentDate',
    );
    const locality = await this.prisma.om.findUnique({
      where: { id: localityId },
      select: { id: true, code: true },
    });
    if (!locality) throwError('NOT_FOUND');
    const cpcaManagerLocalityCode = await this.resolveCpcaManagerLocalityCode(
      constraints,
      workflowContext,
    );

    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const historyModel = (this.prisma as any).cpcComplaintStatusHistory;

    const requestedStatus = payload.status ?? 'RECEIVED';
    const isCpcaWorkflow = workflowContext.workflowScope === 'CPCA';
    const requestedProcedureType = payload.procedureType ?? 'NOT_DEFINED';
    const processOpened =
      payload.processOpened ??
      (requestedProcedureType !== 'NOT_DEFINED' ? true : null);
    const processNotOpenedReason =
      processOpened === false
        ? this.cleanOptional(payload.processNotOpenedReason)
        : null;
    const procedureStartDate =
      processOpened === false
        ? null
        : (this.parseOptionalIsoDateInput(
            payload.procedureStartDate,
            'procedureStartDate',
          ) ?? null);
    const procedureEndDate =
      processOpened === false
        ? null
        : (this.parseOptionalIsoDateInput(
            payload.procedureEndDate,
            'procedureEndDate',
          ) ?? null);
    this.assertProcedureDateRange(procedureStartDate, procedureEndDate);
    this.assertProcessOpeningConsistency(
      processOpened,
      processNotOpenedReason,
      requestedProcedureType,
      procedureStartDate,
    );
    const procedureType =
      processOpened === false ? 'NOT_DEFINED' : requestedProcedureType;
    const procedureCurrentSituation =
      processOpened === false
        ? null
        : this.cleanOptional(payload.procedureCurrentSituation);
    const subsequentProcedureOpened =
      processOpened === true && procedureType === 'SINDICANCIA'
        ? (payload.subsequentProcedureOpened ?? null)
        : null;
    const subsequentProcedureNotOpenedReason =
      subsequentProcedureOpened === false
        ? this.cleanOptional(payload.subsequentProcedureNotOpenedReason)
        : null;
    const subsequentProcedureType =
      subsequentProcedureOpened === true
        ? this.cleanOptional(payload.subsequentProcedureType)
        : null;
    const subsequentProcedureReference =
      subsequentProcedureOpened === true
        ? this.cleanOptional(payload.subsequentProcedureReference)
        : null;
    const subsequentProcedureCurrentSituation =
      subsequentProcedureOpened === true
        ? this.cleanOptional(payload.subsequentProcedureCurrentSituation)
        : null;
    const subsequentProcedureStatus =
      subsequentProcedureOpened === true
        ? syncWorkflowStatusWithProcedureSituation({
            status:
              payload.subsequentProcedureStatus ?? 'PROCEDURE_DEFINED',
            procedureCurrentSituation: subsequentProcedureCurrentSituation,
          })
        : null;
    const subsequentProcedureStartDate =
      subsequentProcedureOpened === true
        ? (this.parseOptionalIsoDateInput(
            payload.subsequentProcedureStartDate,
            'subsequentProcedureStartDate',
          ) ?? null)
        : null;
    const subsequentProcedureEndDate =
      subsequentProcedureOpened === true
        ? (this.parseOptionalIsoDateInput(
            payload.subsequentProcedureEndDate,
            'subsequentProcedureEndDate',
          ) ?? null)
        : null;
    this.assertSubsequentProcedureConsistency({
      mainProcedureType: procedureType,
      opened: subsequentProcedureOpened,
      notOpenedReason: subsequentProcedureNotOpenedReason,
      procedureType: subsequentProcedureType,
      startDate: subsequentProcedureStartDate,
      endDate: subsequentProcedureEndDate,
    });
    if (
      requestedStatus === 'ARCHIVED' ||
      (!isCpcaWorkflow && requestedStatus === 'CONCLUDED')
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'status',
        reason: 'INITIAL_STATUS_MUST_BE_OPEN',
      });
    }
    const hasArchiveResult =
      isCpcaWorkflow && isArchiveProcedureSituation(procedureCurrentSituation);
    const status = hasArchiveResult ? 'CONCLUDED' : requestedStatus;
    const archiveReason = hasArchiveResult
      ? this.cleanOptional(payload.archiveReason)
      : null;
    this.assertIcaConsistency({
      status: hasArchiveResult ? 'ARCHIVED' : status,
      complaintType,
      confidentialityTermSigned: payload.confidentialityTermSigned ?? false,
      preliminaryReportGenerated:
        processOpened === false
          ? false
          : (payload.preliminaryReportGenerated ?? false),
      preliminaryReportDate:
        processOpened === false ? null : payload.preliminaryReportDate,
      victimAccusedSeparationEvaluated:
        payload.victimAccusedSeparationEvaluated ?? false,
      victimAccusedSeparationApplied:
        payload.victimAccusedSeparationApplied ?? false,
      outsourcedAccused: payload.outsourcedAccused ?? false,
      contractorReferralDate: payload.contractorReferralDate,
      outcomeSummary: payload.outcomeSummary,
      archiveReason,
      accusedDefenseEnsured: payload.accusedDefenseEnsured ?? false,
      procedureCurrentSituation,
    });

    const victims = resolveComplaintVictims(payload);
    const primaryVictim = victims[0];
    const notifyingVictim =
      victims.find((victim) => victim.isNotifier) ?? primaryVictim;
    const victimRank = primaryVictim.victimRank;
    const victimGender = primaryVictim.victimGender;
    const victimAgeRange = primaryVictim.victimAgeRange;
    const notifierProfile = this.resolveNotifierProfile({
      victimIsNotifier: payload.victimIsNotifier ?? true,
      victimRank: notifyingVictim.victimRank,
      victimGender: notifyingVictim.victimGender,
      victimAgeRange: notifyingVictim.victimAgeRange,
      notifierRank: payload.notifierRank,
      notifierGender: payload.notifierGender,
      notifierAgeRange: payload.notifierAgeRange,
    });
    const occurrenceForms = primaryVictim.occurrenceForms;

    const participants = await resolveParticipants(payload, victims, (saram) =>
      this.lookupMilitary(saram, user, workflowContext),
    );
    const createData = {
      complaintType,
      notifierType: payload.notifierType ?? 'VITIMA',
      status,
      procedureType,
      processOpened,
      processNotOpenedReason,
      reportedAt,
      incidentDate,
      aggressorRank: this.cleanText(payload.aggressorRank),
      aggressorGender: payload.aggressorGender,
      aggressorAgeRange: this.cleanOptional(payload.aggressorAgeRange),
      victimRank,
      victimGender,
      victimAgeRange,
      victims,
      victimIsNotifier: notifierProfile.victimIsNotifier,
      notifierRank: notifierProfile.notifierRank,
      notifierGender: notifierProfile.notifierGender,
      notifierAgeRange: notifierProfile.notifierAgeRange,
      detailedViolenceType: detailedViolenceTypes[0] ?? null,
      detailedViolenceTypes:
        payload.detailedViolenceTypes === undefined
          ? undefined
          : detailedViolenceTypes,
      harassmentContext: this.cleanOptional(payload.harassmentContext),
      occurrenceLocation: this.cleanOptional(payload.occurrenceLocation),
      incidentFrequency: primaryVictim.incidentFrequency,
      hierarchicalFunctionalRelation:
        primaryVictim.hierarchicalFunctionalRelation,
      occurrenceForm: occurrenceForms[0] ?? null,
      occurrenceForms,
      administrativeProcedure:
        processOpened === false
          ? null
          : this.cleanOptional(payload.administrativeProcedure),
      procedureCurrentSituation,
      retaliationReported: this.cleanOptional(payload.retaliationReported),
      retaliationAgainst: this.cleanOptional(payload.retaliationAgainst),
      evidenceCount: payload.evidenceCount ?? 0,
      evidenceSummary: this.cleanOptional(payload.evidenceSummary),
      confidentialityTermSigned: payload.confidentialityTermSigned ?? false,
      confidentialityHandlingNotes: this.cleanOptional(
        payload.confidentialityHandlingNotes,
      ),
      cpcaMembersExcludedFromInquiry:
        payload.cpcaMembersExcludedFromInquiry ?? true,
      immediateProtectionMeasures: this.cleanOptional(
        payload.immediateProtectionMeasures,
      ),
      privateSupportActions: this.cleanOptional(payload.privateSupportActions),
      psychologicalSupportProvided:
        payload.psychologicalSupportProvided ?? false,
      medicalSupportProvided: payload.medicalSupportProvided ?? false,
      socialSupportProvided: payload.socialSupportProvided ?? false,
      legalSupportProvided: payload.legalSupportProvided ?? false,
      contactRestrictionApplied: payload.contactRestrictionApplied ?? false,
      preliminaryAnalysis: this.cleanOptional(payload.preliminaryAnalysis),
      preliminaryReportGenerated:
        processOpened === false
          ? false
          : (payload.preliminaryReportGenerated ?? false),
      preliminaryReportDate:
        processOpened === false
          ? null
          : (this.parseOptionalIsoDateInput(
              payload.preliminaryReportDate,
              'preliminaryReportDate',
            ) ?? null),
      procedureReference:
        processOpened === false
          ? null
          : this.cleanOptional(payload.procedureReference),
      procedureStartDate,
      procedureEndDate,
      subsequentProcedureOpened,
      subsequentProcedureNotOpenedReason,
      subsequentProcedureType,
      subsequentProcedureStatus,
      subsequentProcedureReference,
      subsequentProcedureCurrentSituation,
      subsequentProcedureStartDate,
      subsequentProcedureEndDate,
      procedureNotes:
        processOpened === false
          ? null
          : this.cleanOptional(payload.procedureNotes),
      womenLedHandlingPrioritized:
        payload.womenLedHandlingPrioritized === undefined
          ? null
          : payload.womenLedHandlingPrioritized,
      victimAccusedSeparationEvaluated:
        payload.victimAccusedSeparationEvaluated ?? false,
      victimAccusedSeparationApplied:
        payload.victimAccusedSeparationApplied ?? false,
      accusedDefenseEnsured: payload.accusedDefenseEnsured ?? false,
      outcomeSummary: this.cleanOptional(payload.outcomeSummary),
      archiveReason,
      notifierFeedbackSummary: this.cleanOptional(
        payload.notifierFeedbackSummary,
      ),
      victimFeedbackSummary: this.cleanOptional(payload.victimFeedbackSummary),
      notifierFeedbackDate:
        this.parseOptionalIsoDateInput(
          payload.notifierFeedbackDate,
          'notifierFeedbackDate',
        ) ?? null,
      victimFeedbackDate:
        this.parseOptionalIsoDateInput(
          payload.victimFeedbackDate,
          'victimFeedbackDate',
        ) ?? null,
      victimInformedOfOutcome: payload.victimInformedOfOutcome ?? false,
      accusedInformedOfOutcome: payload.accusedInformedOfOutcome ?? false,
      retaliationRisk: payload.retaliationRisk ?? false,
      retaliationNotes: this.cleanOptional(payload.retaliationNotes),
      outsourcedAccused: payload.outsourcedAccused ?? false,
      contractorReferralDate:
        this.parseOptionalIsoDateInput(
          payload.contractorReferralDate,
          'contractorReferralDate',
        ) ?? null,
      contractorFollowUpNotes: this.cleanOptional(
        payload.contractorFollowUpNotes,
      ),
      archivedAt: status === 'CONCLUDED' ? new Date() : null,
    } as const;

    let created: any = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const nextCaseNumber = await this.generateCaseNumber(
        cpcaManagerLocalityCode ?? locality.code ?? 'OM',
        workflowContext.caseNumberPrefix,
      );
      try {
        created = await complaintModel.create({
          data: {
            caseNumber: nextCaseNumber,
            workflowScope: workflowContext.workflowScope,
            om: { connect: { id: localityId } },
            createdBy: { connect: { id: actorId } },
            updatedBy: { connect: { id: actorId } },
            ...createData,
            participants: { create: participants.rows },
          },
          include: {
            participants: true,
            om: { select: { id: true, code: true, name: true } },
            locality: { select: { id: true, code: true, name: true } },
          },
        });
        break;
      } catch (error) {
        if (this.isCaseNumberConflict(error)) {
          continue;
        }
        throw error;
      }
    }
    if (!created) {
      throwError('VALIDATION_ERROR', {
        reason: 'CASE_NUMBER_GENERATION_FAILED',
      });
    }

    await historyModel.create({
      data: {
        complaintCaseId: created.id,
        fromStatus: null,
        toStatus: status,
        fromProcedure: null,
        toProcedure: procedureType,
        note: 'Registro inicial da notificação.',
        changedById: actorId,
      },
    });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'create',
      entityId: created.id,
      diffJson: {
        omId: created.omId,
        caseNumber: created.caseNumber,
        workflowScope: workflowContext.workflowScope,
        complaintType: created.complaintType,
        detailedViolenceType: created.detailedViolenceType,
        detailedViolenceTypes: readComplaintViolenceTypes(created),
        status: created.status,
        procedureType: created.procedureType,
        reportedAt: created.reportedAt,
        insertedFields: this.buildComplaintCaseInsertedFields(created),
      },
    });

    return this.serializeComplaint(created, user);
  }

  async update(
    id: string,
    payload: UpdateCpcaCaseDto,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const historyModel = (this.prisma as any).cpcComplaintStatusHistory;
    const actorId = this.requireUserId(user);

    const current = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        omId: true,
        localityId: true,
        caseNumber: true,
        workflowScope: true,
        reportedAt: true,
        incidentDate: true,
        complaintType: true,
        notifierType: true,
        aggressorRank: true,
        aggressorGender: true,
        aggressorAgeRange: true,
        evidenceSummary: true,
        victimIsNotifier: true,
        victimRank: true,
        victims: true,
        participants: true,
        participantVersion: true,
        victimGender: true,
        victimAgeRange: true,
        notifierRank: true,
        notifierGender: true,
        notifierAgeRange: true,
        detailedViolenceType: true,
        detailedViolenceTypes: true,
        harassmentContext: true,
        occurrenceLocation: true,
        incidentFrequency: true,
        hierarchicalFunctionalRelation: true,
        occurrenceForm: true,
        occurrenceForms: true,
        administrativeProcedure: true,
        retaliationReported: true,
        retaliationAgainst: true,
        evidenceCount: true,
        confidentialityTermSigned: true,
        confidentialityHandlingNotes: true,
        cpcaMembersExcludedFromInquiry: true,
        immediateProtectionMeasures: true,
        privateSupportActions: true,
        psychologicalSupportProvided: true,
        medicalSupportProvided: true,
        socialSupportProvided: true,
        legalSupportProvided: true,
        contactRestrictionApplied: true,
        status: true,
        procedureType: true,
        processOpened: true,
        processNotOpenedReason: true,
        procedureCurrentSituation: true,
        preliminaryAnalysis: true,
        preliminaryReportGenerated: true,
        preliminaryReportDate: true,
        procedureReference: true,
        procedureStartDate: true,
        procedureEndDate: true,
        subsequentProcedureOpened: true,
        subsequentProcedureNotOpenedReason: true,
        subsequentProcedureType: true,
        subsequentProcedureStatus: true,
        subsequentProcedureReference: true,
        subsequentProcedureCurrentSituation: true,
        subsequentProcedureStartDate: true,
        subsequentProcedureEndDate: true,
        procedureNotes: true,
        womenLedHandlingPrioritized: true,
        victimAccusedSeparationEvaluated: true,
        victimAccusedSeparationApplied: true,
        outsourcedAccused: true,
        contractorReferralDate: true,
        contractorFollowUpNotes: true,
        accusedDefenseEnsured: true,
        outcomeSummary: true,
        archiveReason: true,
        notifierFeedbackSummary: true,
        victimFeedbackSummary: true,
        notifierFeedbackDate: true,
        victimFeedbackDate: true,
        victimInformedOfOutcome: true,
        accusedInformedOfOutcome: true,
        retaliationRisk: true,
        retaliationNotes: true,
        archivedAt: true,
        validationVersion: true,
        validatedAt: true,
        validatedById: true,
        validatedByName: true,
        validatedByEmail: true,
        updatedAt: true,
      },
    });
    if (!current) throwError('NOT_FOUND');
    if (current.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }

    await this.assertCaseAccess(
      {
        localityId: current.omId ?? current.localityId ?? '',
        caseNumber: current.caseNumber,
      },
      user,
      workflowContext,
    );

    const reportedAt = this.resolveRequiredComplaintDate(
      payload.reportedAt,
      'reportedAt',
      current.reportedAt,
    );
    const incidentDate = this.resolveRequiredComplaintDate(
      payload.incidentDate,
      'incidentDate',
      current.incidentDate,
    );

    const currentViolenceTypes = readComplaintViolenceTypes(current);
    const usesViolenceTypesList =
      payload.detailedViolenceTypes !== undefined ||
      Boolean(current.detailedViolenceTypes?.length);
    let requestedViolenceTypes: string[] | undefined;
    if (payload.detailedViolenceTypes !== undefined) {
      requestedViolenceTypes = this.cleanMultiSelect(
        payload.detailedViolenceTypes,
      );
    } else if (payload.detailedViolenceType !== undefined) {
      const requestedType = this.cleanOptional(payload.detailedViolenceType);
      requestedViolenceTypes =
        requestedType === currentViolenceTypes[0]
          ? currentViolenceTypes
          : this.cleanMultiSelect(requestedType);
    }
    if (requestedViolenceTypes) {
      this.assertSelectableDetailedViolenceTypes(
        requestedViolenceTypes,
        currentViolenceTypes,
      );
    }
    const inferredComplaintType = usesViolenceTypesList
      ? inferComplaintType(requestedViolenceTypes ?? currentViolenceTypes)
      : undefined;

    const targetLocalityIdRaw = payload.omId ?? payload.localityId;
    const nextLocalityId = targetLocalityIdRaw
      ? await this.resolveTargetLocalityId(
          targetLocalityIdRaw,
          user,
          workflowContext,
        )
      : (current.omId ?? current.localityId ?? null);

    const requestedNextProcedure =
      payload.procedureType ?? current.procedureType;
    const inferredNextProcessOpened =
      requestedNextProcedure !== 'NOT_DEFINED' ? true : null;
    const nextProcessOpened =
      payload.processOpened === undefined
        ? (current.processOpened ?? inferredNextProcessOpened)
        : (payload.processOpened ?? inferredNextProcessOpened);
    const nextProcessNotOpenedReason =
      nextProcessOpened === false
        ? payload.processNotOpenedReason === undefined
          ? this.cleanOptional(current.processNotOpenedReason)
          : this.cleanOptional(payload.processNotOpenedReason)
        : null;
    const nextProcedureCurrentSituation =
      nextProcessOpened === false
        ? null
        : payload.procedureCurrentSituation === undefined
          ? this.cleanOptional(current.procedureCurrentSituation)
          : this.cleanOptional(payload.procedureCurrentSituation);
    const nextStatus = syncWorkflowStatusWithProcedureSituation({
      status: payload.status ?? current.status,
      procedureCurrentSituation: nextProcedureCurrentSituation,
    });
    const hasArchiveResult =
      payload.status === 'ARCHIVED' ||
      isArchiveProcedureSituation(nextProcedureCurrentSituation);
    const nextProcedure =
      nextProcessOpened === false ? 'NOT_DEFINED' : requestedNextProcedure;
    this.assertStatusTransition(
      current.status,
      nextStatus,
      nextProcedureCurrentSituation,
      nextProcessOpened === true,
    );
    const nextComplaintType =
      inferredComplaintType ?? payload.complaintType ?? current.complaintType;
    const nextConfidentialityTermSigned =
      payload.confidentialityTermSigned ?? current.confidentialityTermSigned;
    const nextPreliminaryReportGenerated =
      nextProcessOpened === false
        ? false
        : (payload.preliminaryReportGenerated ??
          current.preliminaryReportGenerated);
    const nextPreliminaryReportDate =
      nextProcessOpened === false
        ? null
        : payload.preliminaryReportDate === undefined
          ? current.preliminaryReportDate
          : this.parseOptionalIsoDateInput(
              payload.preliminaryReportDate,
              'preliminaryReportDate',
            );
    const nextProcedureStartDate =
      nextProcessOpened === false
        ? null
        : payload.procedureStartDate === undefined
          ? current.procedureStartDate
          : this.parseOptionalIsoDateInput(
              payload.procedureStartDate,
              'procedureStartDate',
            );
    this.assertProcessOpeningConsistency(
      nextProcessOpened,
      nextProcessNotOpenedReason,
      requestedNextProcedure,
      nextProcedureStartDate,
    );
    const nextProcedureEndDate =
      nextProcessOpened === false
        ? null
        : payload.procedureEndDate === undefined
          ? current.procedureEndDate
          : this.parseOptionalIsoDateInput(
              payload.procedureEndDate,
              'procedureEndDate',
            );
    this.assertProcedureDateRange(nextProcedureStartDate, nextProcedureEndDate);
    const canHaveSubsequentProcedure =
      nextProcessOpened === true && nextProcedure === 'SINDICANCIA';
    const nextSubsequentProcedureOpened = canHaveSubsequentProcedure
      ? payload.subsequentProcedureOpened === undefined
        ? current.subsequentProcedureOpened
        : payload.subsequentProcedureOpened
      : null;
    const nextSubsequentProcedureNotOpenedReason =
      nextSubsequentProcedureOpened === false
        ? payload.subsequentProcedureNotOpenedReason === undefined
          ? this.cleanOptional(current.subsequentProcedureNotOpenedReason)
          : this.cleanOptional(payload.subsequentProcedureNotOpenedReason)
        : null;
    const nextSubsequentProcedureType =
      nextSubsequentProcedureOpened === true
        ? payload.subsequentProcedureType === undefined
          ? this.cleanOptional(current.subsequentProcedureType)
          : this.cleanOptional(payload.subsequentProcedureType)
        : null;
    const nextSubsequentProcedureCurrentSituation =
      nextSubsequentProcedureOpened === true
        ? payload.subsequentProcedureCurrentSituation === undefined
          ? this.cleanOptional(current.subsequentProcedureCurrentSituation)
          : this.cleanOptional(payload.subsequentProcedureCurrentSituation)
        : null;
    const nextSubsequentProcedureStatus =
      nextSubsequentProcedureOpened === true
        ? syncWorkflowStatusWithProcedureSituation({
            status:
              payload.subsequentProcedureStatus === undefined
                ? current.subsequentProcedureStatus
                : payload.subsequentProcedureStatus,
            procedureCurrentSituation: nextSubsequentProcedureCurrentSituation,
          })
        : null;
    const nextSubsequentProcedureReference =
      nextSubsequentProcedureOpened === true
        ? payload.subsequentProcedureReference === undefined
          ? this.cleanOptional(current.subsequentProcedureReference)
          : this.cleanOptional(payload.subsequentProcedureReference)
        : null;
    const nextSubsequentProcedureStartDate =
      nextSubsequentProcedureOpened === true
        ? payload.subsequentProcedureStartDate === undefined
          ? current.subsequentProcedureStartDate
          : this.parseOptionalIsoDateInput(
              payload.subsequentProcedureStartDate,
              'subsequentProcedureStartDate',
            )
        : null;
    const nextSubsequentProcedureEndDate =
      nextSubsequentProcedureOpened === true
        ? payload.subsequentProcedureEndDate === undefined
          ? current.subsequentProcedureEndDate
          : this.parseOptionalIsoDateInput(
              payload.subsequentProcedureEndDate,
              'subsequentProcedureEndDate',
            )
        : null;
    this.assertSubsequentProcedureConsistency({
      mainProcedureType: nextProcedure,
      opened: nextSubsequentProcedureOpened,
      notOpenedReason: nextSubsequentProcedureNotOpenedReason,
      procedureType: nextSubsequentProcedureType,
      startDate: nextSubsequentProcedureStartDate,
      endDate: nextSubsequentProcedureEndDate,
    });
    const nextVictimAccusedSeparationEvaluated =
      payload.victimAccusedSeparationEvaluated ??
      current.victimAccusedSeparationEvaluated;
    const nextVictimAccusedSeparationApplied =
      payload.victimAccusedSeparationApplied ??
      current.victimAccusedSeparationApplied;
    const nextOutsourcedAccused =
      payload.outsourcedAccused ?? current.outsourcedAccused;
    const nextContractorReferralDate =
      payload.contractorReferralDate === undefined
        ? current.contractorReferralDate
        : this.parseOptionalIsoDateInput(
            payload.contractorReferralDate,
            'contractorReferralDate',
          );
    const nextAccusedDefenseEnsured =
      payload.accusedDefenseEnsured ?? current.accusedDefenseEnsured;
    const nextOutcomeSummary =
      payload.outcomeSummary === undefined
        ? current.outcomeSummary
        : this.cleanOptional(payload.outcomeSummary);
    const nextArchiveReason =
      hasArchiveResult || current.archiveReason
        ? payload.archiveReason === undefined
          ? this.cleanOptional(current.archiveReason)
          : this.cleanOptional(payload.archiveReason)
        : null;
    if (
      user?.executiveHidePii &&
      (payload.accusedIdentity ||
        payload.victims?.some((row) => row.identity) ||
        payload.evidenceSummary !== undefined)
    ) {
      throwError('RBAC_FORBIDDEN');
    }
    const victims = resolveComplaintVictims(payload, current);
    const participants = await resolveParticipants(
      payload,
      victims,
      (saram) => this.lookupMilitary(saram, user, workflowContext),
      current,
    );
    if (user?.executiveHidePii && participants.changed)
      throwError('RBAC_FORBIDDEN');
    if (
      payload.participantVersion !== undefined &&
      payload.participantVersion !== current.participantVersion
    ) {
      throwError('VALIDATION_ERROR', { reason: 'PARTICIPANTS_CHANGED' });
    }
    const primaryVictim = victims[0];
    const notifyingVictim =
      victims.find((victim) => victim.isNotifier) ?? primaryVictim;
    const nextVictimRank = primaryVictim.victimRank;
    if (!nextVictimRank) {
      throwError('VALIDATION_ERROR', {
        field: 'victimRank',
        reason: 'required',
      });
    }
    const nextVictimGender = primaryVictim.victimGender;
    const nextVictimAgeRange = primaryVictim.victimAgeRange;
    const notifierProfile = this.resolveNotifierProfile({
      victimIsNotifier: payload.victimIsNotifier ?? current.victimIsNotifier,
      victimRank: notifyingVictim.victimRank,
      victimGender: notifyingVictim.victimGender,
      victimAgeRange: notifyingVictim.victimAgeRange,
      notifierRank:
        payload.notifierRank === undefined
          ? current.notifierRank
          : payload.notifierRank,
      notifierGender:
        payload.notifierGender === undefined
          ? current.notifierGender
          : payload.notifierGender,
      notifierAgeRange:
        payload.notifierAgeRange === undefined
          ? current.notifierAgeRange
          : payload.notifierAgeRange,
    });
    const nextOccurrenceForms = primaryVictim.occurrenceForms;
    const nextEvidenceSummary =
      payload.evidenceSummary === undefined
        ? current.evidenceSummary
        : this.cleanOptional(payload.evidenceSummary);

    this.assertIcaConsistency({
      status: hasArchiveResult ? 'ARCHIVED' : nextStatus,
      complaintType: nextComplaintType,
      confidentialityTermSigned: nextConfidentialityTermSigned,
      preliminaryReportGenerated: nextPreliminaryReportGenerated,
      preliminaryReportDate: nextPreliminaryReportDate,
      victimAccusedSeparationEvaluated: nextVictimAccusedSeparationEvaluated,
      victimAccusedSeparationApplied: nextVictimAccusedSeparationApplied,
      outsourcedAccused: nextOutsourcedAccused,
      contractorReferralDate: nextContractorReferralDate,
      outcomeSummary: nextOutcomeSummary,
      archiveReason: nextArchiveReason,
      accusedDefenseEnsured: nextAccusedDefenseEnsured,
      procedureCurrentSituation: nextProcedureCurrentSituation,
    });

    const updateOperation = complaintModel.update({
      where: { id, participantVersion: current.participantVersion },
      data: {
        om: nextLocalityId ? { connect: { id: nextLocalityId } } : undefined,
        locality: { disconnect: true },
        complaintType: inferredComplaintType ?? payload.complaintType,
        notifierType: payload.notifierType,
        status: nextStatus,
        procedureType: nextProcedure,
        processOpened: nextProcessOpened,
        processNotOpenedReason: nextProcessNotOpenedReason,
        reportedAt: payload.reportedAt === undefined ? undefined : reportedAt,
        incidentDate:
          payload.incidentDate === undefined ? undefined : incidentDate,
        aggressorRank: payload.aggressorRank
          ? this.cleanText(payload.aggressorRank)
          : undefined,
        aggressorGender: payload.aggressorGender,
        aggressorAgeRange:
          payload.aggressorAgeRange !== undefined
            ? this.cleanOptional(payload.aggressorAgeRange)
            : undefined,
        victimRank: nextVictimRank,
        victimGender: nextVictimGender,
        victimAgeRange: nextVictimAgeRange,
        victims,
        ...(participants.changed && {
          participants: { deleteMany: {}, create: participants.rows },
          participantVersion: { increment: 1 },
        }),
        victimIsNotifier: notifierProfile.victimIsNotifier,
        notifierRank: notifierProfile.notifierRank,
        notifierGender: notifierProfile.notifierGender,
        notifierAgeRange: notifierProfile.notifierAgeRange,
        detailedViolenceType: requestedViolenceTypes
          ? (requestedViolenceTypes[0] ?? null)
          : undefined,
        detailedViolenceTypes: usesViolenceTypesList
          ? requestedViolenceTypes
          : undefined,
        harassmentContext:
          payload.harassmentContext !== undefined
            ? this.cleanOptional(payload.harassmentContext)
            : undefined,
        occurrenceLocation:
          payload.occurrenceLocation !== undefined
            ? this.cleanOptional(payload.occurrenceLocation)
            : undefined,
        incidentFrequency: primaryVictim.incidentFrequency,
        hierarchicalFunctionalRelation:
          primaryVictim.hierarchicalFunctionalRelation,
        occurrenceForm:
          nextOccurrenceForms !== undefined
            ? (nextOccurrenceForms[0] ?? null)
            : undefined,
        occurrenceForms:
          nextOccurrenceForms !== undefined ? nextOccurrenceForms : undefined,
        administrativeProcedure:
          nextProcessOpened === false
            ? null
            : payload.administrativeProcedure !== undefined
              ? this.cleanOptional(payload.administrativeProcedure)
              : undefined,
        procedureCurrentSituation: nextProcedureCurrentSituation,
        retaliationReported:
          payload.retaliationReported !== undefined
            ? this.cleanOptional(payload.retaliationReported)
            : undefined,
        retaliationAgainst:
          payload.retaliationAgainst !== undefined
            ? this.cleanOptional(payload.retaliationAgainst)
            : undefined,
        evidenceCount: payload.evidenceCount,
        evidenceSummary:
          payload.evidenceSummary !== undefined
            ? nextEvidenceSummary
            : undefined,
        confidentialityTermSigned: payload.confidentialityTermSigned,
        confidentialityHandlingNotes:
          payload.confidentialityHandlingNotes !== undefined
            ? this.cleanOptional(payload.confidentialityHandlingNotes)
            : undefined,
        cpcaMembersExcludedFromInquiry: payload.cpcaMembersExcludedFromInquiry,
        immediateProtectionMeasures:
          payload.immediateProtectionMeasures !== undefined
            ? this.cleanOptional(payload.immediateProtectionMeasures)
            : undefined,
        privateSupportActions:
          payload.privateSupportActions !== undefined
            ? this.cleanOptional(payload.privateSupportActions)
            : undefined,
        psychologicalSupportProvided: payload.psychologicalSupportProvided,
        medicalSupportProvided: payload.medicalSupportProvided,
        socialSupportProvided: payload.socialSupportProvided,
        legalSupportProvided: payload.legalSupportProvided,
        contactRestrictionApplied: payload.contactRestrictionApplied,
        preliminaryAnalysis:
          payload.preliminaryAnalysis !== undefined
            ? this.cleanOptional(payload.preliminaryAnalysis)
            : undefined,
        preliminaryReportGenerated: nextPreliminaryReportGenerated,
        preliminaryReportDate:
          nextProcessOpened === false
            ? null
            : payload.preliminaryReportDate !== undefined
              ? this.parseOptionalIsoDateInput(
                  payload.preliminaryReportDate,
                  'preliminaryReportDate',
                )
              : undefined,
        procedureReference:
          nextProcessOpened === false
            ? null
            : payload.procedureReference !== undefined
              ? this.cleanOptional(payload.procedureReference)
              : undefined,
        procedureStartDate: nextProcedureStartDate,
        procedureEndDate: nextProcedureEndDate,
        subsequentProcedureOpened: nextSubsequentProcedureOpened,
        subsequentProcedureNotOpenedReason:
          nextSubsequentProcedureNotOpenedReason,
        subsequentProcedureType: nextSubsequentProcedureType,
        subsequentProcedureStatus: nextSubsequentProcedureStatus,
        subsequentProcedureReference: nextSubsequentProcedureReference,
        subsequentProcedureCurrentSituation:
          nextSubsequentProcedureCurrentSituation,
        subsequentProcedureStartDate: nextSubsequentProcedureStartDate,
        subsequentProcedureEndDate: nextSubsequentProcedureEndDate,
        procedureNotes:
          nextProcessOpened === false
            ? null
            : payload.procedureNotes !== undefined
              ? this.cleanOptional(payload.procedureNotes)
              : undefined,
        womenLedHandlingPrioritized: payload.womenLedHandlingPrioritized,
        victimAccusedSeparationEvaluated:
          payload.victimAccusedSeparationEvaluated,
        victimAccusedSeparationApplied: payload.victimAccusedSeparationApplied,
        accusedDefenseEnsured: payload.accusedDefenseEnsured,
        outcomeSummary:
          payload.outcomeSummary !== undefined
            ? this.cleanOptional(payload.outcomeSummary)
            : undefined,
        archiveReason: nextArchiveReason,
        notifierFeedbackSummary:
          payload.notifierFeedbackSummary !== undefined
            ? this.cleanOptional(payload.notifierFeedbackSummary)
            : undefined,
        victimFeedbackSummary:
          payload.victimFeedbackSummary !== undefined
            ? this.cleanOptional(payload.victimFeedbackSummary)
            : undefined,
        notifierFeedbackDate:
          payload.notifierFeedbackDate !== undefined
            ? this.parseOptionalIsoDateInput(
                payload.notifierFeedbackDate,
                'notifierFeedbackDate',
              )
            : undefined,
        victimFeedbackDate:
          payload.victimFeedbackDate !== undefined
            ? this.parseOptionalIsoDateInput(
                payload.victimFeedbackDate,
                'victimFeedbackDate',
              )
            : undefined,
        victimInformedOfOutcome: payload.victimInformedOfOutcome,
        accusedInformedOfOutcome: payload.accusedInformedOfOutcome,
        retaliationRisk: payload.retaliationRisk,
        retaliationNotes:
          payload.retaliationNotes !== undefined
            ? this.cleanOptional(payload.retaliationNotes)
            : undefined,
        outsourcedAccused: payload.outsourcedAccused,
        contractorReferralDate:
          payload.contractorReferralDate !== undefined
            ? this.parseOptionalIsoDateInput(
                payload.contractorReferralDate,
                'contractorReferralDate',
              )
            : undefined,
        contractorFollowUpNotes:
          payload.contractorFollowUpNotes !== undefined
            ? this.cleanOptional(payload.contractorFollowUpNotes)
            : undefined,
        archivedAt:
          payload.archivedAt !== undefined
            ? this.parseOptionalIsoDateInput(payload.archivedAt, 'archivedAt')
            : nextStatus === 'CONCLUDED'
              ? (current.archivedAt ?? new Date())
              : undefined,
        updatedBy: { connect: { id: actorId } },
      },
      include: {
        participants: true,
        om: { select: { id: true, code: true, name: true } },
        locality: { select: { id: true, code: true, name: true } },
      },
    });
    const updated = await updateOperation.catch((error: unknown) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throwError('VALIDATION_ERROR', { reason: 'PARTICIPANTS_CHANGED' });
      }
      throw error;
    });

    const changedFields = this.buildComplaintCaseAuditChanges(current, updated);
    if (participants.changed) {
      changedFields.push({
        field: 'participants',
        label: 'Identificação dos envolvidos',
        type: 'modified',
        previous: null,
        next: null,
      });
    }
    const shouldInvalidateValidation =
      workflowContext.workflowScope === 'CPCA' &&
      Boolean(current.validatedAt) &&
      changedFields.length > 0;
    const finalUpdated = shouldInvalidateValidation
      ? await complaintModel.update({
          where: { id },
          data: {
            validationVersion: { increment: 1 },
            validatedAt: null,
            validatedById: null,
            validatedByName: null,
            validatedByEmail: null,
          },
          include: {
            participants: true,
            om: { select: { id: true, code: true, name: true } },
            locality: { select: { id: true, code: true, name: true } },
          },
        })
      : updated;

    if (
      current.status !== nextStatus ||
      current.procedureType !== nextProcedure
    ) {
      await historyModel.create({
        data: {
          complaintCaseId: id,
          fromStatus: current.status,
          toStatus: nextStatus,
          fromProcedure: current.procedureType,
          toProcedure: nextProcedure,
          note: this.cleanOptional(payload.statusChangeNote),
          changedById: actorId,
        },
      });
    }

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'update',
      entityId: id,
      diffJson: {
        omId: finalUpdated.omId,
        caseNumber: finalUpdated.caseNumber,
        workflowScope: workflowContext.workflowScope,
        status: finalUpdated.status,
        procedureType: finalUpdated.procedureType,
        complaintType: finalUpdated.complaintType,
        detailedViolenceType: finalUpdated.detailedViolenceType,
        detailedViolenceTypes: readComplaintViolenceTypes(finalUpdated),
        changedFields,
        validationInvalidated: shouldInvalidateValidation,
        validationVersion: finalUpdated.validationVersion,
      },
    });

    return {
      ...this.serializeComplaint(finalUpdated, user),
    };
  }

  async validateComplaintCase(
    id: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    if (workflowContext.workflowScope !== 'CPCA') {
      throwError('RBAC_FORBIDDEN');
    }
    this.assertCanValidateComplaint(user);
    const actorId = this.requireUserId(user);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const validationLogModel = (this.prisma as any).cpcComplaintValidationLog;

    const current = await complaintModel.findUnique({
      where: { id },
      include: {
        om: { select: { id: true, code: true, name: true } },
        locality: { select: { id: true, code: true, name: true } },
        validationLogs: {
          orderBy: { validatedAt: 'desc' },
          take: 20,
          include: {
            validatedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });
    if (!current) throwError('NOT_FOUND');
    if (current.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }

    await this.assertCaseAccess(
      {
        localityId: current.omId ?? current.localityId ?? '',
        caseNumber: current.caseNumber,
      },
      user,
      workflowContext,
    );

    if (current.validatedAt) {
      return {
        ...this.serializeComplaint(current, user),
        alreadyValidated: true,
      };
    }

    const validatedAt = new Date();
    await validationLogModel.create({
      data: {
        complaintCaseId: id,
        validationVersion: Number(current.validationVersion ?? 0),
        validatedById: actorId,
        validatedByName: String(user?.name ?? '').trim() || 'Militar',
        validatedByEmail: this.normalizeEmail(user?.email),
        validatedAt,
        caseUpdatedAt: current.updatedAt ?? null,
      },
    });

    const updated = await complaintModel.update({
      where: { id },
      data: {
        validatedAt,
        validatedById: actorId,
        validatedByName: String(user?.name ?? '').trim() || 'Militar',
        validatedByEmail: this.normalizeEmail(user?.email),
      },
      include: {
        om: { select: { id: true, code: true, name: true } },
        locality: { select: { id: true, code: true, name: true } },
        validationLogs: {
          orderBy: { validatedAt: 'desc' },
          take: 20,
          include: {
            validatedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'validation',
      entityId: id,
      diffJson: {
        omId: updated.omId,
        caseNumber: updated.caseNumber,
        workflowScope: workflowContext.workflowScope,
        status: updated.status,
        procedureType: updated.procedureType,
        complaintType: updated.complaintType,
        detailedViolenceType: updated.detailedViolenceType,
        detailedViolenceTypes: readComplaintViolenceTypes(updated),
        validationVersion: updated.validationVersion,
        validatedAt,
        validatedById: actorId,
        validatedByName: String(user?.name ?? '').trim() || 'Militar',
      },
    });

    return {
      ...this.serializeComplaint(updated, user),
      alreadyValidated: false,
    };
  }

  async remove(
    id: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;

    const current = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        workflowScope: true,
        caseNumber: true,
        omId: true,
        localityId: true,
        complaintType: true,
        status: true,
        procedureType: true,
        detailedViolenceType: true,
        detailedViolenceTypes: true,
      },
    });
    if (!current) throwError('NOT_FOUND');
    if (current.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }

    await this.assertCaseAccess(
      {
        localityId: current.omId ?? current.localityId ?? '',
        caseNumber: current.caseNumber,
      },
      user,
      workflowContext,
    );

    await complaintModel.delete({ where: { id } });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'delete',
      entityId: current.id,
      diffJson: {
        omId: current.omId,
        caseNumber: current.caseNumber,
        workflowScope: workflowContext.workflowScope,
        complaintType: current.complaintType,
        detailedViolenceType: current.detailedViolenceType,
        detailedViolenceTypes: readComplaintViolenceTypes(current),
        status: current.status,
        procedureType: current.procedureType,
      },
    });

    return { ok: true };
  }

  async createCipavdThread(
    id: string,
    payload: { text: string; isPending?: boolean },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canCreateThread) {
      throwError('RBAC_FORBIDDEN');
    }

    const text = this.cleanText(payload.text);
    if (!text) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }

    const actorId = this.requireUserId(user);
    const isPending = payload.isPending !== false;
    const threadType = isPending ? 'PENDENCY' : 'NOTE';
    const threadStatus = isPending ? 'OPEN' : 'CLOSED';
    const now = new Date();

    const transactionResult = await this.prisma.$transaction(
      async (tx: any) => {
        const thread = await tx.cpcComplaintCipavdThread.create({
          data: {
            complaintCaseId: complaint.id,
            type: threadType,
            status: threadStatus,
            createdById: actorId,
            lastMessageAt: now,
          },
        });

        await tx.cpcComplaintCipavdMessage.create({
          data: {
            threadId: thread.id,
            body: text,
            createdById: actorId,
            authorKind: 'MANAGEMENT',
            type: 'MESSAGE',
          },
        });

        const validationInvalidated = isPending
          ? await this.invalidateComplaintValidationIfValidated(complaint, tx)
          : false;

        const createdThread = await tx.cpcComplaintCipavdThread.findUnique({
          where: { id: thread.id },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            resolvedBy: { select: { id: true, name: true, email: true } },
            closedBy: { select: { id: true, name: true, email: true } },
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                createdBy: { select: { id: true, name: true, email: true } },
              },
            },
          },
        });

        return {
          thread: createdThread,
          validationInvalidated,
        };
      },
    );
    const created = transactionResult.thread;

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: isPending ? 'cipavd_pendency_create' : 'cipavd_comment_create',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId: created?.id,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
        validationInvalidated: transactionResult.validationInvalidated,
      },
    });

    if (isPending) {
      await this.notifyCpcaPresidentOfPendency({
        complaint,
        threadId: String(created?.id ?? ''),
        text,
        actorName: user?.name ?? user?.email ?? null,
        createdAt: created?.createdAt ?? now,
        context: workflowContext,
      });
    }

    return this.serializeCipavdThread(created);
  }

  async resolveCipavdThread(
    id: string,
    threadId: string,
    payload: { text: string },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canResolvePending) {
      throwError('RBAC_FORBIDDEN');
    }

    const thread = await this.findCipavdThreadForComplaint(
      threadId,
      complaint.id,
      workflowContext,
    );
    if (thread.type !== 'PENDENCY' || thread.status !== 'OPEN') {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MUST_BE_OPEN',
      });
    }

    const text = this.cleanText(payload.text);
    if (!text) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }

    const actorId = this.requireUserId(user);
    const now = new Date();
    const transactionResult = await this.prisma.$transaction(
      async (tx: any) => {
        await tx.cpcComplaintCipavdMessage.create({
          data: {
            threadId,
            body: text,
            createdById: actorId,
            authorKind: 'PRESIDENT',
            type: 'RESOLUTION',
          },
        });

        await tx.cpcComplaintCipavdThread.update({
          where: { id: threadId },
          data: {
            status: 'RESOLVED',
            resolvedById: actorId,
            resolvedAt: now,
            lastMessageAt: now,
          },
        });

        const validationInvalidated =
          await this.invalidateComplaintValidationIfValidated(complaint, tx);

        const updatedThread = await tx.cpcComplaintCipavdThread.findUnique({
          where: { id: threadId },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            resolvedBy: { select: { id: true, name: true, email: true } },
            closedBy: { select: { id: true, name: true, email: true } },
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                createdBy: { select: { id: true, name: true, email: true } },
              },
            },
          },
        });

        return {
          thread: updatedThread,
          validationInvalidated,
        };
      },
    );
    const updated = transactionResult.thread;

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'cipavd_pendency_resolve',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
        validationInvalidated: transactionResult.validationInvalidated,
      },
    });

    return this.serializeCipavdThread(updated);
  }

  async updateCipavdThread(
    id: string,
    threadId: string,
    payload: { text: string },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canCreateThread) {
      throwError('RBAC_FORBIDDEN');
    }

    const thread = await this.findCipavdThreadForComplaint(
      threadId,
      complaint.id,
      workflowContext,
    );
    if (thread.type !== 'PENDENCY' || thread.status !== 'OPEN') {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MUST_BE_OPEN',
      });
    }

    const text = this.cleanText(payload.text);
    if (!text) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }
    const now = new Date();

    const currentMessage = await (
      this.prisma as any
    ).cpcComplaintCipavdMessage.findFirst({
      where: {
        threadId,
        authorKind: 'MANAGEMENT',
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        body: true,
      },
    });

    if (!currentMessage?.id) {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MESSAGE_NOT_FOUND',
      });
    }

    const textChanged = this.cleanText(currentMessage.body) !== text;
    const transactionResult = await this.prisma.$transaction(
      async (tx: any) => {
        await tx.cpcComplaintCipavdMessage.update({
          where: { id: currentMessage.id },
          data: { body: text },
        });

        const validationInvalidated = textChanged
          ? await this.invalidateComplaintValidationIfValidated(complaint, tx)
          : false;

        const updatedThread = await tx.cpcComplaintCipavdThread.findUnique({
          where: { id: threadId },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            resolvedBy: { select: { id: true, name: true, email: true } },
            closedBy: { select: { id: true, name: true, email: true } },
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                createdBy: { select: { id: true, name: true, email: true } },
              },
            },
          },
        });

        return {
          thread: updatedThread,
          validationInvalidated,
        };
      },
    );
    const updated = transactionResult.thread;

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'cipavd_pendency_update',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
        previousText: currentMessage.body,
        nextText: text,
        validationInvalidated: transactionResult.validationInvalidated,
      },
    });

    await this.notifyCpcaPresidentOfPendency({
      complaint,
      threadId,
      text,
      actorName: user?.name ?? user?.email ?? null,
      createdAt: now,
      event: 'updated',
      context: workflowContext,
    });

    return this.serializeCipavdThread(updated);
  }

  async reopenCipavdThread(
    id: string,
    threadId: string,
    payload: { text: string },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canReviewResolvedPendencies) {
      throwError('RBAC_FORBIDDEN');
    }

    const thread = await this.findCipavdThreadForComplaint(
      threadId,
      complaint.id,
      workflowContext,
    );
    if (thread.type !== 'PENDENCY' || thread.status !== 'RESOLVED') {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MUST_BE_RESOLVED',
      });
    }

    const text = this.cleanText(payload.text);
    if (!text) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }

    const actorId = this.requireUserId(user);
    const now = new Date();
    const transactionResult = await this.prisma.$transaction(
      async (tx: any) => {
        await tx.cpcComplaintCipavdMessage.create({
          data: {
            threadId,
            body: text,
            createdById: actorId,
            authorKind: 'MANAGEMENT',
            type: 'REOPEN',
          },
        });

        await tx.cpcComplaintCipavdThread.update({
          where: { id: threadId },
          data: {
            status: 'OPEN',
            resolvedById: null,
            resolvedAt: null,
            closedById: null,
            closedAt: null,
            reopenedCount: Number(thread.reopenedCount ?? 0) + 1,
            lastMessageAt: now,
          },
        });

        const validationInvalidated =
          await this.invalidateComplaintValidationIfValidated(complaint, tx);

        const updatedThread = await tx.cpcComplaintCipavdThread.findUnique({
          where: { id: threadId },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            resolvedBy: { select: { id: true, name: true, email: true } },
            closedBy: { select: { id: true, name: true, email: true } },
            messages: {
              orderBy: { createdAt: 'asc' },
              include: {
                createdBy: { select: { id: true, name: true, email: true } },
              },
            },
          },
        });

        return {
          thread: updatedThread,
          validationInvalidated,
        };
      },
    );
    const updated = transactionResult.thread;

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'cipavd_pendency_reopen',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
        validationInvalidated: transactionResult.validationInvalidated,
      },
    });

    await this.notifyCpcaPresidentOfPendency({
      complaint,
      threadId,
      text,
      actorName: user?.name ?? user?.email ?? null,
      createdAt: updated?.lastMessageAt ?? now,
      event: 'reopened',
      context: workflowContext,
    });

    return this.serializeCipavdThread(updated);
  }

  async removeCipavdThread(
    id: string,
    threadId: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canCreateThread) {
      throwError('RBAC_FORBIDDEN');
    }

    const thread = await this.findCipavdThreadForComplaint(
      threadId,
      complaint.id,
      workflowContext,
    );
    if (thread.type !== 'PENDENCY' || thread.status !== 'OPEN') {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MUST_BE_OPEN',
      });
    }
    if (Number(thread.reopenedCount ?? 0) > 0) {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_DELETE_WITH_HISTORY_NOT_ALLOWED',
      });
    }

    const resolvedMessage = await (
      this.prisma as any
    ).cpcComplaintCipavdMessage.findFirst({
      where: {
        threadId,
        authorKind: 'PRESIDENT',
      },
      select: { id: true },
    });
    if (resolvedMessage?.id) {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_DELETE_WITH_HISTORY_NOT_ALLOWED',
      });
    }

    await (this.prisma as any).cpcComplaintCipavdThread.delete({
      where: { id: threadId },
    });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'cipavd_pendency_delete',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
      },
    });

    return { ok: true };
  }

  async finalizeCipavdThread(
    id: string,
    threadId: string,
    payload: { text: string },
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaint = await this.findComplaintCaseForCipavdAction(
      id,
      user,
      workflowContext,
    );
    const cipavdAccess = await this.resolveCipavdAccess(complaint, user);
    if (!cipavdAccess.canReviewResolvedPendencies) {
      throwError('RBAC_FORBIDDEN');
    }

    const thread = await this.findCipavdThreadForComplaint(
      threadId,
      complaint.id,
      workflowContext,
    );
    if (thread.type !== 'PENDENCY' || thread.status !== 'RESOLVED') {
      throwError('VALIDATION_ERROR', {
        field: 'threadId',
        reason: 'PENDENCY_MUST_BE_RESOLVED',
      });
    }

    const text = this.cleanText(payload.text);
    if (!text) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }

    const actorId = this.requireUserId(user);
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx: any) => {
      await tx.cpcComplaintCipavdMessage.create({
        data: {
          threadId,
          body: text,
          createdById: actorId,
          authorKind: 'MANAGEMENT',
          type: 'FINALIZATION',
        },
      });

      await tx.cpcComplaintCipavdThread.update({
        where: { id: threadId },
        data: {
          status: 'CLOSED',
          closedById: actorId,
          closedAt: now,
          lastMessageAt: now,
        },
      });

      return tx.cpcComplaintCipavdThread.findUnique({
        where: { id: threadId },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
          resolvedBy: { select: { id: true, name: true, email: true } },
          closedBy: { select: { id: true, name: true, email: true } },
          messages: {
            orderBy: { createdAt: 'asc' },
            include: {
              createdBy: { select: { id: true, name: true, email: true } },
            },
          },
        },
      });
    });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'cipavd_pendency_finalize',
      entityId: complaint.id,
      diffJson: {
        caseId: complaint.id,
        threadId,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
        finalizationText: text,
      },
    });

    await this.notifyCpcaPresidentOfPendency({
      complaint,
      threadId,
      text,
      actorName: user?.name ?? user?.email ?? null,
      createdAt: updated?.closedAt ?? now,
      event: 'finalized',
      context: workflowContext,
    });

    return this.serializeCipavdThread(updated);
  }

  async addComment(
    id: string,
    text: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const commentModel = (this.prisma as any).cpcComplaintComment;

    const complaint = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        omId: true,
        localityId: true,
        caseNumber: true,
        workflowScope: true,
      },
    });
    if (!complaint) throwError('NOT_FOUND');
    if (complaint.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }
    await this.assertCaseAccess(
      {
        localityId: complaint.omId ?? complaint.localityId ?? '',
        caseNumber: complaint.caseNumber,
      },
      user,
      workflowContext,
    );

    const normalizedText = this.cleanText(text);
    if (!normalizedText) {
      throwError('VALIDATION_ERROR', { field: 'text', reason: 'required' });
    }

    const created = await commentModel.create({
      data: {
        complaintCaseId: id,
        text: normalizedText,
        createdById: user?.id,
      },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
      },
    });

    await this.audit.log({
      userId: user?.id,
      resource: workflowContext.resource,
      action: 'comment',
      entityId: id,
      diffJson: {
        commentId: created.id,
        omId: complaint.omId,
        workflowScope: workflowContext.workflowScope,
      },
    });

    return created;
  }

  async listComments(
    id: string,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const workflowContext = this.resolveContext(context);
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const commentModel = (this.prisma as any).cpcComplaintComment;

    const complaint = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        omId: true,
        localityId: true,
        caseNumber: true,
        workflowScope: true,
      },
    });
    if (!complaint) throwError('NOT_FOUND');
    if (complaint.workflowScope !== workflowContext.workflowScope) {
      throwError('NOT_FOUND');
    }
    await this.assertCaseAccess(
      {
        localityId: complaint.omId ?? complaint.localityId ?? '',
        caseNumber: complaint.caseNumber,
      },
      user,
      workflowContext,
    );

    const items = await commentModel.findMany({
      where: { complaintCaseId: id },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    return { items };
  }

  private serializeComplaintHistoryEntry(row: {
    id: string;
    action: string;
    entityId: string | null;
    diffJson: Prisma.JsonValue | null;
    createdAt: Date;
    userId: string | null;
    userName: string | null;
    userEmail: string | null;
    caseId: string | null;
    caseNumber: string | null;
    omId: string | null;
    omCode: string | null;
    omName: string | null;
    status: string | null;
    complaintType: string | null;
    detailedViolenceType: string | null;
    detailedViolenceTypes: Prisma.JsonValue | null;
    procedureType: string | null;
  }) {
    const diffJson = this.toRecord(row.diffJson);
    const changes = this.resolveComplaintHistoryChanges(row.action, diffJson);
    return {
      id: row.id,
      action: row.action,
      actionLabel: this.describeComplaintHistoryAction(row.action),
      summary: this.describeComplaintHistorySummary(row.action, changes),
      createdAt: row.createdAt.toISOString(),
      actor: row.userId
        ? {
            id: row.userId,
            name: row.userName,
            email: row.userEmail,
          }
        : null,
      case: {
        id: row.caseId ?? row.entityId,
        caseNumber: row.caseNumber,
        status: row.status,
        complaintType: row.complaintType,
        detailedViolenceType: row.detailedViolenceType,
        detailedViolenceTypes: readComplaintViolenceTypes(row),
        procedureType: row.procedureType,
      },
      om: row.omId
        ? {
            id: row.omId,
            code: row.omCode,
            name: row.omName,
          }
        : null,
      changes,
      diffJson,
    };
  }

  private resolveComplaintHistoryChanges(
    action: string,
    diffJson: Record<string, unknown> | null,
  ): ComplaintHistoryChange[] {
    const changedFields = Array.isArray(diffJson?.changedFields)
      ? (diffJson.changedFields as unknown[])
          .map((item) => this.toHistoryChange(item, 'modified'))
          .filter((item): item is ComplaintHistoryChange => Boolean(item))
      : [];
    if (changedFields.length > 0) {
      return changedFields;
    }

    if (action === 'create') {
      return COMPLAINT_HISTORY_CREATE_FIELDS.flatMap((field) => {
        const value =
          field === 'detailedViolenceType'
            ? readComplaintViolenceTypes(diffJson ?? {})
            : diffJson?.[field];
        if (this.isEmptyHistoryValue(value)) return [];
        return [
          {
            field,
            label: COMPLAINT_HISTORY_FIELD_LABELS[field] ?? field,
            next: this.normalizeHistoryValue(value),
            type: 'inserted' as const,
          },
        ];
      });
    }

    if (action === 'delete') {
      return COMPLAINT_HISTORY_CREATE_FIELDS.flatMap((field) => {
        const value =
          field === 'detailedViolenceType'
            ? readComplaintViolenceTypes(diffJson ?? {})
            : diffJson?.[field];
        if (this.isEmptyHistoryValue(value)) return [];
        return [
          {
            field,
            label: COMPLAINT_HISTORY_FIELD_LABELS[field] ?? field,
            previous: this.normalizeHistoryValue(value),
            type: 'removed' as const,
          },
        ];
      });
    }

    if (action === 'cipavd_pendency_update') {
      return [
        {
          field: 'pendencyText',
          label: 'Texto da pendência',
          previous: this.normalizeHistoryValue(diffJson?.previousText),
          next: this.normalizeHistoryValue(diffJson?.nextText),
          type: 'modified',
        },
      ];
    }

    if (action === 'cipavd_pendency_finalize' && diffJson?.finalizationText) {
      return [
        {
          field: 'finalizationText',
          label: 'Validação final',
          next: this.normalizeHistoryValue(diffJson.finalizationText),
          type: 'inserted',
        },
      ];
    }

    if (action === 'update') {
      return ['status', 'procedureType'].flatMap((field) => {
        const value = diffJson?.[field];
        if (value === undefined || value === null || value === '') return [];
        return [
          {
            field,
            label: COMPLAINT_HISTORY_FIELD_LABELS[field] ?? field,
            next: this.normalizeHistoryValue(value),
            type: 'modified' as const,
          },
        ];
      });
    }

    return [];
  }

  private toHistoryChange(
    value: unknown,
    fallbackType: ComplaintHistoryChange['type'],
  ): ComplaintHistoryChange | null {
    const record = this.toRecord(value);
    const field = String(record?.field ?? '').trim();
    if (!record || !field) return null;
    const changeType =
      record.type === 'inserted' ||
      record.type === 'modified' ||
      record.type === 'removed'
        ? record.type
        : (fallbackType ?? 'modified');
    return {
      field,
      label:
        String(record.label ?? '').trim() ||
        COMPLAINT_HISTORY_FIELD_LABELS[field] ||
        field,
      previous: this.normalizeHistoryValue(record.previous),
      next: this.normalizeHistoryValue(record.next),
      type: changeType,
    };
  }

  private describeComplaintHistoryAction(action: string) {
    switch (action) {
      case 'create':
        return 'Reporte criado';
      case 'update':
        return 'Reporte atualizado';
      case 'delete':
        return 'Reporte excluído';
      case 'comment':
        return 'Comentário inserido';
      case 'cipavd_comment_create':
        return 'Comentário da gestão inserido';
      case 'cipavd_pendency_create':
        return 'Pendência registrada';
      case 'cipavd_pendency_update':
        return 'Pendência modificada';
      case 'cipavd_pendency_delete':
        return 'Pendência excluída';
      case 'cipavd_pendency_resolve':
        return 'Pendência respondida';
      case 'cipavd_pendency_reopen':
        return 'Pendência reaberta';
      case 'cipavd_pendency_finalize':
        return 'Pendência finalizada';
      case 'validation':
        return 'Validação da comissão';
      default:
        return action;
    }
  }

  private describeComplaintHistorySummary(
    action: string,
    changes: ComplaintHistoryChange[],
  ) {
    if (changes.length > 0) {
      const labels = changes
        .slice(0, 3)
        .map((item) => item.label)
        .filter(Boolean);
      const suffix = changes.length > 3 ? ` e mais ${changes.length - 3}` : '';
      if (action === 'create')
        return `Campos inseridos: ${labels.join(', ')}${suffix}.`;
      if (action === 'delete')
        return `Dados removidos: ${labels.join(', ')}${suffix}.`;
      return `Campos modificados: ${labels.join(', ')}${suffix}.`;
    }

    switch (action) {
      case 'comment':
      case 'cipavd_comment_create':
        return 'Comentário registrado no reporte.';
      case 'cipavd_pendency_create':
        return 'Nova pendência registrada pela gestão.';
      case 'cipavd_pendency_resolve':
        return 'Pendência respondida pela comissão.';
      case 'cipavd_pendency_reopen':
        return 'Pendência reaberta pela gestão.';
      case 'cipavd_pendency_delete':
        return 'Pendência removida do reporte.';
      case 'validation':
        return 'Reporte validado pela comissão.';
      default:
        return 'Movimentação registrada.';
    }
  }

  private buildComplaintCaseInsertedFields(item: Record<string, unknown>) {
    return COMPLAINT_HISTORY_CREATE_FIELDS.flatMap((field) => {
      const value =
        field === 'detailedViolenceType'
          ? readComplaintViolenceTypes(item)
          : item[field];
      if (this.isEmptyHistoryValue(value)) return [];
      return [
        {
          field,
          label: COMPLAINT_HISTORY_FIELD_LABELS[field] ?? field,
          next: this.normalizeHistoryValue(value),
          type: 'inserted' as const,
        },
      ];
    });
  }

  private buildComplaintCaseAuditChanges(
    current: Record<string, unknown>,
    updated: Record<string, unknown>,
  ) {
    return Object.keys(COMPLAINT_HISTORY_FIELD_LABELS)
      .filter((field) => field !== 'caseNumber')
      .flatMap((field) => {
        const previous =
          field === 'detailedViolenceType'
            ? readComplaintViolenceTypes(current)
            : this.normalizeAuditComparableValue(current[field]);
        const next =
          field === 'detailedViolenceType'
            ? readComplaintViolenceTypes(updated)
            : this.normalizeAuditComparableValue(updated[field]);
        if (this.historyValuesEqual(previous, next)) return [];
        const previousIsEmpty = this.isEmptyHistoryValue(previous);
        const nextIsEmpty = this.isEmptyHistoryValue(next);
        const type = previousIsEmpty
          ? 'inserted'
          : nextIsEmpty
            ? 'removed'
            : 'modified';
        return [
          {
            field,
            label: COMPLAINT_HISTORY_FIELD_LABELS[field] ?? field,
            previous:
              field === 'evidenceSummary'
                ? null
                : this.normalizeAuditHistoryValue(previous),
            next:
              field === 'evidenceSummary'
                ? null
                : this.normalizeAuditHistoryValue(next),
            type,
          },
        ];
      })
      .slice(0, 12);
  }

  private normalizeAuditComparableValue(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) {
      return value.map((item) => this.normalizeAuditComparableValue(item));
    }
    return value ?? null;
  }

  private historyValuesEqual(left: unknown, right: unknown) {
    return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
  }

  private isEmptyHistoryValue(value: unknown) {
    if (value === null || value === undefined || value === '') return true;
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  private normalizeAuditHistoryValue(value: unknown): unknown {
    const normalized = this.normalizeHistoryValue(value);
    if (typeof normalized === 'string' && normalized.length > 120) {
      return `${normalized.slice(0, 120)}...`;
    }
    if (Array.isArray(normalized)) {
      return normalized.slice(0, 8);
    }
    return normalized;
  }

  private toRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }

  private normalizeHistoryValue(value: unknown): unknown {
    if (value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) {
      return value.map((item) => this.normalizeHistoryValue(item));
    }
    if (value && typeof value === 'object') {
      return JSON.stringify(value);
    }
    if (typeof value === 'string' && value.length > 300) {
      return `${value.slice(0, 300)}...`;
    }
    return value;
  }

  private async buildReportListWhere(
    filters: ComplaintListFilters,
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    const validationStatus = String(filters.validationStatus ?? '')
      .trim()
      .toUpperCase();
    const includeSmif =
      context.workflowScope === 'CPCA' &&
      filters.scope === 'ALL' &&
      !['PENDING', 'VALIDATED'].includes(validationStatus) &&
      canViewComplaintReports(user, CPCA_WORKFLOW_CONTEXT.resource) &&
      canViewComplaintReports(user, SMIF_WORKFLOW_CONTEXT.resource) &&
      (user?.omId || this.hasNationalScope(user, SMIF_WORKFLOW_CONTEXT));

    if (!includeSmif) {
      return this.buildComplaintWhere(filters, user, context);
    }

    const where = await Promise.all([
      this.buildComplaintWhere(filters, user, context),
      this.buildComplaintWhere(filters, user, SMIF_WORKFLOW_CONTEXT),
    ]);
    return { OR: where };
  }

  private async buildComplaintWhere(
    filters: ComplaintListFilters,
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    const constraints = this.getScopeConstraints(user, context);
    const cpcaScopedLocalityIds = await this.resolveCpcaScopedLocalityIds(
      constraints,
      context,
    );
    const incidentDate = this.parseComplaintYearRange(filters, 'incidentYear');
    const reportedAt = this.parseComplaintYearRange(filters, 'reportedYear');
    const where: any = {
      workflowScope: context.workflowScope,
      ...(incidentDate && { incidentDate }),
      ...(reportedAt && { reportedAt }),
    };
    const andConditions: any[] = [];

    if (filters.localityId) {
      where.omId = filters.localityId;
    }
    if (this.hasRestrictedLocalityScope(constraints)) {
      if (context.workflowScope === 'CPCA') {
        const allowedLocalityIds = cpcaScopedLocalityIds ?? [];
        if (
          filters.localityId &&
          !allowedLocalityIds.includes(filters.localityId)
        ) {
          where.omId = '__none__';
        } else {
          where.omId = filters.localityId
            ? filters.localityId
            : allowedLocalityIds.length
              ? { in: allowedLocalityIds }
              : '__none__';
        }
      } else if (
        filters.localityId &&
        constraints.localityId !== filters.localityId
      ) {
        where.omId = '__none__';
      } else {
        where.omId = constraints.localityId;
      }
    }

    if (filters.status) {
      andConditions.push(getComplaintStatusFilter(filters.status));
    }
    if (filters.complaintType) where.complaintType = filters.complaintType;
    const violenceTypes = parseComplaintViolenceTypeFilter(
      filters.detailedViolenceType,
    );
    if (violenceTypes.length) {
      andConditions.push({
        OR: [
          { detailedViolenceType: { in: violenceTypes } },
          { detailedViolenceTypes: { hasSome: violenceTypes } },
        ],
      });
    }
    if (filters.procedureType) where.procedureType = filters.procedureType;
    if (context.workflowScope === 'CPCA') {
      const validationStatus = String(filters.validationStatus ?? '')
        .trim()
        .toUpperCase();
      if (validationStatus === 'PENDING') {
        where.validatedAt = null;
      } else if (validationStatus === 'VALIDATED') {
        where.validatedAt = { not: null };
      }
    }
    if (filters.q) {
      andConditions.push({
        caseNumber: { contains: filters.q.trim(), mode: 'insensitive' },
      });
    }
    if (andConditions.length === 1) {
      Object.assign(where, andConditions[0]);
    } else if (andConditions.length > 1) {
      where.AND = andConditions;
    }

    return where;
  }

  private buildEmptyCipavdSummary() {
    return {
      totalThreads: 0,
      noteCount: 0,
      totalPendingCount: 0,
      openPendingCount: 0,
      resolvedPendingCount: 0,
      closedPendingCount: 0,
      lastActivityAt: null as string | null,
    };
  }

  private buildCipavdSummary(threads: any[]) {
    const summary = this.buildEmptyCipavdSummary();

    for (const thread of threads ?? []) {
      summary.totalThreads += 1;

      if (String(thread?.type ?? '') === 'NOTE') {
        summary.noteCount += 1;
      } else if (String(thread?.type ?? '') === 'PENDENCY') {
        summary.totalPendingCount += 1;
        const status = String(thread?.status ?? '');
        if (status === 'OPEN') summary.openPendingCount += 1;
        if (status === 'RESOLVED') summary.resolvedPendingCount += 1;
        if (status === 'CLOSED') summary.closedPendingCount += 1;
      }

      summary.lastActivityAt = this.resolveLatestIsoDate(
        summary.lastActivityAt,
        thread?.lastMessageAt ?? null,
      );
    }

    return summary;
  }

  private buildCipavdSummaryByCaseId(threads: any[]) {
    const threadGroups = this.groupCipavdThreadsByCaseId(threads);
    const summaryByCaseId = new Map<string, any>();
    for (const [complaintCaseId, group] of threadGroups.entries()) {
      summaryByCaseId.set(complaintCaseId, this.buildCipavdSummary(group));
    }

    return summaryByCaseId;
  }

  private groupCipavdThreadsByCaseId(threads: any[]) {
    const threadGroups = new Map<string, any[]>();
    for (const thread of threads ?? []) {
      const complaintCaseId = String(thread?.complaintCaseId ?? '').trim();
      if (!complaintCaseId) continue;
      const group = threadGroups.get(complaintCaseId) ?? [];
      group.push(thread);
      threadGroups.set(complaintCaseId, group);
    }

    return threadGroups;
  }

  private resolveLatestIsoDate(
    left: string | Date | null | undefined,
    right: string | Date | null | undefined,
  ) {
    const leftDate = this.parseDateValue(left);
    const rightDate = this.parseDateValue(right);
    if (!leftDate && !rightDate) return null;
    if (!leftDate) return rightDate?.toISOString() ?? null;
    if (!rightDate) return leftDate.toISOString();
    return leftDate.getTime() >= rightDate.getTime()
      ? leftDate.toISOString()
      : rightDate.toISOString();
  }

  private parseDateValue(value: string | Date | null | undefined) {
    if (!value) return null;
    const parsed = value instanceof Date ? value : new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private shouldTrackComplaintViewerNotifications(user?: RbacUser) {
    return this.isCipavdManagementUser(user);
  }

  private resolveComplaintNotificationEvent(item: any, threads: any[]) {
    let lastEventAt =
      this.parseDateValue(item?.createdAt ?? null) ??
      this.parseDateValue(item?.reportedAt ?? null);
    let reason: 'NEW_COMPLAINT' | 'PENDENCY_RESOLVED' = 'NEW_COMPLAINT';

    for (const thread of threads ?? []) {
      if (String(thread?.type ?? '') !== 'PENDENCY') continue;
      if (String(thread?.status ?? '') !== 'RESOLVED') continue;
      const resolvedAt = this.parseDateValue(
        thread?.resolvedAt ?? thread?.lastMessageAt ?? null,
      );
      if (!resolvedAt) continue;
      if (!lastEventAt || resolvedAt.getTime() > lastEventAt.getTime()) {
        lastEventAt = resolvedAt;
        reason = 'PENDENCY_RESOLVED';
      }
    }

    return {
      lastEventAt,
      reason,
      label:
        reason === 'PENDENCY_RESOLVED'
          ? 'Solução de pendência'
          : 'Novo reporte',
    };
  }

  private buildComplaintViewerNotification(
    item: any,
    threads: any[],
    seenAt: Date | string | null | undefined,
  ) {
    const event = this.resolveComplaintNotificationEvent(item, threads);
    if (!event.lastEventAt) return null;

    const seenAtDate = this.parseDateValue(seenAt ?? null);
    const isNew =
      !seenAtDate || seenAtDate.getTime() < event.lastEventAt.getTime();

    return {
      tracked: true,
      isNew,
      reason: event.reason,
      label: event.label,
      lastEventAt: event.lastEventAt.toISOString(),
      seenAt: seenAtDate ? seenAtDate.toISOString() : null,
    };
  }

  private async markComplaintSeenRecord(item: any, user?: RbacUser) {
    const userId = this.requireUserId(user);
    const complaintCaseId = String(item?.id ?? '').trim();
    if (item?.hasBeenViewed === false && complaintCaseId) {
      await this.prisma.$executeRaw`
        UPDATE "CpcComplaintCase"
        SET "hasBeenViewed" = true
        WHERE "id" = ${complaintCaseId} AND "hasBeenViewed" = false
      `;
    }

    if (!this.shouldTrackComplaintViewerNotifications(user) || !complaintCaseId) {
      return {
        tracked: false,
        isNew: false,
        wasNew: false,
        reason: null,
        label: null,
        lastEventAt: null,
        seenAt: null,
      };
    }

    const readModel = (this.prisma as any).cpcComplaintCaseRead;
    const currentRead = await readModel.findFirst({
      where: { userId, complaintCaseId },
      select: { seenAt: true },
    });
    const currentNotification = this.buildComplaintViewerNotification(
      item,
      item?.cipavdThreads ?? [],
      currentRead?.seenAt ?? null,
    );
    const seenAt = new Date();

    await readModel.upsert({
      where: {
        userId_complaintCaseId: {
          userId,
          complaintCaseId,
        },
      },
      create: {
        userId,
        complaintCaseId,
        seenAt,
      },
      update: {
        seenAt,
      },
    });

    return {
      ...(currentNotification ?? {
        tracked: true,
        reason: null,
        label: null,
        lastEventAt: null,
      }),
      isNew: false,
      wasNew: Boolean(currentNotification?.isNew),
      seenAt: seenAt.toISOString(),
    };
  }

  private isCipavdManagementUser(user?: RbacUser) {
    return hasAnyRole(user, [...CIPAVD_MANAGEMENT_ROLES]);
  }

  private async resolveCipavdAccess(
    complaint: {
      omId?: string | null;
      localityId?: string | null;
      workflowScope: ComplaintWorkflowScope;
    },
    user?: RbacUser,
  ) {
    const omId = String(complaint.omId ?? complaint.localityId ?? '').trim();
    const userId = String(user?.id ?? '').trim();
    const userIsManagement = this.isCipavdManagementUser(user);
    let userIsPresident = false;
    if (omId && userId) {
      if (complaint.workflowScope === 'CPCA') {
        const target = await this.resolveCpcaPresidentTarget(omId);
        userIsPresident = target?.president.user.id === userId;
      } else {
        const assignment = await this.prisma.cpcaCommissionPresident.findFirst({
          where: { omId, userId },
          select: { id: true },
        });
        userIsPresident = Boolean(assignment);
      }
    }

    return {
      userIsManagement,
      userIsPresident,
      canCreateThread: userIsManagement,
      canResolvePending: userIsPresident,
      canReviewResolvedPendencies: userIsManagement,
    };
  }

  private async findComplaintCaseForCipavdAction(
    id: string,
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const complaint = await complaintModel.findUnique({
      where: { id },
      select: {
        id: true,
        omId: true,
        localityId: true,
        caseNumber: true,
        workflowScope: true,
        validationVersion: true,
        validatedAt: true,
        validatedById: true,
        validatedByName: true,
        validatedByEmail: true,
      },
    });

    if (!complaint) throwError('NOT_FOUND');
    if (complaint.workflowScope !== context.workflowScope) {
      throwError('NOT_FOUND');
    }

    await this.assertCaseAccess(
      {
        localityId: complaint.omId ?? complaint.localityId ?? '',
        caseNumber: complaint.caseNumber,
      },
      user,
      context,
    );

    return complaint;
  }

  private async invalidateComplaintValidationIfValidated(
    complaint: {
      id?: string | null;
      workflowScope?: string | null;
      validatedAt?: Date | string | null;
    },
    tx: any = this.prisma,
  ) {
    const complaintId = String(complaint?.id ?? '').trim();
    if (!complaintId) return false;
    if (String(complaint?.workflowScope ?? '') !== 'CPCA') return false;
    if (!complaint?.validatedAt) return false;

    await tx.cpcComplaintCase.update({
      where: { id: complaintId },
      data: {
        validationVersion: { increment: 1 },
        validatedAt: null,
        validatedById: null,
        validatedByName: null,
        validatedByEmail: null,
      },
    });

    return true;
  }

  private async findCipavdThreadForComplaint(
    threadId: string,
    complaintCaseId: string,
    context: ComplaintWorkflowContext,
  ) {
    const threadModel = (this.prisma as any).cpcComplaintCipavdThread;
    const thread = await threadModel.findUnique({
      where: { id: threadId },
      select: {
        id: true,
        complaintCaseId: true,
        type: true,
        status: true,
        reopenedCount: true,
        complaintCase: {
          select: { workflowScope: true },
        },
      },
    });

    if (!thread) throwError('NOT_FOUND');
    if (thread.complaintCaseId !== complaintCaseId) {
      throwError('NOT_FOUND');
    }
    if (thread.complaintCase?.workflowScope !== context.workflowScope) {
      throwError('NOT_FOUND');
    }

    return thread;
  }

  private serializePendingSummaryItem(item: any) {
    const complaint = this.serializeComplaint(item?.complaintCase ?? {});
    const lastMessage = Array.isArray(item?.messages) ? item.messages[0] : null;

    return {
      threadId: item.id,
      type: item.type,
      typeLabel: this.getCipavdThreadTypeLabel(item.type),
      status: item.status,
      statusLabel: this.getCipavdThreadStatusLabel(item.status),
      reopenedCount: Number(item.reopenedCount ?? 0),
      createdAt:
        item.createdAt instanceof Date
          ? item.createdAt.toISOString()
          : (item.createdAt ?? null),
      resolvedAt:
        item.resolvedAt instanceof Date
          ? item.resolvedAt.toISOString()
          : (item.resolvedAt ?? null),
      closedAt:
        item.closedAt instanceof Date
          ? item.closedAt.toISOString()
          : (item.closedAt ?? null),
      lastMessageAt:
        item.lastMessageAt instanceof Date
          ? item.lastMessageAt.toISOString()
          : (item.lastMessageAt ?? null),
      case: {
        id: complaint.id,
        caseNumber: complaint.caseNumber,
        workflowScope: complaint.workflowScope,
        status: complaint.status,
        procedureType: complaint.procedureType,
        reportedAt: complaint.reportedAt,
        locality: complaint.locality,
      },
      lastMessage: lastMessage
        ? this.serializeCipavdMessage(lastMessage)
        : null,
    };
  }

  private serializeCipavdThread(thread: any) {
    return {
      id: thread.id,
      type: thread.type,
      typeLabel: this.getCipavdThreadTypeLabel(thread.type),
      status: thread.status,
      statusLabel:
        String(thread?.type ?? '')
          .trim()
          .toUpperCase() === 'NOTE'
          ? 'Registrado'
          : this.getCipavdThreadStatusLabel(thread.status),
      reopenedCount: Number(thread.reopenedCount ?? 0),
      createdAt:
        thread.createdAt instanceof Date
          ? thread.createdAt.toISOString()
          : (thread.createdAt ?? null),
      resolvedAt:
        thread.resolvedAt instanceof Date
          ? thread.resolvedAt.toISOString()
          : (thread.resolvedAt ?? null),
      closedAt:
        thread.closedAt instanceof Date
          ? thread.closedAt.toISOString()
          : (thread.closedAt ?? null),
      lastMessageAt:
        thread.lastMessageAt instanceof Date
          ? thread.lastMessageAt.toISOString()
          : (thread.lastMessageAt ?? null),
      createdBy: thread.createdBy ?? null,
      resolvedBy: thread.resolvedBy ?? null,
      closedBy: thread.closedBy ?? null,
      messages: Array.isArray(thread?.messages)
        ? thread.messages.map((message: any) =>
            this.serializeCipavdMessage(message),
          )
        : [],
    };
  }

  private serializeCipavdMessage(message: any) {
    return {
      id: message.id,
      body: message.body,
      createdAt:
        message.createdAt instanceof Date
          ? message.createdAt.toISOString()
          : (message.createdAt ?? null),
      authorKind: message.authorKind,
      authorLabel: this.getCipavdAuthorLabel(message.authorKind),
      type: message.type,
      typeLabel: this.getCipavdMessageTypeLabel(message.type),
      createdBy: message.createdBy ?? null,
    };
  }

  private getCipavdThreadTypeLabel(type: string | null | undefined) {
    return String(type ?? '')
      .trim()
      .toUpperCase() === 'PENDENCY'
      ? 'Pendência'
      : 'Comentário';
  }

  private getCipavdThreadStatusLabel(status: string | null | undefined) {
    const normalized = String(status ?? '')
      .trim()
      .toUpperCase();
    if (normalized === 'OPEN') return 'Em aberto';
    if (normalized === 'RESOLVED') return 'Resolvida';
    if (normalized === 'CLOSED') return 'Finalizada';
    return normalized || 'Sem status';
  }

  private getCipavdAuthorLabel(authorKind: string | null | undefined) {
    const normalized = String(authorKind ?? '')
      .trim()
      .toUpperCase();
    if (normalized === 'PRESIDENT') return 'Presidente da CPCA';
    if (normalized === 'SYSTEM') return 'Sistema';
    return 'Gestão nacional';
  }

  private getCipavdMessageTypeLabel(type: string | null | undefined) {
    const normalized = String(type ?? '')
      .trim()
      .toUpperCase();
    if (normalized === 'RESOLUTION') return 'Resposta da comissão';
    if (normalized === 'REOPEN') return 'Nova pendência';
    if (normalized === 'FINALIZATION') return 'Validação final';
    return 'Mensagem';
  }

  private assertCanValidateComplaint(user: RbacUser | undefined) {
    if (!hasAnyRole(user, [...CPCA_VALIDATION_ROLES])) {
      throwError('RBAC_FORBIDDEN');
    }
  }

  private getScopeConstraints(
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ): ScopeConstraints {
    if (!user) {
      throwError('RBAC_FORBIDDEN');
    }

    if (this.hasNationalScope(user, context)) {
      return {};
    }

    if (this.hasLocalityScope(user, context)) {
      if (context.workflowScope === 'CPCA') {
        const userId = String(user.id ?? '').trim();
        if (!userId) {
          throwError('RBAC_FORBIDDEN');
        }
        return {
          userId,
          odgsaRoleIds: (user.roles ?? [])
            .filter((role) => this.isOdgsaRole(role))
            .map((role) => String(role.id ?? '').trim())
            .filter(Boolean),
          cpcaCommissionScope: true,
        };
      }

      if (!user.omId) {
        throwError('RBAC_FORBIDDEN');
      }
      return { localityId: user.omId };
    }

    throwError('RBAC_FORBIDDEN');
  }

  private hasCasePermission(
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
    scope?: 'NATIONAL' | 'LOCALITY',
  ) {
    if (!user) return false;
    return ['view', 'create', 'update', 'comment', 'delete'].some((action) =>
      hasPermission(user, context.resource, action, scope),
    );
  }

  private hasNationalScope(
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    return this.hasCasePermission(user, context, 'NATIONAL');
  }

  private hasLocalityScope(
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    return this.hasCasePermission(user, context, 'LOCALITY');
  }

  private hasRestrictedLocalityScope(constraints: ScopeConstraints) {
    return Boolean(constraints.localityId || constraints.cpcaCommissionScope);
  }

  private resolveAllowedLocalityIdsFromScope(
    constraints: ScopeConstraints,
    cpcaScopedLocalityIds: string[] | null,
    context: ComplaintWorkflowContext,
  ) {
    if (!this.hasRestrictedLocalityScope(constraints)) {
      return null;
    }

    if (context.workflowScope === 'CPCA') {
      return cpcaScopedLocalityIds ?? [];
    }

    return constraints.localityId ? [constraints.localityId] : [];
  }

  private async assertCaseAccess(
    item: { localityId: string; caseNumber?: string | null },
    user: RbacUser | undefined,
    context: ComplaintWorkflowContext,
  ) {
    const constraints = this.getScopeConstraints(user, context);
    if (!this.hasRestrictedLocalityScope(constraints)) {
      return;
    }

    if (context.workflowScope === 'CPCA') {
      const allowedLocalityIds = await this.resolveCpcaScopedLocalityIds(
        constraints,
        context,
      );
      if (allowedLocalityIds?.includes(String(item.localityId ?? '').trim())) {
        return;
      }
      throwError('RBAC_FORBIDDEN');
    }

    if (constraints.localityId !== item.localityId) {
      throwError('RBAC_FORBIDDEN');
    }
  }

  private async resolveTargetLocalityId(
    localityIdRaw: string | undefined,
    user?: RbacUser,
    context: ComplaintWorkflowContext = CPCA_WORKFLOW_CONTEXT,
  ) {
    const constraints = this.getScopeConstraints(user, context);
    const localityId = String(localityIdRaw ?? '').trim();

    if (this.hasRestrictedLocalityScope(constraints)) {
      if (context.workflowScope === 'CPCA') {
        if (!localityId) {
          throwError('VALIDATION_ERROR', {
            field: 'localityId',
            reason: 'required',
          });
        }
        const allowedLocalityIds = await this.resolveCpcaScopedLocalityIds(
          constraints,
          context,
        );
        if (!allowedLocalityIds?.includes(localityId)) {
          throwError('RBAC_FORBIDDEN');
        }
        return localityId;
      }
      if (localityId && localityId !== constraints.localityId) {
        throwError('RBAC_FORBIDDEN');
      }
      return constraints.localityId;
    }

    if (!localityId) {
      throwError('VALIDATION_ERROR', {
        field: 'localityId',
        reason: 'required',
      });
    }

    return localityId;
  }

  private resolveContext(
    context: ComplaintWorkflowContext | undefined,
  ): ComplaintWorkflowContext {
    return context ?? CPCA_WORKFLOW_CONTEXT;
  }

  private async resolveCpcaManagerCaseMarker(
    constraints: ScopeConstraints,
    context: ComplaintWorkflowContext,
  ) {
    if (context.workflowScope !== 'CPCA') {
      return null;
    }
    const managerLocalityCode = await this.resolveCpcaManagerLocalityCode(
      constraints,
      context,
    );
    if (!managerLocalityCode) {
      return null;
    }
    const managerLocalityToken =
      this.normalizeCaseNumberLocalityToken(managerLocalityCode);
    return managerLocalityToken ? `-${managerLocalityToken}-` : null;
  }

  private async resolveCpcaManagerLocalityCode(
    constraints: ScopeConstraints,
    context: ComplaintWorkflowContext,
  ) {
    if (context.workflowScope !== 'CPCA') {
      return null;
    }
    const managerLocalityIds = await this.resolveCpcaManagerLocalityIds(
      constraints,
      context,
    );
    if (managerLocalityIds.length === 0) {
      return null;
    }

    const managerLocality = await this.prisma.om.findFirst({
      where: { id: { in: managerLocalityIds } },
      select: { code: true },
      orderBy: { name: 'asc' },
    });
    return String(managerLocality?.code ?? '').trim() || null;
  }

  private async resolveCpcaScopedLocalityIds(
    constraints: ScopeConstraints,
    context: ComplaintWorkflowContext,
  ) {
    if (context.workflowScope !== 'CPCA') {
      return null;
    }

    const roleIds = Array.from(
      new Set(
        (constraints.odgsaRoleIds ?? [])
          .map((roleId) => String(roleId ?? '').trim())
          .filter(Boolean),
      ),
    );
    if (roleIds.length > 0) {
      const odgsas = await this.prisma.odgsa.findMany({
        where: { roleId: { in: roleIds } },
        select: { id: true },
      });
      if (odgsas.length > 0) {
        const odgsaIds = odgsas.map((odgsa) => odgsa.id);
        const assignments = await this.prisma.odgsaOm.findMany({
          where: { odgsaId: { in: odgsaIds } },
          select: { omId: true },
        });
        return Array.from(
          new Set(
            assignments
              .map((assignment) => String(assignment.omId ?? '').trim())
              .filter(Boolean),
          ),
        );
      }
    }

    const managerLocalityIds = await this.resolveCpcaManagerLocalityIds(
      constraints,
      context,
    );
    if (managerLocalityIds.length === 0) {
      return constraints.cpcaCommissionScope ? [] : null;
    }

    const coverage = await this.prisma.cpcaCommissionCoverageOm.findMany({
      where: { managerOmId: { in: managerLocalityIds } },
      select: { managedOmId: true },
    });

    return Array.from(
      new Set([
        ...managerLocalityIds,
        ...coverage.map((item) => String(item.managedOmId ?? '').trim()),
      ]),
    ).filter(Boolean);
  }

  private async resolveCpcaManagerLocalityIds(
    constraints: ScopeConstraints,
    context: ComplaintWorkflowContext,
  ) {
    if (context.workflowScope !== 'CPCA') {
      return [];
    }

    const explicitLocalityId = String(constraints.localityId ?? '').trim();
    const userId = String(constraints.userId ?? '').trim();
    const localityIds = new Set<string>();
    if (explicitLocalityId && !constraints.cpcaCommissionScope) {
      localityIds.add(explicitLocalityId);
    }

    if (userId) {
      const [presidentAssignments, memberships] = await Promise.all([
        this.prisma.cpcaCommissionPresident.findMany({
          where: {
            userId,
            omId: { not: null },
          },
          select: { omId: true },
        }),
        this.prisma.cpcaCommissionMember.findMany({
          where: {
            userId,
            omId: { not: null },
          },
          select: { omId: true },
        }),
      ]);

      for (const item of presidentAssignments) {
        const localityId = String(item.omId ?? '').trim();
        if (localityId) localityIds.add(localityId);
      }
      for (const item of memberships) {
        const localityId = String(item.omId ?? '').trim();
        if (localityId) localityIds.add(localityId);
      }
    }

    return Array.from(localityIds);
  }

  private isOdgsaRole(role: RbacUser['roles'][number]) {
    const flags = role?.flagsJson;
    if (flags && typeof flags === 'object' && !Array.isArray(flags)) {
      const accessProfile = (flags as Record<string, unknown>).accessProfile;
      if (typeof accessProfile === 'string' && accessProfile === 'ODGSA') {
        return true;
      }
    }
    return /^ODGSA\s*[·-]/i.test(String(role?.name ?? '').trim());
  }

  private normalizeCaseNumberLocalityToken(localityCode: string) {
    return (
      String(localityCode || 'OM')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 6) || 'OM'
    );
  }

  private cleanText(value: string) {
    return sanitizeText(String(value ?? '')).trim();
  }

  private normalizeEmail(value?: string | null) {
    const normalized = String(value ?? '')
      .trim()
      .toLowerCase();
    if (!normalized || !normalized.includes('@')) return null;
    return normalized;
  }

  private formatEmailDateTime(value: Date | string | null | undefined) {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'America/Sao_Paulo',
    }).format(date);
  }

  private async resolveCpcaPresidentTarget(omId: string) {
    const targetOm = await this.prisma.om.findUnique({
      where: { id: omId },
      select: {
        id: true,
        code: true,
        name: true,
        cpcaCommissionPresident: {
          select: {
            id: true,
            user: { select: { id: true, name: true, email: true } },
          },
        },
        cpcaCoverageAsManaged: {
          take: 1,
          select: {
            managerOm: {
              select: {
                id: true,
                code: true,
                name: true,
                cpcaCommissionPresident: {
                  select: {
                    id: true,
                    user: { select: { id: true, name: true, email: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!targetOm) return null;

    const directPresident = targetOm.cpcaCommissionPresident ?? null;
    const coverageManagerOm = targetOm.cpcaCoverageAsManaged?.[0]?.managerOm;
    const coveredPresident = coverageManagerOm?.cpcaCommissionPresident ?? null;
    const president = directPresident ?? coveredPresident;
    if (!president?.user) return null;

    return {
      complaintOm: {
        id: targetOm.id,
        code: targetOm.code,
        name: targetOm.name,
      },
      managerOm: directPresident
        ? {
            id: targetOm.id,
            code: targetOm.code,
            name: targetOm.name,
          }
        : coverageManagerOm
          ? {
              id: coverageManagerOm.id,
              code: coverageManagerOm.code,
              name: coverageManagerOm.name,
            }
          : null,
      president,
    };
  }

  private async notifyCpcaPresidentOfPendency(input: {
    complaint: {
      id: string;
      omId?: string | null;
      localityId?: string | null;
      caseNumber?: string | null;
    };
    threadId?: string | null;
    text: string;
    actorName?: string | null;
    createdAt?: Date | string | null;
    event?: 'created' | 'updated' | 'reopened' | 'finalized';
    context: ComplaintWorkflowContext;
  }) {
    if (!this.mail) return;

    const omId = String(
      input.complaint.omId ?? input.complaint.localityId ?? '',
    ).trim();
    if (!omId) return;

    try {
      const target = await this.resolveCpcaPresidentTarget(omId);
      const to = this.normalizeEmail(target?.president.user.email);
      if (!target || !to) {
        this.logger.warn(
          `Notificacao de pendencia ${input.threadId || input.complaint.id} ignorada: presidente CPCA ou e-mail ausente para OM ${omId}.`,
        );
        return;
      }

      const workflowLabel = input.context.workflowScope;
      const caseNumber = String(input.complaint.caseNumber ?? '').trim();
      const event = input.event ?? 'created';
      const isFinalized = event === 'finalized';
      const eventCopy = {
        created: {
          actorLabel: 'Registrada por',
          dateLabel: 'Registrada em',
          heading: `Pendência registrada em reporte ${workflowLabel}`,
          badgeLabel: 'Pendência registrada',
          intro: `A gestão nacional registrou uma pendência em um reporte ${workflowLabel} vinculado à sua comissão.`,
          bodyText:
            'Este aviso indica que há uma pendência aberta para análise e resposta no sistema.',
        },
        updated: {
          actorLabel: 'Atualizada por',
          dateLabel: 'Atualizada em',
          heading: `Pendência atualizada em reporte ${workflowLabel}`,
          badgeLabel: 'Pendência atualizada',
          intro: `A gestão nacional atualizou uma pendência em um reporte ${workflowLabel} vinculado à sua comissão.`,
          bodyText:
            'Este aviso indica que o texto da pendência foi ajustado e precisa ser observado no sistema.',
        },
        reopened: {
          actorLabel: 'Reaberta por',
          dateLabel: 'Reaberta em',
          heading: `Pendência reaberta em reporte ${workflowLabel}`,
          badgeLabel: 'Pendência reaberta',
          intro: `A gestão nacional reabriu uma pendência em um reporte ${workflowLabel} vinculado à sua comissão.`,
          bodyText:
            'Este aviso indica que há nova análise pendente de resposta pela comissão no sistema.',
        },
        finalized: {
          actorLabel: 'Finalizada por',
          dateLabel: 'Finalizada em',
          heading: `Pendência finalizada com sucesso em reporte ${workflowLabel}`,
          badgeLabel: 'Pendência finalizada',
          intro: `A gestão nacional validou e finalizou uma pendência em um reporte ${workflowLabel} vinculado à sua comissão.`,
          bodyText:
            'Este aviso confirma que a solução registrada pela comissão foi aceita e a pendência foi encerrada no sistema.',
        },
      }[event];
      const details = [
        caseNumber ? { label: 'Caso', value: caseNumber } : null,
        input.actorName
          ? {
              label: eventCopy.actorLabel,
              value: String(input.actorName).trim(),
            }
          : null,
        this.formatEmailDateTime(input.createdAt)
          ? {
              label: eventCopy.dateLabel,
              value: this.formatEmailDateTime(input.createdAt),
            }
          : null,
        target.managerOm && target.managerOm.id !== target.complaintOm.id
          ? {
              label: 'Comissão responsável',
              value: this.formatCpcaAiOmLabel(target.managerOm),
            }
          : null,
        isFinalized && input.text
          ? { label: 'Validação da gestão', value: input.text }
          : null,
      ].filter((item): item is { label: string; value: string } =>
        Boolean(item?.value),
      );

      const message = buildCpcaApprovalDecisionEmail({
        requestTypeLabel: `Pendência em reporte ${workflowLabel}`,
        recipientName: target.president.user.name,
        status: isFinalized ? 'APPROVED' : 'REJECTED',
        locality: target.complaintOm,
        heading: eventCopy.heading,
        badgeLabel: eventCopy.badgeLabel,
        intro: eventCopy.intro,
        bodyText: eventCopy.bodyText,
        decisionReason: isFinalized ? null : input.text,
        reasonLabel: isFinalized ? null : 'Texto da pendência',
        nextSteps: isFinalized
          ? [
              `Acesse o menu Reportes e filtre a origem por ${workflowLabel} para consultar o histórico.`,
              caseNumber
                ? `Localize o caso ${caseNumber} e abra a área de pendências.`
                : 'Abra o reporte correspondente e consulte a área de pendências.',
              'Mantenha o registro para consulta futura, se necessário.',
            ]
          : [
              `Acesse o menu Reportes e filtre a origem por ${workflowLabel}.`,
              caseNumber
                ? `Localize o caso ${caseNumber} e abra a área de pendências.`
                : 'Abra o reporte correspondente e consulte a área de pendências.',
              'Registre a resposta da comissão para que a gestão nacional possa validar a solução.',
            ],
        extraDetails: details,
      });

      await this.mail.sendMail({
        to,
        ...message,
      });
    } catch (error) {
      const detail =
        error instanceof Error ? error.message : 'falha desconhecida';
      this.logger.warn(
        `Falha ao enviar e-mail de pendencia CPCA (${input.threadId || input.complaint.id}): ${detail}.`,
      );
    }
  }

  private formatCpcaAiOmLabel(item: any) {
    return formatOmLabel(item?.code, item?.name, ' • ') || 'OM não identificada';
  }

  private matchesCpcaAiQuery(item: CpcaAiContextCase, query: string) {
    const normalizedQuery = this.cleanText(query).toUpperCase();
    if (!normalizedQuery) return false;

    const caseMatches =
      normalizedQuery.match(/CPCA-\d{4}-[A-Z0-9]+-\d+/g) ?? [];
    if (
      caseMatches.length > 0 &&
      caseMatches.some(
        (caseNumber) =>
          caseNumber === String(item.caseNumber ?? '').toUpperCase(),
      )
    ) {
      return true;
    }

    const tokens = normalizedQuery
      .split(/[^A-Z0-9À-Ü]+/g)
      .map((token) => token.trim())
      .filter((token) => token.length >= 4);
    if (!tokens.length) return false;

    const haystack = [
      item.caseNumber,
      item.omLabel,
      item.status,
      item.complaintType,
      item.detailedViolenceType,
      ...item.detailedViolenceTypes,
      item.procedureType,
      item.procedureCurrentSituation,
      ...item.inconsistencyCodes,
      ...item.inconsistencies.map((entry) => entry.headline),
    ]
      .join(' ')
      .toUpperCase();

    return tokens.some((token) => haystack.includes(token));
  }

  private serializeComplaint(item: any, user?: RbacUser) {
    const { participants, ...fields } = item;
    const victimProfiles = readComplaintVictims(item);
    const identified = (role: Participant['role'], slot: string) =>
      (participants as Participant[] | undefined)?.some(
        (p) => p.role === role && p.slot === slot,
      );
    const identityFor = (role: Participant['role'], slot: string) => {
      if (user?.executiveHidePii) return null;
      const row = (participants as Participant[] | undefined)?.find(
        (p) => p.role === role && p.slot === slot,
      );
      return row
        ? { kind: row.kind, identifier: row.identifier, fullName: row.fullName }
        : null;
    };
    const workflowScope = String(item?.workflowScope ?? 'CPCA');
    const procedureType = String(item?.procedureType ?? 'NOT_DEFINED');
    return {
      ...fields,
      ...(user?.executiveHidePii && { evidenceSummary: null }),
      ...(participants && {
        missingIdentities: [
          ...(!identified('ACCUSED', 'accused') ? ['acusado'] : []),
          ...victimProfiles.flatMap((v, i) =>
            identified('VICTIM', v.id) ? [] : [`vítima ${i + 1}`],
          ),
        ],
      }),
      ...(participants && {
        accusedIdentity: identityFor('ACCUSED', 'accused'),
      }),
      workflowScope,
      detailedViolenceTypes: readComplaintViolenceTypes(item),
      victims: victimProfiles.map((victim) =>
        participants
          ? { ...victim, identity: identityFor('VICTIM', victim.id) }
          : victim,
      ),
      processOpened:
        item?.processOpened ?? (procedureType !== 'NOT_DEFINED' ? true : null),
      status: syncWorkflowStatusWithProcedureSituation({
        status: item?.status,
        procedureCurrentSituation: item?.procedureCurrentSituation,
      }),
      subsequentProcedureStatus: item?.subsequentProcedureStatus
        ? syncWorkflowStatusWithProcedureSituation({
            status: item.subsequentProcedureStatus,
            procedureCurrentSituation: item.subsequentProcedureCurrentSituation,
          })
        : item?.subsequentProcedureStatus,
      localityId: item?.omId ?? item?.localityId ?? null,
      locality: item?.om ?? item?.locality ?? null,
      validation:
        workflowScope === 'CPCA'
          ? this.serializeComplaintValidation(item)
          : null,
      validationLogs: undefined,
      hasBeenViewed: undefined,
    };
  }

  private serializeComplaintValidation(item: any) {
    const validatedAt = item?.validatedAt ?? null;
    const logs = Array.isArray(item?.validationLogs)
      ? item.validationLogs.map((log: any) =>
          this.serializeComplaintValidationLog(log),
        )
      : undefined;

    return {
      isValidated: Boolean(validatedAt),
      needsValidation: !validatedAt,
      validatedAt: validatedAt ? new Date(validatedAt).toISOString() : null,
      validatedById: item?.validatedById ?? null,
      validatedByName: item?.validatedByName ?? null,
      validatedByEmail: item?.validatedByEmail ?? null,
      validationVersion: Number(item?.validationVersion ?? 0),
      logs,
    };
  }

  private serializeComplaintValidationLog(log: any) {
    const validatedAt = log?.validatedAt ?? null;
    const validatedBy = log?.validatedBy ?? null;
    return {
      id: log?.id,
      validationVersion: Number(log?.validationVersion ?? 0),
      validatedAt: validatedAt ? new Date(validatedAt).toISOString() : null,
      caseUpdatedAt: log?.caseUpdatedAt
        ? new Date(log.caseUpdatedAt).toISOString()
        : null,
      validatedById: log?.validatedById ?? null,
      validatedByName:
        log?.validatedByName ?? validatedBy?.name ?? 'Militar não informado',
      validatedByEmail: log?.validatedByEmail ?? validatedBy?.email ?? null,
      validatedBy: validatedBy
        ? {
            id: validatedBy.id,
            name: validatedBy.name,
            email: validatedBy.email,
          }
        : null,
    };
  }

  private cleanOptional(value?: string | null) {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const normalized = this.cleanText(value);
    return normalized || null;
  }

  private assertSelectableDetailedViolenceTypes(
    types: string[],
    existingTypes: string[] = [],
  ) {
    if (
      types.some(
        (type) =>
          !CPCA_SELECTABLE_DETAILED_VIOLENCE_TYPE_SET.has(type) &&
          !existingTypes.includes(type),
      )
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'detailedViolenceType',
        reason: 'DETAILED_VIOLENCE_TYPE_NOT_SELECTABLE',
      });
    }
  }

  private cleanMultiSelect(value?: string[] | string | null) {
    const rawItems = Array.isArray(value)
      ? value
      : value === undefined || value === null
        ? []
        : [value];

    const normalized = rawItems
      .map((item) => this.cleanText(String(item ?? '')))
      .filter(Boolean);

    return Array.from(new Set(normalized));
  }

  private resolveNotifierProfile(input: {
    victimIsNotifier: boolean | null | undefined;
    victimRank: string;
    victimGender: string;
    victimAgeRange: string | null | undefined;
    notifierRank?: string | null;
    notifierGender?: string | null;
    notifierAgeRange?: string | null;
  }) {
    const victimIsNotifier = input.victimIsNotifier !== false;

    if (victimIsNotifier) {
      return {
        victimIsNotifier: true,
        notifierRank: input.victimRank,
        notifierGender: input.victimGender,
        notifierAgeRange: input.victimAgeRange ?? null,
      };
    }

    const notifierRank = this.cleanText(String(input.notifierRank ?? ''));
    if (!notifierRank) {
      throwError('VALIDATION_ERROR', {
        field: 'notifierRank',
        reason: 'NOTIFIER_RANK_REQUIRED_WHEN_DIFFERENT',
      });
    }

    const notifierGender = String(input.notifierGender ?? '').trim();
    if (!notifierGender) {
      throwError('VALIDATION_ERROR', {
        field: 'notifierGender',
        reason: 'NOTIFIER_GENDER_REQUIRED_WHEN_DIFFERENT',
      });
    }

    return {
      victimIsNotifier: false,
      notifierRank,
      notifierGender,
      notifierAgeRange: this.cleanOptional(input.notifierAgeRange),
    };
  }

  private parseComplaintYearRange(
    filters: ComplaintListFilters,
    field: 'incidentYear' | 'reportedYear',
  ) {
    const year = String(filters[field] ?? '').trim();
    if (!year) return undefined;
    if (!/^\d{4}$/.test(year) || year === '0000') {
      throwError('VALIDATION_ERROR', { field, reason: 'INVALID_YEAR' });
    }

    const gte = new Date(`${year}-01-01T00:00:00.000Z`);
    const lt = new Date(gte);
    lt.setUTCFullYear(gte.getUTCFullYear() + 1);
    return { gte, lt };
  }

  private parseDateBoundary(
    rawValue: string | undefined,
    field: 'from' | 'to',
    endOfDay: boolean,
  ) {
    const value = String(rawValue ?? '').trim();
    if (!value) return null;

    const normalized = value.length === 10 ? `${value}T00:00:00.000Z` : value;
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) {
      throwError('VALIDATION_ERROR', { field, reason: 'INVALID_DATE' });
    }

    if (endOfDay && value.length === 10) {
      parsed.setUTCHours(23, 59, 59, 999);
    }

    return parsed;
  }

  private parseOptionalIsoDateInput(
    rawValue: string | null | undefined,
    field: string,
  ) {
    const value = String(rawValue ?? '').trim();
    if (!value) return null;

    const normalized = value.length === 10 ? `${value}T12:00:00.000Z` : value;
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) {
      throwError('VALIDATION_ERROR', { field, reason: 'INVALID_DATE' });
    }

    return parsed;
  }

  private resolveRequiredComplaintDate(
    value: string | null | undefined,
    field: 'reportedAt' | 'incidentDate',
    current?: Date | null,
  ) {
    const date =
      value === undefined
        ? current
        : this.parseOptionalIsoDateInput(value, field);
    if (!date) {
      throwError('VALIDATION_ERROR', {
        field,
        reason:
          field === 'reportedAt'
            ? 'COMPLAINT_REPORTED_AT_REQUIRED'
            : 'COMPLAINT_INCIDENT_DATE_REQUIRED',
      });
    }
    return date;
  }

  private daysBetween(start: Date, end: Date) {
    const diff = end.getTime() - start.getTime();
    if (!Number.isFinite(diff) || diff <= 0) return 0;
    return Math.ceil(diff / DAY_MS);
  }

  private normalizeRankForStats(value: string | null | undefined) {
    const normalized = this.cleanText(String(value ?? ''));
    return normalized ? normalized.toUpperCase() : null;
  }

  private toTopRankDistribution(counter: Map<string, number>, limit = 10) {
    return Array.from(counter.entries())
      .map(([rank, count]) => ({ rank, count }))
      .sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.rank.localeCompare(b.rank, 'pt-BR');
      })
      .slice(0, limit);
  }

  private toSortedGenericDistribution(
    counter: Map<string, number>,
    key: string,
  ) {
    return Array.from(counter.entries())
      .map(([value, count]) => ({ [key]: value, count }))
      .sort((a: any, b: any) => {
        if (b.count !== a.count) return b.count - a.count;
        return String(a[key]).localeCompare(String(b[key]), 'pt-BR');
      });
  }

  private assertIcaConsistency(input: {
    status: string;
    complaintType: string;
    procedureCurrentSituation?: string | null | undefined;
    confidentialityTermSigned: boolean | null | undefined;
    preliminaryReportGenerated: boolean | null | undefined;
    preliminaryReportDate: Date | string | null | undefined;
    victimAccusedSeparationEvaluated: boolean | null | undefined;
    victimAccusedSeparationApplied: boolean | null | undefined;
    outsourcedAccused: boolean | null | undefined;
    contractorReferralDate: Date | string | null | undefined;
    outcomeSummary: string | null | undefined;
    archiveReason?: string | null | undefined;
    accusedDefenseEnsured: boolean | null | undefined;
  }) {
    if (input.complaintType === 'SEXUAL' && !input.confidentialityTermSigned) {
      throwError('VALIDATION_ERROR', {
        field: 'confidentialityTermSigned',
        reason: 'CONFIDENTIALITY_TERM_REQUIRED_FOR_SEXUAL',
      });
    }

    if (input.preliminaryReportDate && !input.preliminaryReportGenerated) {
      throwError('VALIDATION_ERROR', {
        field: 'preliminaryReportGenerated',
        reason: 'PRELIMINARY_REPORT_DATE_REQUIRES_FLAG',
      });
    }

    if (
      Boolean(input.victimAccusedSeparationApplied) &&
      !input.victimAccusedSeparationEvaluated
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'victimAccusedSeparationEvaluated',
        reason: 'SEPARATION_APPLIED_REQUIRES_EVALUATION',
      });
    }

    if (input.contractorReferralDate && !input.outsourcedAccused) {
      throwError('VALIDATION_ERROR', {
        field: 'outsourcedAccused',
        reason: 'CONTRACTOR_REFERRAL_REQUIRES_OUTSOURCED_FLAG',
      });
    }

    if (
      (input.status === 'CONCLUDED' || input.status === 'ARCHIVED') &&
      !isArchiveProcedureSituation(input.procedureCurrentSituation)
    ) {
      if (!this.cleanOptional(input.outcomeSummary)) {
        throwError('VALIDATION_ERROR', {
          field: 'outcomeSummary',
          reason: 'OUTCOME_SUMMARY_REQUIRED_FOR_CLOSURE',
        });
      }
      if (!input.accusedDefenseEnsured) {
        throwError('VALIDATION_ERROR', {
          field: 'accusedDefenseEnsured',
          reason: 'DEFENSE_CONFIRMATION_REQUIRED_FOR_CLOSURE',
        });
      }
    }

    if (
      input.status === 'ARCHIVED' &&
      !this.cleanOptional(input.archiveReason)
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'archiveReason',
        reason: 'ARCHIVE_REASON_REQUIRED_FOR_ARCHIVE',
      });
    }
  }

  private assertProcedureDateRange(
    procedureStartDate: Date | null | undefined,
    procedureEndDate: Date | null | undefined,
    field = 'procedureEndDate',
    reason = 'PROCEDURE_END_DATE_BEFORE_START_DATE',
  ) {
    if (
      procedureStartDate &&
      procedureEndDate &&
      procedureEndDate.getTime() < procedureStartDate.getTime()
    ) {
      throwError('VALIDATION_ERROR', {
        field,
        reason,
      });
    }
  }

  private assertSubsequentProcedureConsistency(input: {
    mainProcedureType: string | null | undefined;
    opened: boolean | null | undefined;
    notOpenedReason: string | null | undefined;
    procedureType: string | null | undefined;
    startDate: Date | null | undefined;
    endDate: Date | null | undefined;
  }) {
    if (input.mainProcedureType !== 'SINDICANCIA') return;

    if (input.opened === false && !this.cleanOptional(input.notOpenedReason)) {
      throwError('VALIDATION_ERROR', {
        field: 'subsequentProcedureNotOpenedReason',
        reason: 'SUBSEQUENT_PROCEDURE_NOT_OPENED_REASON_REQUIRED',
      });
    }

    if (
      input.opened === true &&
      (!input.procedureType ||
        !CPCA_OPENED_PROCEDURE_SET.has(input.procedureType))
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'subsequentProcedureType',
        reason: 'SUBSEQUENT_PROCEDURE_REQUIRES_DEFINED_TYPE',
      });
    }

    if (input.opened === true) {
      this.assertProcedureDateRange(
        input.startDate,
        input.endDate,
        'subsequentProcedureEndDate',
        'SUBSEQUENT_PROCEDURE_END_DATE_BEFORE_START_DATE',
      );
    }
  }

  private assertProcessOpeningConsistency(
    processOpened: boolean | null | undefined,
    processNotOpenedReason: string | null | undefined,
    procedureType: string | null | undefined,
    procedureStartDate: Date | null | undefined,
  ) {
    if (
      processOpened === false &&
      !this.cleanOptional(processNotOpenedReason)
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'processNotOpenedReason',
        reason: 'PROCESS_NOT_OPENED_REASON_REQUIRED',
      });
    }

    if (
      processOpened === true &&
      (!this.cleanOptional(procedureType) ||
        procedureType === 'NOT_DEFINED' ||
        procedureType === 'NAO_HOUVE')
    ) {
      throwError('VALIDATION_ERROR', {
        field: 'procedureType',
        reason: 'PROCESS_OPENED_REQUIRES_DEFINED_PROCEDURE',
      });
    }
    if (processOpened === true && !procedureStartDate) {
      throwError('VALIDATION_ERROR', {
        field: 'procedureStartDate',
        reason: 'PROCESS_OPENED_REQUIRES_START_DATE',
      });
    }
  }

  private assertStatusTransition(
    currentStatus: string,
    nextStatus: string,
    nextProcedureCurrentSituation: string | null | undefined,
    processOpened: boolean,
  ) {
    if (currentStatus === 'ARCHIVED') currentStatus = 'CONCLUDED';
    if (!nextStatus || currentStatus === nextStatus) return;
    if (
      nextStatus === 'CONCLUDED' &&
      CPCA_OPEN_STATUSES.includes(currentStatus)
    ) return;
    if (
      nextStatus === 'CONCLUDED' &&
      isArchiveProcedureSituation(nextProcedureCurrentSituation)
    ) {
      return;
    }
    if (
      processOpened &&
      (currentStatus === 'RECEIVED' || currentStatus === 'PROTECTION_MEASURES') &&
      (nextStatus === 'PROCEDURE_DEFINED' || nextStatus === 'INVESTIGATION')
    ) {
      return;
    }

    const allowed: Record<string, string[]> = {
      RECEIVED: ['PROTECTION_MEASURES', 'PRELIMINARY_ANALYSIS'],
      PROTECTION_MEASURES: ['PRELIMINARY_ANALYSIS'],
      PRELIMINARY_ANALYSIS: ['PROCEDURE_DEFINED', 'INVESTIGATION'],
      PROCEDURE_DEFINED: ['INVESTIGATION', 'CONCLUDED'],
      INVESTIGATION: ['CONCLUDED'],
      CONCLUDED: [],
      ARCHIVED: [],
    };

    const nextAllowed = allowed[currentStatus] ?? [];
    if (!nextAllowed.includes(nextStatus)) {
      throwError('VALIDATION_ERROR', {
        field: 'status',
        reason: 'INVALID_STATUS_TRANSITION',
        from: currentStatus,
        to: nextStatus,
      });
    }
  }

  private requireUserId(user?: RbacUser) {
    if (!user?.id) {
      throwError('RBAC_FORBIDDEN');
    }
    return user.id;
  }

  private async generateCaseNumber(
    localityCode: string,
    caseNumberPrefix: 'CPCA' | 'SMIF',
  ) {
    const complaintModel = (this.prisma as any).cpcComplaintCase;
    const year = new Date().getUTCFullYear();
    const localityToken = this.normalizeCaseNumberLocalityToken(localityCode);
    const prefix = `${caseNumberPrefix}-${year}-${localityToken}-`;
    const pattern = new RegExp(`^${prefix}(\\d{5})$`);

    const existing = await complaintModel.findMany({
      where: {
        caseNumber: { startsWith: prefix },
      },
      select: { caseNumber: true },
    });

    let maxSequence = 0;
    for (const item of existing ?? []) {
      const match = pattern.exec(String(item.caseNumber ?? ''));
      if (!match) continue;
      const value = Number.parseInt(match[1], 10);
      if (Number.isFinite(value) && value > maxSequence) {
        maxSequence = value;
      }
    }

    const nextSequence = String(maxSequence + 1).padStart(5, '0');
    return `${prefix}${nextSequence}`;
  }

  private isCaseNumberConflict(error: unknown) {
    const code = String((error as any)?.code ?? '');
    if (code !== 'P2002') return false;
    const target = (error as any)?.meta?.target;
    if (Array.isArray(target)) {
      return target.includes('caseNumber');
    }
    if (typeof target === 'string') {
      return target.includes('caseNumber');
    }
    return true;
  }
}
