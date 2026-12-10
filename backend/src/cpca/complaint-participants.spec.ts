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
});
