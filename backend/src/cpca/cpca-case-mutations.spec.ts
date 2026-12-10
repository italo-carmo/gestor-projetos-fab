import { HttpException } from '@nestjs/common';
import {
  CPCA_WORKFLOW_CONTEXT,
  CpcaService,
  SMIF_WORKFLOW_CONTEXT,
} from './cpca.service';

const military = (identifier: string) => ({
  kind: 'MILITAR' as const,
  identifier,
  fullName: `Militar de Teste ${identifier}`,
});
const directory = {
  lookupBySaram: async (saram: string) => ({
    numeroOrdem: saram,
    name: military(saram).fullName,
  }),
};
const reportedPeople = {
  accusedIdentity: military('9900001'),
  victims: [
    {
      id: 'victim-test',
      identity: military('9900002'),
      victimRank: '2S',
      victimGender: 'FEMININO' as const,
      isNotifier: true,
      occurrenceForms: [],
    },
  ],
};
const complaintDates = {
  reportedAt: '2026-11-10',
  incidentDate: '2026-11-09',
};

function createPrismaMock() {
  return {
    om: {
      findUnique: jest.fn(),
    },
    cpcComplaintCase: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    cpcComplaintStatusHistory: {
      create: jest.fn(),
    },
    cpcComplaintValidationLog: {
      create: jest.fn(),
    },
  } as any;
}

function createAuditMock() {
  return {
    log: jest.fn().mockResolvedValue(undefined),
  };
}

function makeUser() {
  return {
    id: 'user-1',
    name: 'Usuário Teste',
    email: 'user@test.mil.br',
    omId: 'om-1',
    localityId: 'om-1',
    roles: [{ id: 'role-1', name: 'CPCA', permissions: [] }],
    allRoles: [{ id: 'role-1', name: 'CPCA', permissions: [] }],
    permissions: [
      { resource: 'cpca_cases', action: 'view', scope: 'NATIONAL' },
      { resource: 'cpca_cases', action: 'create', scope: 'NATIONAL' },
      { resource: 'cpca_cases', action: 'update', scope: 'NATIONAL' },
      { resource: 'smif_complaints', action: 'view', scope: 'NATIONAL' },
      { resource: 'smif_complaints', action: 'create', scope: 'NATIONAL' },
      { resource: 'smif_complaints', action: 'update', scope: 'NATIONAL' },
    ],
    moduleAccessOverrides: [],
  };
}

function makeValidationUser(roleName = 'TI') {
  return {
    ...makeUser(),
    roles: [{ id: 'role-validation', name: roleName, permissions: [] }],
    allRoles: [{ id: 'role-validation', name: roleName, permissions: [] }],
  };
}

function makeCurrentComplaint(overrides: Record<string, unknown> = {}) {
  return {
    id: 'case-1',
    omId: 'om-1',
    localityId: null,
    caseNumber: 'CPCA-2026-BACG-00001',
    workflowScope: 'CPCA',
    complaintType: 'MORAL',
    reportedAt: new Date(complaintDates.reportedAt),
    incidentDate: new Date(complaintDates.incidentDate),
    evidenceSummary: 'Resumo anterior.',
    victimIsNotifier: true,
    victimRank: '2S',
    victimGender: 'FEMININO',
    victimAgeRange: null,
    notifierRank: '2S',
    notifierGender: 'FEMININO',
    notifierAgeRange: null,
    confidentialityTermSigned: false,
    status: 'RECEIVED',
    procedureType: 'NOT_DEFINED',
    processOpened: null,
    processNotOpenedReason: null,
    procedureCurrentSituation: null,
    preliminaryReportGenerated: false,
    preliminaryReportDate: null,
    procedureStartDate: null,
    procedureEndDate: null,
    subsequentProcedureOpened: null,
    subsequentProcedureNotOpenedReason: null,
    subsequentProcedureType: null,
    subsequentProcedureStatus: null,
    subsequentProcedureReference: null,
    subsequentProcedureCurrentSituation: null,
    subsequentProcedureStartDate: null,
    subsequentProcedureEndDate: null,
    victimAccusedSeparationEvaluated: false,
    victimAccusedSeparationApplied: false,
    outsourcedAccused: false,
    contractorReferralDate: null,
    accusedDefenseEnsured: false,
    outcomeSummary: null,
    archiveReason: null,
    archivedAt: null,
    ...overrides,
  };
}

function makePersistedComplaintFromCreate(
  data: any,
  extras: Record<string, unknown> = {},
) {
  const omId = String(data?.om?.connect?.id ?? 'om-1');
  const omCode = String(extras.omCode ?? 'BACG');
  const omName = String(extras.omName ?? 'Base Aérea');

  return {
    id: String(extras.id ?? 'case-1'),
    caseNumber: data.caseNumber,
    workflowScope: data.workflowScope,
    omId,
    localityId: null,
    complaintType: data.complaintType,
    detailedViolenceType: data.detailedViolenceType,
    detailedViolenceTypes: data.detailedViolenceTypes,
    notifierType: data.notifierType,
    status: data.status,
    procedureType: data.procedureType,
    processOpened: data.processOpened ?? null,
    processNotOpenedReason: data.processNotOpenedReason ?? null,
    procedureCurrentSituation: data.procedureCurrentSituation ?? null,
    reportedAt: data.reportedAt,
    incidentDate: data.incidentDate ?? null,
    occurrenceForm: data.occurrenceForm ?? null,
    occurrenceForms: data.occurrenceForms ?? [],
    victimIsNotifier: data.victimIsNotifier,
    victims: data.victims,
    notifierRank: data.notifierRank,
    notifierGender: data.notifierGender,
    notifierAgeRange: data.notifierAgeRange,
    evidenceSummary: data.evidenceSummary ?? null,
    archiveReason: data.archiveReason ?? null,
    archivedAt: data.archivedAt ?? null,
    om: { id: omId, code: omCode, name: omName },
    locality: null,
    ...extras,
  };
}

function makePersistedComplaintFromUpdate(
  data: any,
  extras: Record<string, unknown> = {},
) {
  const omId = String(data?.om?.connect?.id ?? extras.omId ?? 'om-1');
  const omCode = String(extras.omCode ?? 'BACG');
  const omName = String(extras.omName ?? 'Base Aérea');

  return {
    id: String(extras.id ?? 'case-1'),
    caseNumber: String(extras.caseNumber ?? 'CPCA-2026-BACG-00001'),
    workflowScope: String(extras.workflowScope ?? 'CPCA'),
    omId,
    localityId: null,
    complaintType: data.complaintType ?? extras.complaintType ?? 'MORAL',
    notifierType: data.notifierType ?? extras.notifierType ?? 'VITIMA',
    status: data.status ?? extras.status ?? 'RECEIVED',
    procedureType: data.procedureType ?? extras.procedureType ?? 'NOT_DEFINED',
    processOpened:
      data.processOpened !== undefined
        ? data.processOpened
        : (extras.processOpened ?? null),
    processNotOpenedReason:
      data.processNotOpenedReason !== undefined
        ? data.processNotOpenedReason
        : (extras.processNotOpenedReason ?? null),
    procedureCurrentSituation:
      data.procedureCurrentSituation ??
      extras.procedureCurrentSituation ??
      null,
    reportedAt: data.reportedAt ?? extras.reportedAt ?? null,
    incidentDate: data.incidentDate ?? extras.incidentDate ?? null,
    occurrenceForm:
      data.occurrenceForm !== undefined
        ? data.occurrenceForm
        : (extras.occurrenceForm ?? null),
    occurrenceForms:
      data.occurrenceForms !== undefined
        ? data.occurrenceForms
        : (extras.occurrenceForms ?? []),
    victimIsNotifier: data.victimIsNotifier ?? extras.victimIsNotifier ?? true,
    victims: data.victims ?? extras.victims,
    notifierRank: data.notifierRank ?? extras.notifierRank ?? '2S',
    notifierGender: data.notifierGender ?? extras.notifierGender ?? 'FEMININO',
    notifierAgeRange:
      data.notifierAgeRange !== undefined
        ? data.notifierAgeRange
        : (extras.notifierAgeRange ?? null),
    evidenceSummary:
      data.evidenceSummary !== undefined
        ? data.evidenceSummary
        : (extras.evidenceSummary ?? null),
    archiveReason:
      data.archiveReason !== undefined
        ? data.archiveReason
        : (extras.archiveReason ?? null),
    archivedAt:
      data.archivedAt !== undefined
        ? data.archivedAt
        : (extras.archivedAt ?? null),
    om: { id: omId, code: omCode, name: omName },
    locality: null,
    ...extras,
    detailedViolenceType:
      data.detailedViolenceType === undefined
        ? extras.detailedViolenceType
        : data.detailedViolenceType,
    detailedViolenceTypes:
      data.detailedViolenceTypes ?? extras.detailedViolenceTypes,
  };
}

async function expectReason(promise: Promise<unknown>, reason: string) {
  try {
    await promise;
    throw new Error(`Expected rejection with reason ${reason}.`);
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

describe('CpcaService case mutations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([CPCA_WORKFLOW_CONTEXT, SMIF_WORKFLOW_CONTEXT])(
    '$workflowScope: salva vítimas e ocorrências próprias e deriva os dados da vítima noticiante',
    async (context) => {
      const prisma = createPrismaMock();
      const audit = createAuditMock();
      const service = new CpcaService(prisma, audit as any, directory as any);
      jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
      jest
        .spyOn(service as any, 'assertCaseAccess')
        .mockResolvedValue(undefined);
      const victims = [
        {
          id: 'v1',
          victimRank: '2S',
          victimGender: 'FEMININO',
          victimAgeRange: '19_25',
          incidentFrequency: 'DUAS_VEZES',
          hierarchicalFunctionalRelation: 'SUPERIOR_HIERARQUICO',
          occurrenceForms: ['HUMILHACAO_PUBLICA'],
          isNotifier: false,
        },
        {
          id: 'v2',
          victimRank: '1T',
          victimGender: 'MASCULINO',
          victimAgeRange: '31_35',
          incidentFrequency: 'UMA_VEZ',
          hierarchicalFunctionalRelation: 'MESMA_GRADUACAO',
          occurrenceForms: ['AMEACAS_INTIMIDACAO'],
          isNotifier: true,
        },
      ];
      prisma.cpcComplaintCase.findUnique.mockResolvedValue(
        makeCurrentComplaint({ workflowScope: context.workflowScope }),
      );
      prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
        makePersistedComplaintFromUpdate(data),
      );
      const result = await service.update(
        'case-1',
        {
          victims: victims.map((v, i) => ({
            ...v,
            identity: military(String(9900002 + i)),
          })),
        } as any,
        makeUser() as any,
        context,
      );
      const data = prisma.cpcComplaintCase.update.mock.calls[0][0].data;
      expect(data.victims).toEqual(victims);
      expect(data).toMatchObject({
        victimRank: '2S',
        victimGender: 'FEMININO',
        incidentFrequency: 'DUAS_VEZES',
        occurrenceForms: ['HUMILHACAO_PUBLICA'],
        notifierRank: '1T',
        notifierGender: 'MASCULINO',
        notifierAgeRange: '31_35',
      });
      expect(result.victims).toEqual(victims);

      prisma.cpcComplaintCase.findUnique.mockResolvedValue(
        makeCurrentComplaint({ workflowScope: context.workflowScope, victims }),
      );
      const legacyUpdate = await service.update(
        'case-1',
        { victimRank: 'CAP' },
        makeUser() as any,
        context,
      );
      expect(legacyUpdate.victims).toHaveLength(2);
      expect(legacyUpdate.victims[1]).toEqual(victims[1]);

      const removed = await service.update(
        'case-1',
        { victims: [victims[1]] } as any,
        makeUser() as any,
        context,
      );
      expect(removed.victims).toEqual([victims[1]]);
      expect(
        prisma.cpcComplaintCase.update.mock.calls.at(-1)[0].data,
      ).toMatchObject({
        victimRank: '1T',
        incidentFrequency: 'UMA_VEZ',
        occurrenceForms: ['AMEACAS_INTIMIDACAO'],
      });
      expect(audit.log).toHaveBeenCalled();
    },
  );

  it.each([CPCA_WORKFLOW_CONTEXT, SMIF_WORKFLOW_CONTEXT])(
    '$workflowScope: exige início do procedimento na criação quando o processo está aberto',
    async (context) => {
      const prisma = createPrismaMock();
      const service = new CpcaService(
        prisma,
        createAuditMock() as any,
        directory as any,
      );
      jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
      jest
        .spyOn(service as any, 'getScopeConstraints')
        .mockReturnValue({ localityId: 'om-1' });
      jest
        .spyOn(service as any, 'resolveTargetLocalityId')
        .mockResolvedValue('om-1');
      jest
        .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
        .mockResolvedValue('BACG');
      jest
        .spyOn(service as any, 'generateCaseNumber')
        .mockResolvedValue('TESTE-001');
      prisma.om.findUnique.mockResolvedValue({ id: 'om-1', code: 'BACG' });
      prisma.cpcComplaintCase.create.mockImplementation(async ({ data }: any) =>
        makePersistedComplaintFromCreate(data),
      );
      const payload = {
        ...complaintDates,
        ...reportedPeople,
        complaintType: 'MORAL',
        aggressorRank: '1S',
        aggressorGender: 'MASCULINO',
        victimRank: '2S',
        victimGender: 'FEMININO',
        processOpened: true,
        procedureType: 'IPM',
      };
      for (const procedureStartDate of [undefined, null, '']) {
        await expectReason(
          service.create(
            { ...payload, procedureStartDate } as any,
            makeUser() as any,
            context,
          ),
          'PROCESS_OPENED_REQUIRES_START_DATE',
        );
      }
      expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
      await service.create(
        { ...payload, procedureStartDate: '2026-11-10' } as any,
        makeUser() as any,
        context,
      );
      expect(
        prisma.cpcComplaintCase.create.mock.calls[0][0].data.procedureStartDate.toISOString(),
      ).toContain('2026-11-10');

      const victims = [
        {
          id: 'first',
          victimRank: '2S',
          victimGender: 'FEMININO',
          victimAgeRange: '19_25',
          incidentFrequency: 'DUAS_VEZES',
          hierarchicalFunctionalRelation: 'SUPERIOR_HIERARQUICO',
          occurrenceForms: ['HUMILHACAO_PUBLICA'],
          isNotifier: false,
        },
        {
          id: 'second',
          victimRank: '1T',
          victimGender: 'MASCULINO',
          victimAgeRange: '31_35',
          incidentFrequency: 'UMA_VEZ',
          hierarchicalFunctionalRelation: 'MESMA_GRADUACAO',
          occurrenceForms: ['AMEACAS_INTIMIDACAO'],
          isNotifier: true,
        },
      ];
      const created = await service.create(
        {
          ...payload,
          victims: victims.map((v, i) => ({
            ...v,
            identity: military(String(9900002 + i)),
          })),
          procedureStartDate: '2026-11-10',
        } as any,
        makeUser() as any,
        context,
      );
      expect(created.victims).toEqual(victims);
      expect(
        prisma.cpcComplaintCase.create.mock.calls.at(-1)[0].data,
      ).toMatchObject({
        victims,
        victimRank: '2S',
        victimGender: 'FEMININO',
        occurrenceForms: ['HUMILHACAO_PUBLICA'],
        notifierRank: '1T',
        notifierGender: 'MASCULINO',
      });
    },
  );

  it.each([CPCA_WORKFLOW_CONTEXT, SMIF_WORKFLOW_CONTEXT])(
    '$workflowScope: mantém a data existente e rejeita remoção ou edição de processo aberto sem início',
    async (context) => {
      const prisma = createPrismaMock();
      const service = new CpcaService(
        prisma,
        createAuditMock() as any,
        directory as any,
      );
      jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
      jest
        .spyOn(service as any, 'assertCaseAccess')
        .mockResolvedValue(undefined);
      const current = makeCurrentComplaint({
        workflowScope: context.workflowScope,
        processOpened: true,
        procedureType: 'IPM',
        procedureStartDate: new Date('2026-11-10T12:00:00Z'),
      });
      prisma.cpcComplaintCase.findUnique.mockResolvedValue(current);
      prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
        makePersistedComplaintFromUpdate(data),
      );
      await service.update('case-1', {}, makeUser() as any, context);
      expect(
        prisma.cpcComplaintCase.update.mock.calls[0][0].data.procedureStartDate,
      ).toEqual(current.procedureStartDate);
      prisma.cpcComplaintCase.update.mockClear();
      await expectReason(
        service.update(
          'case-1',
          { procedureStartDate: null } as any,
          makeUser() as any,
          context,
        ),
        'PROCESS_OPENED_REQUIRES_START_DATE',
      );
      prisma.cpcComplaintCase.findUnique.mockResolvedValue({
        ...current,
        procedureStartDate: null,
      });
      await expectReason(
        service.update('case-1', {}, makeUser() as any, context),
        'PROCESS_OPENED_REQUIRES_START_DATE',
      );
      expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
    },
  );

  it('cria denúncia CPCA com defaults, vínculo em OM e histórico inicial', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any, directory as any);

    prisma.om.findUnique.mockResolvedValue({
      id: 'om-1',
      code: 'BACG',
    });
    prisma.cpcComplaintCase.create.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromCreate(data),
    );

    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest
      .spyOn(service as any, 'generateCaseNumber')
      .mockResolvedValue('CPCA-2026-BACG-00001');

    const result = await service.create(
      {
        ...complaintDates,
        ...reportedPeople,
        complaintType: 'MORAL',
        aggressorRank: '1S',
        aggressorGender: 'MASCULINO',
        victimRank: '2S',
        victimGender: 'FEMININO',
        victims: [
          {
            ...reportedPeople.victims[0],
            occurrenceForms: [' APP ', 'EMAIL', 'APP '],
          },
        ],
        evidenceSummary: 'O capitão Silva recebeu o relato de Maria Teste.',
      } as any,
      makeUser() as any,
    );

    const createCall = prisma.cpcComplaintCase.create.mock.calls[0]?.[0];
    expect(createCall.data.workflowScope).toBe('CPCA');
    expect(createCall.data.om).toEqual({ connect: { id: 'om-1' } });
    expect(createCall.data).not.toHaveProperty('localityId');
    expect(createCall.data.status).toBe('RECEIVED');
    expect(createCall.data.procedureType).toBe('NOT_DEFINED');
    expect(createCall.data.occurrenceForm).toBe('APP');
    expect(createCall.data.occurrenceForms).toEqual(['APP', 'EMAIL']);
    expect(createCall.data.evidenceSummary).toBe(
      'O capitão Silva recebeu o relato de Maria Teste.',
    );
    expect(createCall.data.victimIsNotifier).toBe(true);
    expect(createCall.data.notifierRank).toBe('2S');
    expect(createCall.data.victimInformedOfOutcome).toBe(false);
    expect(createCall.data.accusedInformedOfOutcome).toBe(false);
    expect(prisma.cpcComplaintStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        complaintCaseId: 'case-1',
        toStatus: 'RECEIVED',
        toProcedure: 'NOT_DEFINED',
        note: 'Registro inicial da notificação.',
      }),
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: 'cpca_cases',
        action: 'create',
        entityId: 'case-1',
      }),
    );
    expect(result).toMatchObject({
      caseNumber: 'CPCA-2026-BACG-00001',
      workflowScope: 'CPCA',
      localityId: 'om-1',
      locality: { id: 'om-1', code: 'BACG', name: 'Base Aérea' },
    });
  });

  it('cria denúncia SMIF com notificador distinto da vítima', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any, directory as any);

    prisma.om.findUnique.mockResolvedValue({
      id: 'om-1',
      code: 'BACG',
    });
    prisma.cpcComplaintCase.create.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromCreate(data, {
        caseNumber: data.caseNumber,
        workflowScope: data.workflowScope,
      }),
    );

    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest
      .spyOn(service as any, 'generateCaseNumber')
      .mockResolvedValue('SMIF-2026-BACG-00001');

    const result = await service.create(
      {
        ...complaintDates,
        ...reportedPeople,
        complaintType: 'SEXUAL',
        aggressorRank: '1S',
        aggressorGender: 'MASCULINO',
        victimRank: '2S',
        victimGender: 'FEMININO',
        victimIsNotifier: false,
        notifierRank: '1T',
        notifierGender: 'MASCULINO',
        notifierAgeRange: '31_35',
        confidentialityTermSigned: true,
        victims: [
          { ...reportedPeople.victims[0], occurrenceForms: [' email '] },
        ],
      } as any,
      makeUser() as any,
      SMIF_WORKFLOW_CONTEXT,
    );

    const createCall = prisma.cpcComplaintCase.create.mock.calls[0]?.[0];
    expect(createCall.data.workflowScope).toBe('SMIF');
    expect(createCall.data.caseNumber).toBe('SMIF-2026-BACG-00001');
    expect(createCall.data.occurrenceForm).toBe('email');
    expect(createCall.data.occurrenceForms).toEqual(['email']);
    expect(createCall.data.victimIsNotifier).toBe(false);
    expect(createCall.data.notifierRank).toBe('1T');
    expect(createCall.data.notifierGender).toBe('MASCULINO');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: 'smif_complaints',
        action: 'create',
        entityId: 'case-1',
      }),
    );
    expect(result).toMatchObject({
      caseNumber: 'SMIF-2026-BACG-00001',
      workflowScope: 'SMIF',
      localityId: 'om-1',
    });
  });

  it.each([
    { context: CPCA_WORKFLOW_CONTEXT, status: 'ARCHIVED' },
    { context: SMIF_WORKFLOW_CONTEXT, status: 'CONCLUDED' },
  ] as const)(
    'bloqueia $status na criação de $context.workflowScope',
    async ({ context, status }) => {
      const prisma = createPrismaMock();
      const audit = createAuditMock();
      const service = new CpcaService(prisma, audit as any, directory as any);

      prisma.om.findUnique.mockResolvedValue({
        id: 'om-1',
        code: 'BACG',
      });

      jest
        .spyOn(service as any, 'getScopeConstraints')
        .mockReturnValue({ localityId: 'om-1' });
      jest
        .spyOn(service as any, 'resolveTargetLocalityId')
        .mockResolvedValue('om-1');
      jest
        .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
        .mockResolvedValue('BACG');
      jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');

      await expectReason(
        service.create(
          {
            ...complaintDates,
            ...reportedPeople,
            complaintType: 'MORAL',
            aggressorRank: '1S',
            aggressorGender: 'MASCULINO',
            victimRank: '2S',
            victimGender: 'FEMININO',
            status,
          } as any,
          makeUser() as any,
          context,
        ),
        'INITIAL_STATUS_MUST_BE_OPEN',
      );

      expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
      expect(prisma.cpcComplaintStatusHistory.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      closure: {
        outcomeSummary: 'Apuração finalizada e resultado comunicado.',
        accusedDefenseEnsured: true,
      },
      incomplete: { outcomeSummary: undefined },
      reason: 'OUTCOME_SUMMARY_REQUIRED_FOR_CLOSURE',
    },
    {
      closure: {
        outcomeSummary: 'Apuração finalizada e resultado comunicado.',
        accusedDefenseEnsured: true,
      },
      incomplete: { accusedDefenseEnsured: false },
      reason: 'DEFENSE_CONFIRMATION_REQUIRED_FOR_CLOSURE',
    },
    {
      closure: {
        procedureCurrentSituation: 'ARQUIVADO_PELA_JUSTICA',
        archiveReason: 'Arquivamento determinado por decisão judicial.',
      },
      incomplete: { archiveReason: undefined },
      reason: 'ARCHIVE_REASON_REQUIRED_FOR_ARCHIVE',
    },
  ] as const)(
    'aceita o primeiro salvamento CPCA como concluído após validar $reason',
    async ({ closure, incomplete, reason }) => {
      const prisma = createPrismaMock();
      const service = new CpcaService(
        prisma,
        createAuditMock() as any,
        directory as any,
      );
      prisma.om.findUnique.mockResolvedValue({ id: 'om-1', code: 'BACG' });
      prisma.cpcComplaintCase.create.mockImplementation(async ({ data }: any) =>
        makePersistedComplaintFromCreate(data),
      );
      jest
        .spyOn(service as any, 'generateCaseNumber')
        .mockResolvedValue('CPCA-2026-BACG-00001');
      const payload = {
        ...complaintDates,
        ...reportedPeople,
        omId: 'om-1',
        complaintType: 'MORAL',
        aggressorRank: '1S',
        aggressorGender: 'MASCULINO',
        victimRank: '2S',
        victimGender: 'FEMININO',
        status: 'CONCLUDED',
        processOpened: true,
        procedureType: 'IPM',
        procedureStartDate: '2026-11-10',
        ...closure,
      } as const;

      await expectReason(
        service.create({ ...payload, ...incomplete }, makeUser() as any),
        reason,
      );
      expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();

      const result = await service.create(payload, makeUser() as any);
      expect(result).toMatchObject({
        status: 'CONCLUDED',
        archivedAt: expect.any(Date),
      });
      expect(prisma.cpcComplaintCase.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining(closure) }),
      );
      expect(prisma.cpcComplaintStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus: null,
          toStatus: 'CONCLUDED',
        }),
      });
    },
  );

  it('refaz a geração do número do caso quando ocorre conflito de caseNumber', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any, directory as any);

    prisma.om.findUnique.mockResolvedValue({
      id: 'om-1',
      code: 'BACG',
    });
    prisma.cpcComplaintCase.create
      .mockRejectedValueOnce({
        code: 'P2002',
        meta: { target: ['caseNumber'] },
      })
      .mockImplementationOnce(async ({ data }: any) =>
        makePersistedComplaintFromCreate(data),
      );

    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest
      .spyOn(service as any, 'generateCaseNumber')
      .mockResolvedValueOnce('CPCA-2026-BACG-00001')
      .mockResolvedValueOnce('CPCA-2026-BACG-00002');

    const result = await service.create(
      {
        ...complaintDates,
        ...reportedPeople,
        complaintType: 'MORAL',
        aggressorRank: '1S',
        aggressorGender: 'MASCULINO',
        victimRank: '2S',
        victimGender: 'FEMININO',
      } as any,
      makeUser() as any,
    );

    expect((service as any).generateCaseNumber).toHaveBeenCalledTimes(2);
    expect(prisma.cpcComplaintCase.create).toHaveBeenCalledTimes(2);
    expect(result.caseNumber).toBe('CPCA-2026-BACG-00002');
  });

  it('rejeita criação quando o notificador é diferente e os dados obrigatórios não vieram', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.om.findUnique.mockResolvedValue({
      id: 'om-1',
      code: 'BACG',
    });

    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');

    await expectReason(
      service.create(
        {
          ...complaintDates,
          ...reportedPeople,
          complaintType: 'MORAL',
          aggressorRank: '1S',
          aggressorGender: 'MASCULINO',
          victimRank: '2S',
          victimGender: 'FEMININO',
          victimIsNotifier: false,
          notifierGender: 'MASCULINO',
        } as any,
        makeUser() as any,
      ),
      'NOTIFIER_RANK_REQUIRED_WHEN_DIFFERENT',
    );

    expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
  });

  it('exige justificativa quando o processo não foi aberto', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.om.findUnique.mockResolvedValue({ id: 'om-1', code: 'BACG' });
    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');

    await expectReason(
      service.create(
        {
          ...complaintDates,
          ...reportedPeople,
          complaintType: 'MORAL',
          aggressorRank: '1S',
          aggressorGender: 'MASCULINO',
          victimRank: '2S',
          victimGender: 'FEMININO',
          processOpened: false,
          processNotOpenedReason: '   ',
        } as any,
        makeUser() as any,
      ),
      'PROCESS_NOT_OPENED_REASON_REQUIRED',
    );

    expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
  });

  it('exige um procedimento válido quando o processo foi aberto', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.om.findUnique.mockResolvedValue({ id: 'om-1', code: 'BACG' });
    jest
      .spyOn(service as any, 'getScopeConstraints')
      .mockReturnValue({ localityId: 'om-1' });
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-1');
    jest
      .spyOn(service as any, 'resolveCpcaManagerLocalityCode')
      .mockResolvedValue('BACG');
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');

    for (const procedureType of ['NOT_DEFINED', 'NAO_HOUVE']) {
      await expectReason(
        service.create(
          {
            ...complaintDates,
            ...reportedPeople,
            complaintType: 'MORAL',
            aggressorRank: '1S',
            aggressorGender: 'MASCULINO',
            victimRank: '2S',
            victimGender: 'FEMININO',
            processOpened: true,
            procedureType,
          } as any,
          makeUser() as any,
        ),
        'PROCESS_OPENED_REQUIRES_DEFINED_PROCEDURE',
      );
    }

    expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
  });

  it('rejeita natureza do relato legada em um novo reporte', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    await expectReason(
      service.create(
        {
          ...complaintDates,
          ...reportedPeople,
          complaintType: 'MORAL',
          aggressorRank: '1S',
          aggressorGender: 'MASCULINO',
          victimRank: '2S',
          victimGender: 'FEMININO',
          detailedViolenceType: 'INJURIA',
        } as any,
        makeUser() as any,
      ),
      'DETAILED_VIOLENCE_TYPE_NOT_SELECTABLE',
    );

    expect(prisma.cpcComplaintCase.create).not.toHaveBeenCalled();
  });

  it('exige sigilo para natureza sexual em uma seleção mista e registra todas as naturezas', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);
    const current = makeCurrentComplaint({ detailedViolenceType: 'INJURIA' });
    prisma.cpcComplaintCase.findUnique.mockResolvedValue(current);
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);
    const payload = {
      complaintType: 'MORAL',
      detailedViolenceTypes: ['INJURIA', 'IMPORTUNACAO_SEXUAL'],
    } as const;

    await expectReason(
      service.update(
        'case-1',
        {
          ...payload,
          detailedViolenceTypes: [...payload.detailedViolenceTypes],
        },
        makeUser() as any,
      ),
      'CONFIDENTIALITY_TERM_REQUIRED_FOR_SEXUAL',
    );
    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();

    const result = await service.update(
      'case-1',
      {
        ...payload,
        detailedViolenceTypes: [...payload.detailedViolenceTypes],
        confidentialityTermSigned: true,
      },
      makeUser() as any,
    );
    expect(result).toMatchObject({
      complaintType: 'SEXUAL',
      detailedViolenceType: 'INJURIA',
      detailedViolenceTypes: payload.detailedViolenceTypes,
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        diffJson: expect.objectContaining({
          changedFields: expect.arrayContaining([
            expect.objectContaining({
              field: 'detailedViolenceType',
              previous: ['INJURIA'],
              next: payload.detailedViolenceTypes,
            }),
          ]),
        }),
      }),
    );
  });

  it('preserva natureza do relato legada quando o registro antigo é editado', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({ detailedViolenceType: 'INJURIA' }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        detailedViolenceType: 'INJURIA',
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await service.update(
      'case-1',
      { detailedViolenceType: 'INJURIA' } as any,
      makeUser() as any,
    );

    expect(
      prisma.cpcComplaintCase.update.mock.calls[0]?.[0]?.data
        ?.detailedViolenceType,
    ).toBe('INJURIA');
  });

  it('impede trocar um registro antigo para outra natureza legada', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({ detailedViolenceType: 'INJURIA' }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        { detailedViolenceType: 'CALUNIA' } as any,
        makeUser() as any,
      ),
      'DETAILED_VIOLENCE_TYPE_NOT_SELECTABLE',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('atualiza denúncia sem transição de status e sem criar novo histórico', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint(),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        omId: 'om-2',
        omCode: 'BASP',
        omName: 'Base Aérea de São Paulo',
        evidenceSummary: data.evidenceSummary,
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);
    jest
      .spyOn(service as any, 'resolveTargetLocalityId')
      .mockResolvedValue('om-2');

    const result = await service.update(
      'case-1',
      {
        omId: 'om-2',
        occurrenceForms: [' APP ', 'EMAIL', 'APP '],
        victimIsNotifier: false,
        notifierRank: '1T',
        notifierGender: 'MASCULINO',
        notifierAgeRange: '31_35',
        victimInformedOfOutcome: true,
        accusedInformedOfOutcome: false,
        evidenceSummary: 'Resumo atualizado sem mudança de fluxo.',
      } as any,
      makeUser() as any,
    );

    const updateCall = prisma.cpcComplaintCase.update.mock.calls[0]?.[0];
    expect(updateCall.data.om).toEqual({ connect: { id: 'om-2' } });
    expect(updateCall.data.locality).toEqual({ disconnect: true });
    expect(updateCall.data).not.toHaveProperty('localityId');
    expect(updateCall.data.occurrenceForm).toBe('APP');
    expect(updateCall.data.occurrenceForms).toEqual(['APP', 'EMAIL']);
    expect(updateCall.data.victimIsNotifier).toBe(false);
    expect(updateCall.data.notifierRank).toBe('1T');
    expect(updateCall.data.notifierGender).toBe('MASCULINO');
    expect(updateCall.data.victimInformedOfOutcome).toBe(true);
    expect(updateCall.data.accusedInformedOfOutcome).toBe(false);
    expect(updateCall.data.updatedBy).toEqual({ connect: { id: 'user-1' } });
    expect(prisma.cpcComplaintStatusHistory.create).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: 'cpca_cases',
        action: 'update',
        entityId: 'case-1',
      }),
    );
    expect(result).toMatchObject({
      localityId: 'om-2',
      locality: {
        id: 'om-2',
        code: 'BASP',
        name: 'Base Aérea de São Paulo',
      },
    });
  });

  it('obriga ajustar um procedimento inválido já salvo como aberto', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        processOpened: true,
        procedureType: 'NAO_HOUVE',
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        { evidenceSummary: 'Tentativa de edição sem corrigir o procedimento.' },
        makeUser() as any,
      ),
      'PROCESS_OPENED_REQUIRES_DEFINED_PROCEDURE',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('limpa os dados processuais ao registrar que não abriu processo', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
        procedureCurrentSituation: 'EM_ANDAMENTO',
        procedureReference: 'REF-123',
        procedureNotes: 'Dados anteriores.',
        preliminaryReportGenerated: true,
        preliminaryReportDate: new Date('2026-08-01T12:00:00.000Z'),
        procedureStartDate: new Date('2026-08-02T12:00:00.000Z'),
        procedureEndDate: new Date('2026-08-20T12:00:00.000Z'),
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: 'INVESTIGATION',
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await service.update(
      'case-1',
      {
        processOpened: false,
        processNotOpenedReason:
          'A análise preliminar não identificou elementos para instauração.',
      } as any,
      makeUser() as any,
    );

    const updateData = prisma.cpcComplaintCase.update.mock.calls[0]?.[0]?.data;
    expect(updateData).toMatchObject({
      processOpened: false,
      processNotOpenedReason:
        'A análise preliminar não identificou elementos para instauração.',
      procedureType: 'NOT_DEFINED',
      procedureCurrentSituation: null,
      procedureReference: null,
      procedureNotes: null,
      preliminaryReportGenerated: false,
      preliminaryReportDate: null,
      procedureStartDate: null,
      procedureEndDate: null,
    });
  });

  it('salva as datas do procedimento quando o intervalo é válido', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await service.update(
      'case-1',
      {
        procedureStartDate: '2026-08-02',
        procedureEndDate: '2026-08-20',
      },
      makeUser() as any,
    );

    const updateData = prisma.cpcComplaintCase.update.mock.calls[0]?.[0]?.data;
    expect(updateData.procedureStartDate).toBeInstanceOf(Date);
    expect(updateData.procedureStartDate.toISOString()).toContain('2026-08-02');
    expect(updateData.procedureEndDate).toBeInstanceOf(Date);
    expect(updateData.procedureEndDate.toISOString()).toContain('2026-08-20');
  });

  it('rejeita término do procedimento anterior ao início', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        {
          procedureStartDate: '2026-08-20',
          procedureEndDate: '2026-08-02',
        },
        makeUser() as any,
      ),
      'PROCEDURE_END_DATE_BEFORE_START_DATE',
    );
    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('exige justificativa quando não há novo procedimento após a Sindicância', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
        procedureStartDate: new Date('2026-08-02T12:00:00Z'),
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        { subsequentProcedureOpened: false },
        makeUser() as any,
      ),
      'SUBSEQUENT_PROCEDURE_NOT_OPENED_REASON_REQUIRED',
    );
    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('salva o novo procedimento aberto ao final da Sindicância', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
        procedureStartDate: new Date('2026-08-02T12:00:00Z'),
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await service.update(
      'case-1',
      {
        subsequentProcedureOpened: true,
        subsequentProcedureType: 'IPM',
        subsequentProcedureStatus: 'INVESTIGATION',
        subsequentProcedureReference: 'IPM 123/2026',
        subsequentProcedureCurrentSituation: 'PROCEDENTE',
        subsequentProcedureStartDate: '2026-08-21',
        subsequentProcedureEndDate: '2026-09-01',
      },
      makeUser() as any,
    );

    const updateData = prisma.cpcComplaintCase.update.mock.calls[0]?.[0]?.data;
    expect(updateData).toMatchObject({
      subsequentProcedureOpened: true,
      subsequentProcedureType: 'IPM',
      subsequentProcedureStatus: 'INVESTIGATION',
      subsequentProcedureReference: 'IPM 123/2026',
      subsequentProcedureCurrentSituation: 'PROCEDENTE',
    });
    expect(updateData.subsequentProcedureStartDate).toBeInstanceOf(Date);
    expect(updateData.subsequentProcedureStartDate.toISOString()).toContain(
      '2026-08-21',
    );
    expect(updateData.subsequentProcedureEndDate).toBeInstanceOf(Date);
    expect(updateData.subsequentProcedureEndDate.toISOString()).toContain(
      '2026-09-01',
    );
  });

  it('limpa o procedimento posterior ao trocar a Sindicância por outro tipo', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'SINDICANCIA',
        procedureStartDate: new Date('2026-08-02T12:00:00Z'),
        subsequentProcedureOpened: true,
        subsequentProcedureType: 'IPM',
        subsequentProcedureStatus: 'INVESTIGATION',
        subsequentProcedureReference: 'IPM 123/2026',
        subsequentProcedureCurrentSituation: 'PROCEDENTE',
        subsequentProcedureStartDate: new Date('2026-08-21T12:00:00.000Z'),
        subsequentProcedureEndDate: new Date('2026-09-01T12:00:00.000Z'),
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: 'INVESTIGATION',
        processOpened: true,
        procedureType: 'IPM',
      }),
    );
    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await service.update('case-1', { procedureType: 'IPM' }, makeUser() as any);

    const updateData = prisma.cpcComplaintCase.update.mock.calls[0]?.[0]?.data;
    expect(updateData).toMatchObject({
      subsequentProcedureOpened: null,
      subsequentProcedureNotOpenedReason: null,
      subsequentProcedureType: null,
      subsequentProcedureStatus: null,
      subsequentProcedureReference: null,
      subsequentProcedureCurrentSituation: null,
      subsequentProcedureStartDate: null,
      subsequentProcedureEndDate: null,
    });
  });

  it('converte o status legado de arquivamento em conclusão com histórico e data', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-23T12:00:00.000Z'));

    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'INVESTIGATION',
        procedureType: 'SINDICANCIA',
        procedureStartDate: new Date('2026-04-01T12:00:00Z'),
        caseNumber: 'CPCA-2026-BACG-00019',
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: data.status,
        procedureType: data.procedureType,
        archivedAt: data.archivedAt,
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    const result = await service.update(
      'case-1',
      {
        status: 'ARCHIVED',
        procedureType: 'SINDICANCIA',
        outcomeSummary: 'Procedimento concluído e encerrado.',
        archiveReason:
          'Arquivada após conclusão da apuração e encerramento formal do caso.',
        accusedDefenseEnsured: true,
        statusChangeNote: 'Encerrado após validação final.',
      } as any,
      makeUser() as any,
    );

    const updateCall = prisma.cpcComplaintCase.update.mock.calls[0]?.[0];
    expect(updateCall.data.status).toBe('CONCLUDED');
    expect(updateCall.data.archiveReason).toBe(
      'Arquivada após conclusão da apuração e encerramento formal do caso.',
    );
    expect(updateCall.data.archivedAt).toBeInstanceOf(Date);
    expect(updateCall.data.archivedAt.toISOString()).toBe(
      '2026-04-23T12:00:00.000Z',
    );
    expect(prisma.cpcComplaintStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        complaintCaseId: 'case-1',
        fromStatus: 'INVESTIGATION',
        toStatus: 'CONCLUDED',
        fromProcedure: 'SINDICANCIA',
        toProcedure: 'SINDICANCIA',
        note: 'Encerrado após validação final.',
      }),
    });
    expect(result.status).toBe('CONCLUDED');
  });

  it('sincroniza o status para concluído quando o resultado do procedimento é arquivamento judicial', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-23T15:00:00.000Z'));

    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'RECEIVED',
        procedureType: 'NOT_DEFINED',
      }),
    );
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
      makePersistedComplaintFromUpdate(data, {
        status: data.status,
        procedureCurrentSituation: data.procedureCurrentSituation,
        archivedAt: data.archivedAt,
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    const result = await service.update(
      'case-1',
      {
        status: 'RECEIVED',
        procedureCurrentSituation: 'ARQUIVADO_PELA_JUSTICA',
        archiveReason:
          'Arquivamento determinado por decisão judicial superveniente.',
        statusChangeNote: 'Arquivamento determinado por decisão judicial.',
      } as any,
      makeUser() as any,
    );

    const updateCall = prisma.cpcComplaintCase.update.mock.calls[0]?.[0];
    expect(updateCall.data.status).toBe('CONCLUDED');
    expect(updateCall.data.archiveReason).toBe(
      'Arquivamento determinado por decisão judicial superveniente.',
    );
    expect(updateCall.data.procedureCurrentSituation).toBe(
      'ARQUIVADO_PELA_JUSTICA',
    );
    expect(updateCall.data.archivedAt).toBeInstanceOf(Date);
    expect(prisma.cpcComplaintStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromStatus: 'RECEIVED',
        toStatus: 'CONCLUDED',
        note: 'Arquivamento determinado por decisão judicial.',
      }),
    });
    expect(result.status).toBe('CONCLUDED');
  });

  it('rejeita arquivamento sem motivo informado', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'CONCLUDED',
        procedureType: 'SINDICANCIA',
        procedureStartDate: new Date('2026-04-01T12:00:00Z'),
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        {
          status: 'ARCHIVED',
          procedureType: 'SINDICANCIA',
          outcomeSummary: 'Apuração encerrada.',
          archiveReason: '   ',
          accusedDefenseEnsured: true,
        } as any,
        makeUser() as any,
      ),
      'ARCHIVE_REASON_REQUIRED_FOR_ARCHIVE',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('rejeita arquivamento judicial sem motivo informado', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({
        status: 'RECEIVED',
        procedureType: 'NOT_DEFINED',
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        {
          status: 'RECEIVED',
          procedureCurrentSituation: 'ARQUIVADO_PELA_JUSTICA',
          archiveReason: '',
        } as any,
        makeUser() as any,
      ),
      'ARCHIVE_REASON_REQUIRED_FOR_ARCHIVE',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it.each([
    ['RECEIVED', 'PROCEDURE_DEFINED'],
    ['RECEIVED', 'INVESTIGATION'],
    ['PROTECTION_MEASURES', 'PROCEDURE_DEFINED'],
    ['PROTECTION_MEASURES', 'INVESTIGATION'],
  ] as const)(
    'salva o avanço de %s para %s ao registrar a abertura do procedimento',
    async (fromStatus, status) => {
      const prisma = createPrismaMock();
      const service = new CpcaService(prisma, createAuditMock() as any);

      prisma.cpcComplaintCase.findUnique.mockResolvedValue(
        makeCurrentComplaint({ status: fromStatus }),
      );
      prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) =>
        makePersistedComplaintFromUpdate(data),
      );
      jest
        .spyOn(service as any, 'assertCaseAccess')
        .mockResolvedValue(undefined);

      const result = await service.update(
        'case-1',
        {
          status,
          processOpened: true,
          procedureType: 'IPM',
          procedureStartDate: '2026-12-01',
        },
        makeUser() as any,
      );

      expect(result).toMatchObject({
        status,
        processOpened: true,
        procedureType: 'IPM',
      });
      expect(prisma.cpcComplaintStatusHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromStatus,
          toStatus: status,
          fromProcedure: 'NOT_DEFINED',
          toProcedure: 'IPM',
        }),
      });
    },
  );

  it('mantém a transição do acolhimento para apuração condicionada à abertura do procedimento', async () => {
    const prisma = createPrismaMock();
    const service = new CpcaService(prisma, createAuditMock() as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({ status: 'PROTECTION_MEASURES' }),
    );
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update('case-1', { status: 'INVESTIGATION' }, makeUser() as any),
      'INVALID_STATUS_TRANSITION',
    );
    await expectReason(
      service.update(
        'case-1',
        { status: 'INVESTIGATION', processOpened: true, procedureType: 'IPM' },
        makeUser() as any,
      ),
      'PROCESS_OPENED_REQUIRES_START_DATE',
    );
    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('bloqueia transição inválida de status na edição', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint({ status: 'CONCLUDED' }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        {
          status: 'INVESTIGATION',
        } as any,
        makeUser() as any,
      ),
      'INVALID_STATUS_TRANSITION',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
    expect(prisma.cpcComplaintStatusHistory.create).not.toHaveBeenCalled();
  });

  it('rejeita edição quando o notificador é diferente e falta o posto', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(
      makeCurrentComplaint(),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    await expectReason(
      service.update(
        'case-1',
        {
          victimIsNotifier: false,
          notifierRank: '   ',
          notifierGender: 'MASCULINO',
        } as any,
        makeUser() as any,
      ),
      'NOTIFIER_RANK_REQUIRED_WHEN_DIFFERENT',
    );

    expect(prisma.cpcComplaintCase.update).not.toHaveBeenCalled();
  });

  it('registra validação da denúncia por perfil TI autorizado', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-06-09T14:30:00.000Z'));

    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);
    const current = makeCurrentComplaint({
      validationVersion: 0,
      validatedAt: null,
      validatedById: null,
      updatedAt: new Date('2026-06-09T14:00:00.000Z'),
      om: { id: 'om-1', code: 'BACG', name: 'Base Aérea' },
      locality: null,
      validationLogs: [],
    });

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(current);
    prisma.cpcComplaintValidationLog.create.mockResolvedValue({
      id: 'validation-1',
    });
    prisma.cpcComplaintCase.update.mockImplementation(
      async ({ data }: any) => ({
        ...current,
        ...data,
        validationLogs: [
          {
            id: 'validation-1',
            validationVersion: 0,
            validatedById: 'user-1',
            validatedByName: 'Usuário Teste',
            validatedByEmail: 'user@test.mil.br',
            validatedAt: data.validatedAt,
            caseUpdatedAt: current.updatedAt,
            validatedBy: {
              id: 'user-1',
              name: 'Usuário Teste',
              email: 'user@test.mil.br',
            },
          },
        ],
      }),
    );

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    const result = await service.validateComplaintCase(
      'case-1',
      makeValidationUser() as any,
    );

    expect(prisma.cpcComplaintValidationLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        complaintCaseId: 'case-1',
        validationVersion: 0,
        validatedById: 'user-1',
        validatedByName: 'Usuário Teste',
        validatedByEmail: 'user@test.mil.br',
        caseUpdatedAt: current.updatedAt,
      }),
    });
    expect(prisma.cpcComplaintCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'case-1' },
        data: expect.objectContaining({
          validatedById: 'user-1',
          validatedByName: 'Usuário Teste',
          validatedByEmail: 'user@test.mil.br',
        }),
      }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: 'cpca_cases',
        action: 'validation',
        entityId: 'case-1',
      }),
    );
    expect(result.validation).toMatchObject({
      isValidated: true,
      validatedByName: 'Usuário Teste',
    });
    expect(result.validation.logs[0]).toMatchObject({
      validatedByName: 'Usuário Teste',
      validatedByEmail: 'user@test.mil.br',
    });
  });

  it('bloqueia validação da denúncia pelo perfil Coordenação CIPAVD', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);

    await expectReason(
      service.validateComplaintCase(
        'case-1',
        makeValidationUser('Coordenação CIPAVD') as any,
      ),
      'RBAC_FORBIDDEN',
    );

    expect(prisma.cpcComplaintCase.findUnique).not.toHaveBeenCalled();
    expect(prisma.cpcComplaintValidationLog.create).not.toHaveBeenCalled();
  });

  it('remove validação atual quando denúncia validada sofre alteração real', async () => {
    const prisma = createPrismaMock();
    const audit = createAuditMock();
    const service = new CpcaService(prisma, audit as any);
    const current = makeCurrentComplaint({
      validationVersion: 2,
      validatedAt: new Date('2026-06-09T13:00:00.000Z'),
      validatedById: 'validator-1',
      validatedByName: 'Validador COMGEP',
      validatedByEmail: 'validator@test.mil.br',
      updatedAt: new Date('2026-06-09T13:00:00.000Z'),
    });

    prisma.cpcComplaintCase.findUnique.mockResolvedValue(current);
    prisma.cpcComplaintCase.update.mockImplementation(async ({ data }: any) => {
      if (data.validationVersion) {
        return makePersistedComplaintFromUpdate(
          {},
          {
            ...current,
            evidenceSummary: 'Resumo alterado.',
            validationVersion: 3,
            validatedAt: null,
            validatedById: null,
            validatedByName: null,
            validatedByEmail: null,
          },
        );
      }

      return makePersistedComplaintFromUpdate(data, {
        ...current,
        evidenceSummary: data.evidenceSummary,
      });
    });

    jest.spyOn(service as any, 'requireUserId').mockReturnValue('user-1');
    jest.spyOn(service as any, 'assertCaseAccess').mockResolvedValue(undefined);

    const result = await service.update(
      'case-1',
      { evidenceSummary: 'Resumo alterado.' } as any,
      makeUser() as any,
    );

    expect(prisma.cpcComplaintCase.update).toHaveBeenCalledTimes(2);
    expect(prisma.cpcComplaintCase.update.mock.calls[1]?.[0].data).toEqual(
      expect.objectContaining({
        validationVersion: { increment: 1 },
        validatedAt: null,
        validatedById: null,
        validatedByName: null,
        validatedByEmail: null,
      }),
    );
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'update',
        diffJson: expect.objectContaining({
          validationInvalidated: true,
          validationVersion: 3,
        }),
      }),
    );
    expect(result.validation).toMatchObject({
      isValidated: false,
      needsValidation: true,
      validationVersion: 3,
    });
  });
});
