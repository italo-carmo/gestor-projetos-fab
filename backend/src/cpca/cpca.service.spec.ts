import { CpcaService, CPCA_WORKFLOW_CONTEXT } from './cpca.service';
import { HttpException } from '@nestjs/common';
import type { AuditService } from '../audit/audit.service';
import type { PrismaService } from '../prisma/prisma.service';

function createPrismaMock() {
  return {
    cpcaCommissionCoverageOm: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    cpcaCommissionPresident: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    cpcaCommissionMember: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    odgsa: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    odgsaOm: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    cpcComplaintCase: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    om: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  } as any;
}

function createAuditMock() {
  return {
    log: jest.fn().mockResolvedValue(undefined),
  };
}

function makeCpcaUser(args: { id?: string; omId: string; national?: boolean }) {
  return {
    id: args.id ?? 'user-1',
    name: 'Usuário CPCA',
    email: 'cpca@test.mil.br',
    omId: args.omId,
    localityId: args.omId,
    roles: [{ id: 'cpca-role', name: 'CPCA', permissions: [] }],
    allRoles: [{ id: 'cpca-role', name: 'CPCA', permissions: [] }],
    permissions: args.national
      ? [{ resource: 'cpca_cases', action: 'view', scope: 'NATIONAL' }]
      : [{ resource: 'cpca_cases', action: 'view', scope: 'LOCALITY' }],
    moduleAccessOverrides: [],
  };
}

async function expectReason(promise: Promise<unknown>, reason: string) {
  expect.assertions(1);
  try {
    await promise;
  } catch (error) {
    const err = error as HttpException & {
      response?: { code?: string; details?: { reason?: string } };
    };
    const response =
      typeof err.getResponse === 'function'
        ? (err.getResponse() as any)
        : err.response;
    expect(response?.details?.reason ?? response?.code).toBe(reason);
  }
}

describe('CpcaService security scope', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inclui a própria OM e as OMs geridas no escopo CPCA local', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-2' },
      { managedOmId: 'om-3' },
    ]);

    const result = await (service as any).resolveCpcaScopedLocalityIds(
      { localityId: 'om-1' },
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(result).toEqual(['om-1', 'om-2', 'om-3']);
  });

  it('inclui somente a OM formal da comissão quando a OM LDAP é diferente', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-formal' },
    ]);
    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-managed' },
    ]);

    const result = await (service as any).resolveCpcaScopedLocalityIds(
      { userId: 'president-1', cpcaCommissionScope: true },
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(result).toEqual(['om-formal', 'om-managed']);
    expect(prisma.cpcaCommissionCoverageOm.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { managerOmId: { in: ['om-formal'] } },
      }),
    );
  });

  it('não usa a OM LDAP quando o usuário CPCA não tem vínculo formal', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    const result = await (service as any).resolveCpcaScopedLocalityIds(
      { userId: 'president-1', cpcaCommissionScope: true },
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(result).toEqual([]);
    expect(prisma.cpcaCommissionCoverageOm.findMany).not.toHaveBeenCalled();
  });

  it('restringe o papel ODGSA somente às OMs vinculadas ao seu ODGSA', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.odgsa.findMany.mockResolvedValue([{ id: 'odgsa-1' }]);
    prisma.odgsaOm.findMany.mockResolvedValue([
      { omId: 'om-2' },
      { omId: 'om-3' },
    ]);

    const result = await (service as any).resolveCpcaScopedLocalityIds(
      {
        userId: 'odgsa-user',
        odgsaRoleIds: ['odgsa-role'],
        cpcaCommissionScope: true,
      },
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(result).toEqual(['om-2', 'om-3']);
    expect(prisma.cpcaCommissionPresident.findMany).not.toHaveBeenCalled();
    expect(prisma.cpcaCommissionCoverageOm.findMany).not.toHaveBeenCalled();
  });

  it('retorna escopo vazio no primeiro acesso de um ODGSA sem OMs', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.odgsa.findMany.mockResolvedValue([{ id: 'odgsa-1' }]);

    const result = await (service as any).resolveCpcaScopedLocalityIds(
      {
        userId: 'odgsa-user',
        odgsaRoleIds: ['odgsa-role'],
        cpcaCommissionScope: true,
      },
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(result).toEqual([]);
  });

  it('aplica o vínculo do ODGSA ao filtro real da listagem de denúncias', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);
    const user = makeCpcaUser({ id: 'odgsa-user', omId: 'om-ldap' });
    user.roles = [
      {
        id: 'odgsa-role',
        name: 'ODGSA · TESTE',
        permissions: [],
      },
    ] as any;

    prisma.odgsa.findMany.mockResolvedValue([{ id: 'odgsa-1' }]);
    prisma.odgsaOm.findMany.mockResolvedValue([
      { omId: 'om-2' },
      { omId: 'om-3' },
    ]);

    const where = await (service as any).buildComplaintWhere(
      {},
      user,
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(where).toEqual(
      expect.objectContaining({
        workflowScope: 'CPCA',
        omId: { in: ['om-2', 'om-3'] },
      }),
    );
  });

  it('permite acesso local ao caso da OM em que o usuário é presidente formal', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-formal' },
    ]);

    await expect(
      (service as any).assertCaseAccess(
        { localityId: 'om-formal', caseNumber: 'CPCA-TESTE-1' },
        makeCpcaUser({ id: 'president-1', omId: 'om-ldap' }),
        CPCA_WORKFLOW_CONTEXT,
      ),
    ).resolves.toBeUndefined();
  });

  it('permite criar denúncia em OM gerenciada pela OM formal do usuário', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-formal' },
    ]);
    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-managed' },
    ]);

    await expect(
      (service as any).resolveTargetLocalityId(
        'om-managed',
        makeCpcaUser({ id: 'president-1', omId: 'om-ldap' }),
        CPCA_WORKFLOW_CONTEXT,
      ),
    ).resolves.toBe('om-managed');
  });

  it('lista para criação a OM formal e as cobertas e bloqueia o envio para outra OM', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);
    const president = makeCpcaUser({ id: 'president-1', omId: 'om-ldap' });
    president.permissions.push({
      resource: 'cpca_cases',
      action: 'create',
      scope: 'LOCALITY',
    });
    const items = [
      { id: 'om-formal', code: 'FORMAL', name: 'OM da comissão' },
      { id: 'om-managed', code: 'GEST', name: 'OM coberta' },
    ];
    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-formal' },
    ]);
    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-managed' },
    ]);
    prisma.om.findMany.mockResolvedValue(items);

    await expect(service.localityOptions(president as any)).resolves.toEqual({
      items,
    });
    expect(prisma.om.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['om-formal', 'om-managed'] } },
      }),
    );
    await expect(
      service.create(
        {
          omId: 'om-ldap',
          complaintType: 'MORAL',
          aggressorRank: '1S',
          aggressorGender: 'MASCULINO',
          victimRank: '2S',
          victimGender: 'FEMININO',
        },
        president as any,
      ),
    ).rejects.toMatchObject({ response: { code: 'RBAC_FORBIDDEN' } });
    expect(prisma.om.findUnique).not.toHaveBeenCalled();
  });

  it('filtra denúncias pela OM formal e gerenciadas, sem incluir a OM LDAP', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-formal' },
    ]);
    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-managed' },
    ]);

    const where = await (service as any).buildComplaintWhere(
      {},
      makeCpcaUser({ id: 'president-1', omId: 'om-ldap' }),
      CPCA_WORKFLOW_CONTEXT,
    );

    expect(where.omId).toEqual({ in: ['om-formal', 'om-managed'] });
  });

  it('usa os anos do fato e da notificação na lista paginada e na contagem total', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(25);
    const prisma = {
      cpcComplaintCase: { findMany, count },
      cpcaCommissionPresident: {
        findMany: jest.fn().mockResolvedValue([{ omId: 'om-1' }]),
      },
      cpcaCommissionMember: { findMany: jest.fn().mockResolvedValue([]) },
      cpcaCommissionCoverageOm: {
        findMany: jest.fn().mockResolvedValue([{ managedOmId: 'om-2' }]),
      },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    };
    const service = new CpcaService(
      prisma as unknown as PrismaService,
      createAuditMock() as unknown as AuditService,
    );

    const result = await service.list(
      { incidentYear: '2024', reportedYear: '2025', page: '2' },
      makeCpcaUser({ omId: 'om-1' }),
    );

    const where = {
      workflowScope: 'CPCA',
      omId: { in: ['om-1', 'om-2'] },
      incidentDate: {
        gte: new Date('2024-01-01T00:00:00.000Z'),
        lt: new Date('2025-01-01T00:00:00.000Z'),
      },
      reportedAt: {
        gte: new Date('2025-01-01T00:00:00.000Z'),
        lt: new Date('2026-01-01T00:00:00.000Z'),
      },
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(count).toHaveBeenCalledWith({ where });
    expect(result.total).toBe(25);
  });

  it('rejeita um ano inválido antes de consultar os reportes', async () => {
    const service = new CpcaService(
      {} as PrismaService,
      createAuditMock() as unknown as AuditService,
    );

    await expectReason(
      service.list(
        { reportedYear: '25' },
        makeCpcaUser({ omId: 'om-1', national: true }),
      ),
      'INVALID_YEAR',
    );
  });

  it('pagina e conta CPCA e SMIF juntos com um escopo de OM próprio para cada origem', async () => {
    const prisma = createPrismaMock();
    prisma.$transaction = (queries: Promise<unknown>[]) => Promise.all(queries);
    prisma.cpcComplaintCipavdThread = {
      findMany: jest.fn().mockResolvedValue([]),
    };
    prisma.cpcComplaintCase.findMany.mockResolvedValue([
      { id: 'smif-1', workflowScope: 'SMIF', caseNumber: 'SMIF-1' },
    ]);
    prisma.cpcComplaintCase.count.mockResolvedValue(21);
    prisma.cpcaCommissionPresident.findMany.mockResolvedValue([
      { omId: 'om-1' },
    ]);
    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-2' },
    ]);
    const service = new CpcaService(prisma, createAuditMock() as any);
    const user = makeCpcaUser({ omId: 'om-1' });
    user.permissions.push({
      resource: 'smif_complaints',
      action: 'view',
      scope: 'LOCALITY',
    });

    const result = await service.list(
      { scope: 'ALL', q: '2026', page: '2' },
      user,
    );
    const caseNumber = { contains: '2026', mode: 'insensitive' };
    const where = {
      OR: [
        { workflowScope: 'CPCA', omId: { in: ['om-1', 'om-2'] }, caseNumber },
        { workflowScope: 'SMIF', omId: 'om-1', caseNumber },
      ],
    };
    expect(prisma.cpcComplaintCase.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(prisma.cpcComplaintCase.count).toHaveBeenCalledWith({ where });
    expect(result.total).toBe(21);
    expect(result.items[0]).toMatchObject({
      workflowScope: 'SMIF',
      validation: null,
      inconsistencies: [],
    });
  });

  it.each([
    [false, undefined, {}],
    [true, 'PENDING', { validatedAt: null }],
    [true, 'VALIDATED', { validatedAt: { not: null } }],
  ] as const)(
    'consulta apenas CPCA com acesso SMIF=%s e validação=%s',
    async (canViewSmif, validationStatus, validationWhere) => {
      const prisma = createPrismaMock();
      prisma.$transaction = (queries: Promise<unknown>[]) =>
        Promise.all(queries);
      prisma.cpcComplaintCase.findMany.mockResolvedValue([]);
      prisma.cpcComplaintCase.count.mockResolvedValue(0);
      const service = new CpcaService(prisma, createAuditMock() as any);
      const user = makeCpcaUser({ omId: 'om-1', national: true });
      if (canViewSmif) {
        user.permissions.push({
          resource: 'smif_complaints',
          action: 'view',
          scope: 'NATIONAL',
        });
      }

      await service.list({ scope: 'ALL', validationStatus }, user);

      expect(prisma.cpcComplaintCase.count).toHaveBeenCalledWith({
        where: { workflowScope: 'CPCA', ...validationWhere },
      });
    },
  );

  it('bloqueia acesso de usuário CPCA local a caso fora da própria OM e das OMs geridas', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcaCommissionCoverageOm.findMany.mockResolvedValue([
      { managedOmId: 'om-2' },
    ]);

    await expectReason(
      (service as any).assertCaseAccess(
        { localityId: 'om-9', caseNumber: 'CPCA-TESTE-1' },
        makeCpcaUser({ omId: 'om-1' }),
        CPCA_WORKFLOW_CONTEXT,
      ),
      'RBAC_FORBIDDEN',
    );
  });

  it('permite acesso nacional sem restringir por OM', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    await expect(
      (service as any).assertCaseAccess(
        { localityId: 'om-9', caseNumber: 'CPCA-TESTE-2' },
        makeCpcaUser({ omId: 'om-1', national: true }),
        CPCA_WORKFLOW_CONTEXT,
      ),
    ).resolves.toBeUndefined();
  });
});

describe('CpcaService procedure summary', () => {
  it('conta e detalha somente reportes com processo e procedimento válidos', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);
    const scopedWhere = { workflowScope: 'CPCA', omId: 'om-1' };

    jest
      .spyOn(service as any, 'buildComplaintWhere')
      .mockResolvedValue(scopedWhere);
    prisma.cpcComplaintCase.count.mockResolvedValue(1);
    prisma.cpcComplaintCase.findMany.mockResolvedValue([
      {
        id: 'case-1',
        caseNumber: 'CPCA-2026-BACG-00001',
        workflowScope: 'CPCA',
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
        procedureCurrentSituation: 'MEDIDA_DISCIPLINAR_APLICADA',
        reportedAt: new Date('2026-08-20T12:00:00.000Z'),
        updatedAt: new Date('2026-08-22T12:00:00.000Z'),
        omId: 'om-1',
        localityId: null,
        om: { id: 'om-1', code: 'BACG', name: 'Base Aérea' },
        locality: null,
      },
    ]);

    const result = await service.procedureSummary(
      { status: 'INVESTIGATION' },
      makeCpcaUser({ omId: 'om-1', national: true }) as any,
    );

    const expectedProcedureFilter = {
      AND: [
        scopedWhere,
        {
          processOpened: true,
          procedureType: { notIn: ['NOT_DEFINED', 'NAO_HOUVE'] },
        },
      ],
    };
    expect(prisma.cpcComplaintCase.count).toHaveBeenCalledWith({
      where: expectedProcedureFilter,
    });
    expect(prisma.cpcComplaintCase.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expectedProcedureFilter }),
    );
    expect(result.summary.procedureCaseCount).toBe(1);
    expect(result.items[0]).toMatchObject({
      id: 'case-1',
      procedureType: 'SINDICANCIA',
      localityId: 'om-1',
      locality: { code: 'BACG' },
    });
  });
});

describe('CpcaService AI context', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resume casos CPCA, casos críticos e inconsistências para a IA', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);
    const futureReportedAt = new Date();
    futureReportedAt.setUTCDate(futureReportedAt.getUTCDate() + 2);
    futureReportedAt.setUTCHours(12, 0, 0, 0);
    const futureIncidentDate = new Date(futureReportedAt);
    futureIncidentDate.setUTCDate(futureIncidentDate.getUTCDate() + 1);

    prisma.cpcComplaintCase.findMany.mockResolvedValue([
      {
        id: 'case-1',
        caseNumber: 'CPCA-2026-BACG-00001',
        omId: 'om-1',
        localityId: 'om-1',
        complaintType: 'MORAL',
        detailedViolenceType: 'ASSEDIO_MORAL',
        incidentFrequency: 'UMA_VEZ',
        hierarchicalFunctionalRelation: 'SUPERIOR_HIERARQUICO',
        status: 'RECEIVED',
        procedureType: 'NOT_DEFINED',
        procedureCurrentSituation: null,
        reportedAt: new Date('2026-04-10T12:00:00.000Z'),
        incidentDate: new Date('2026-04-08T12:00:00.000Z'),
        updatedAt: new Date('2026-04-11T12:00:00.000Z'),
        retaliationRisk: true,
        om: { id: 'om-1', code: 'BACG', name: 'Base Aérea de Campo Grande' },
        locality: null,
      },
      {
        id: 'case-2',
        caseNumber: 'CPCA-2026-DCTA-00002',
        omId: 'om-2',
        localityId: 'om-2',
        complaintType: 'SEXUAL',
        detailedViolenceType: 'IMPORTUNACAO_SEXUAL',
        incidentFrequency: 'MAIS_DE_UMA_VEZ',
        hierarchicalFunctionalRelation: 'MESMA_GRADUACAO',
        status: 'ARCHIVED',
        procedureType: 'IPM',
        procedureCurrentSituation: 'ARQUIVADO_PELA_JUSTICA',
        reportedAt: futureReportedAt,
        incidentDate: futureIncidentDate,
        updatedAt: new Date('2026-04-20T12:00:00.000Z'),
        retaliationRisk: false,
        om: {
          id: 'om-2',
          code: 'DCTA',
          name: 'Departamento de Ciência e Tecnologia Aeroespacial',
        },
        locality: null,
      },
    ]);

    const result = await service.buildAiContext({
      query: 'Verifique o caso CPCA-2026-BACG-00001 e inconsistências',
      includeInconsistencies: true,
      limit: 6,
    });

    expect(result.summary.totalCases).toBe(2);
    expect(result.summary.openCases).toBe(1);
    expect(result.summary.archivedCases).toBe(0);
    expect(result.summary.concludedCases).toBe(1);
    expect(result.summary.inconsistentCases).toBe(2);
    expect(result.inconsistencySummary.map((item) => item.code)).toEqual(
      expect.arrayContaining([
        'ICA_25_26',
        'DATE_IN_FUTURE',
        'INCIDENT_AFTER_REPORT',
        'ICA_32_II_IMPORTUNACAO',
      ]),
    );
    expect(result.matchedCases[0]?.caseNumber).toBe('CPCA-2026-BACG-00001');
    expect(result.references[0]?.href).toContain(
      '/cpca-cases?q=CPCA-2026-BACG-00001',
    );
    expect(result.normativeReferences.map((item) => item.code)).toContain(
      'ICA_25_26',
    );
  });
});
