import type { PrismaService } from '../prisma/prisma.service';
import type { AuditService } from '../audit/audit.service';
import type { FabLdapService } from '../ldap/fab-ldap.service';
import type { RbacUser } from '../rbac/rbac.types';
import { CpcaService, SMIF_WORKFLOW_CONTEXT } from './cpca.service';
import {
  resolveParticipants,
  rankParticipants,
} from './complaint-participants';
import { readComplaintVictims } from './complaint-victims';
import type { ComplaintVictimDto } from './dto/create-cpca-case.dto';

const civil = {
  kind: 'CIVIL' as const,
  fullName: 'Maria Exemplo',
  identifier: '52998224725',
};
const military = {
  kind: 'MILITAR' as const,
  fullName: 'Militar Exemplo',
  identifier: '0123456',
};
const lookup = jest.fn(() => Promise.resolve({ fullName: military.fullName }));
const victim: ComplaintVictimDto = {
  id: 'v1',
  victimRank: 'Civil',
  victimGender: 'NAO_INFORMADO',
  occurrenceForms: [],
  isNotifier: true,
  identity: civil,
};
const victims = readComplaintVictims({
  victims: [victim, { ...victim, id: 'v2' }],
});
const expectReason = (
  promise: Promise<unknown>,
  reason: string,
  field: string,
) =>
  expect(promise).rejects.toMatchObject({
    response: { details: { reason, field } },
  });

describe('identificação no reporte', () => {
  it('exige o acusado e cada vítima nova, inclusive ao ampliar um registro antigo', async () => {
    await expectReason(
      resolveParticipants({}, victims, lookup),
      'PARTICIPANT_REQUIRED',
      'accusedIdentity',
    );
    await expectReason(
      resolveParticipants(
        { accusedIdentity: civil, victims: [victim] },
        victims,
        lookup,
      ),
      'PARTICIPANT_REQUIRED',
      'victims.1.identity',
    );
    const current = { id: 'case', victims: [victim], participants: [] };
    await expectReason(
      resolveParticipants({}, victims, lookup, current),
      'PARTICIPANT_REQUIRED',
      'victims.1.identity',
    );
    await expect(
      resolveParticipants({}, victims.slice(0, 1), lookup, current),
    ).resolves.toEqual({ rows: [], changed: false });
  });

  it.each(['11111111111', '52998224726', '123', 'a52998224725'])(
    'rejeita CPF inválido %s',
    async (identifier) => {
      await expectReason(
        resolveParticipants(
          { accusedIdentity: { ...civil, identifier } },
          [],
          lookup,
        ),
        'INVALID_CPF',
        'accusedIdentity',
      );
    },
  );

  it('exige nome completo do civil e confere o nome militar com o diretório', async () => {
    await expectReason(
      resolveParticipants(
        { accusedIdentity: { ...civil, fullName: 'Maria' } },
        [],
        lookup,
      ),
      'FULL_NAME_REQUIRED',
      'accusedIdentity',
    );
    await expectReason(
      resolveParticipants(
        { accusedIdentity: { ...military, fullName: 'Outro nome' } },
        [],
        lookup,
      ),
      'CONFIRM_MILITARY_NAME',
      'accusedIdentity',
    );
    expect(lookup).toHaveBeenCalledWith('0123456');
  });

  it('rejeita uma vítima repetida com CPF formatado e preserva os vínculos ao reordenar', async () => {
    const masked = { ...civil, identifier: '529.982.247-25' };
    await expectReason(
      resolveParticipants(
        {
          accusedIdentity: military,
          victims: [victim, { ...victim, identity: masked }],
        },
        victims,
        lookup,
      ),
      'DUPLICATE_VICTIM_IDENTITY',
      'victims.1.identity',
    );
    const mixedVictims = [victims[0], { ...victims[1], victimRank: 'CAP' }];
    const saved = await resolveParticipants(
      {
        accusedIdentity: military,
        victims: [victim, { ...victim, victimRank: 'CAP', identity: military }],
      },
      mixedVictims,
      lookup,
    );
    const current = {
      id: 'case',
      victims: mixedVictims,
      participants: saved.rows,
    };
    const offline = jest.fn().mockRejectedValue(new Error('offline'));
    const next = await resolveParticipants(
      {},
      [...mixedVictims].reverse(),
      offline,
      current,
    );
    expect(next.changed).toBe(false);
    expect(next.rows.map((r) => [r.slot, r.identifier])).toEqual([
      ['accused', '0123456'],
      ['v2', '0123456'],
      ['v1', '52998224725'],
    ]);
    expect(offline).not.toHaveBeenCalled();
  });

  it('confere a classificação civil ou militar do acusado e da vítima com o posto informado', async () => {
    await expectReason(
      resolveParticipants(
        { accusedIdentity: military, aggressorRank: 'Civil' },
        [],
        lookup,
      ),
      'PARTICIPANT_RANK_MISMATCH',
      'accusedIdentity',
    );
    await expectReason(
      resolveParticipants(
        { accusedIdentity: civil, victims: [victim] },
        [{ ...victims[0], victimRank: 'CAP' }],
        lookup,
      ),
      'PARTICIPANT_RANK_MISMATCH',
      'victims.0.identity',
    );
  });

  it('agrupa por documento e papel, distingue homônimos e omite documentos integrais', () => {
    const report = (id: string) => ({
      id,
      caseNumber: id,
      workflowScope: 'CPCA',
    });
    const row = {
      ...civil,
      role: 'VICTIM' as const,
      slot: 'v1',
      report: report('B'),
    };
    const ranked = rankParticipants([
      row,
      { ...row, fullName: 'Maria de Exemplo', report: report('A') },
      { ...row, identifier: '11144477735', slot: 'v2' },
      { ...row, role: 'ACCUSED', slot: 'accused' },
    ]);
    expect(ranked).toHaveLength(3);
    expect(ranked[0].cases.map((c) => c.id)).toEqual(['B', 'A']);
    expect(new Set(ranked.map((r) => r.id)).size).toBe(3);
    expect(JSON.stringify(ranked)).not.toContain(civil.identifier);
  });

  it('aplica o escopo da OM no ranking e bloqueia a consulta militar no perfil de leitura', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const directory = { lookupBySaram: jest.fn() };
    const service = new CpcaService(
      { complaintParticipant: { findMany } } as unknown as PrismaService,
      {} as AuditService,
      directory as unknown as FabLdapService,
    );
    const user: RbacUser = {
      id: 'viewer',
      name: 'Teste',
      email: 'teste@example.invalid',
      executiveHidePii: false,
      moduleAccessOverrides: [],
      roles: [],
      omId: 'local',
      permissions: [
        { resource: 'smif_complaints', action: 'view', scope: 'LOCALITY' },
      ],
    };
    await service.participantStats(user, SMIF_WORKFLOW_CONTEXT);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { report: { workflowScope: 'SMIF', omId: 'local' } },
      }),
    );
    await expect(
      service.lookupMilitary('0123456', user, SMIF_WORKFLOW_CONTEXT),
    ).rejects.toMatchObject({ response: { code: 'RBAC_FORBIDDEN' } });
    expect(directory.lookupBySaram).not.toHaveBeenCalled();
  });

  it('recorta os reportes antes de montar o ranking e a distribuição executiva', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        ...civil,
        role: 'VICTIM',
        slot: 'v1',
        report: {
          id: 'case-1',
          caseNumber: 'CPCA-001',
          workflowScope: 'CPCA',
          om: { code: 'OM', name: 'OM Exemplo' },
          locality: null,
          complaintType: 'MORAL',
          incidentDate: new Date('2024-12-31T23:59:00.000Z'),
          reportedAt: new Date('2025-01-01T00:30:00.000Z'),
          procedureType: 'IPM',
          status: 'INVESTIGATION',
          procedureCurrentSituation: 'ARQUIVADO_PELA_JUSTICA',
        },
      },
    ]);
    const groupBy = jest
      .fn()
      .mockResolvedValue([
        {
          role: 'VICTIM',
          kind: 'CIVIL',
          identifier: civil.identifier,
          _count: { _all: 1 },
        },
      ]);
    const service = new CpcaService(
      {
        complaintParticipant: { findMany, groupBy },
      } as unknown as PrismaService,
      {} as AuditService,
    );
    const user: RbacUser = {
      id: 'viewer',
      name: 'Teste',
      email: 'teste@example.invalid',
      executiveHidePii: false,
      moduleAccessOverrides: [],
      roles: [],
      permissions: [
        { resource: 'cpca_cases', action: 'view', scope: 'NATIONAL' },
        { resource: 'smif_complaints', action: 'view', scope: 'NATIONAL' },
      ],
    };
    const filters = {
      localityId: 'local',
      complaintType: 'MORAL',
      incidentYear: '2024',
      reportedYear: '2025',
      procedureType: 'IPM',
      status: 'CONCLUDED',
    };

    const ranking = await service.participantStats(user, undefined, filters);
    expect(ranking).toMatchObject({
      items: [
        {
          cases: [
            {
              caseNumber: 'CPCA-001',
              incidentYear: 2024,
              reportedYear: 2025,
              status: 'CONCLUDED',
            },
          ],
        },
      ],
    });
    const reportWhere = expect.objectContaining({
      omId: 'local',
      complaintType: 'MORAL',
      incidentDate: {
        gte: new Date('2024-01-01Z'),
        lt: new Date('2025-01-01Z'),
      },
      reportedAt: { gte: new Date('2025-01-01Z'), lt: new Date('2026-01-01Z') },
      procedureType: 'IPM',
      OR: expect.arrayContaining([
        { status: { in: ['CONCLUDED', 'ARCHIVED'] } },
      ]),
    });
    const where = { report: { OR: [reportWhere, reportWhere] } };
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));

    const aggregate = await service.participantStats(
      { ...user, executiveHidePii: true },
      undefined,
      filters,
    );
    expect(groupBy).toHaveBeenCalledWith(expect.objectContaining({ where }));
    expect(aggregate).toEqual({
      distribution: [{ role: 'VICTIM', reports: 1, people: 1 }],
    });
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
