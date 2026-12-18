import { throwError } from '../common/http-error';
import {
  readComplaintVictims,
  type ComplaintVictim,
} from './complaint-victims';
import type {
  CreateCpcaCaseDto,
  ParticipantIdentityDto,
} from './dto/create-cpca-case.dto';

export type Participant = ParticipantIdentityDto & {
  role: 'VICTIM' | 'ACCUSED';
  slot: string;
};

export function isValidCpf(cpf: string) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
  for (const length of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(cpf[i]) * (length + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(cpf[length])) return false;
  }
  return true;
}

export async function resolveParticipants(
  payload: Partial<
    Pick<CreateCpcaCaseDto, 'accusedIdentity' | 'victims' | 'aggressorRank'>
  >,
  victims: ComplaintVictim[],
  lookup: (saram: string) => Promise<{ fullName: string }>,
  current?: {
    id: string;
    aggressorRank?: string;
    participants?: Participant[];
  },
) {
  const previous = current?.participants ?? [];
  const oldVictims = new Set(
    current ? readComplaintVictims(current).map((v) => v.id) : [],
  );
  const rows: Participant[] = [];
  const victimsSeen = new Set<string>();

  async function add(
    role: Participant['role'],
    slot: string,
    input: ParticipantIdentityDto | undefined,
    field: string,
    rank: string | undefined,
  ) {
    const saved = previous.find((p) => p.role === role && p.slot === slot);
    const value = input ?? saved;
    if (!value) {
      if (current && (role === 'ACCUSED' || oldVictims.has(slot))) return;
      throwError('VALIDATION_ERROR', { reason: 'PARTICIPANT_REQUIRED', field });
    }
    const { kind } = value;
    const reportedRank = rank?.trim().toUpperCase();
    if (
      reportedRank &&
      !/^N[ÃA]O[ _]INFORMADO$/.test(reportedRank) &&
      (reportedRank === 'CIVIL') !== (kind === 'CIVIL')
    ) {
      throwError('VALIDATION_ERROR', {
        field,
        reason: 'PARTICIPANT_RANK_MISMATCH',
      });
    }
    let identifier = value.identifier;
    const fullName = value.fullName?.trim().replace(/\s+/g, ' ');
    if (kind === 'CIVIL') {
      if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(identifier))
        identifier = identifier.replace(/\D/g, '');
      if (!isValidCpf(identifier))
        throwError('VALIDATION_ERROR', { field, reason: 'INVALID_CPF' });
      if (
        !/^\p{L}[\p{L}\p{M}.'’ -]* \p{L}[\p{L}\p{M}.'’ -]*$/u.test(
          fullName ?? '',
        )
      ) {
        throwError('VALIDATION_ERROR', { field, reason: 'FULL_NAME_REQUIRED' });
      }
    } else if (kind === 'MILITAR') {
      if (!/^\d{7}$/.test(identifier) || !fullName)
        throwError('VALIDATION_ERROR', {
          field,
          reason: 'CONFIRM_MILITARY_NAME',
        });
      if (
        saved?.kind !== kind ||
        saved.identifier !== identifier ||
        saved.fullName !== fullName
      ) {
        const found = await lookup(identifier);
        if (found.fullName !== fullName)
          throwError('VALIDATION_ERROR', {
            field,
            reason: 'CONFIRM_MILITARY_NAME',
          });
      }
    } else {
      throwError('VALIDATION_ERROR', { field, reason: 'PARTICIPANT_REQUIRED' });
    }

    if (role === 'VICTIM') {
      const key = kind + identifier;
      if (victimsSeen.has(key))
        throwError('VALIDATION_ERROR', {
          field,
          reason: 'DUPLICATE_VICTIM_IDENTITY',
        });
      victimsSeen.add(key);
    }
    rows.push({ role, slot, kind, identifier, fullName });
  }

  await add(
    'ACCUSED',
    'accused',
    payload.accusedIdentity,
    'accusedIdentity',
    payload.aggressorRank ?? current?.aggressorRank,
  );
  for (const [index, victim] of victims.entries()) {
    await add(
      'VICTIM',
      victim.id,
      payload.victims?.[index]?.identity,
      `victims.${index}.identity`,
      victim.victimRank,
    );
  }
  const changed =
    rows.length !== previous.length ||
    rows.some(
      (row) =>
        !previous.some(
          (old) =>
            old.role === row.role &&
            old.slot === row.slot &&
            old.kind === row.kind &&
            old.identifier === row.identifier &&
            old.fullName === row.fullName,
        ),
    );
  return { rows, changed };
}

type CaseLink = { id: string; caseNumber: string; workflowScope: string };
export function rankParticipants<Report extends CaseLink>(
  rows: (Participant & { report: Report })[],
) {
  type Group = {
    id: string;
    role: Participant['role'];
    kind: Participant['kind'];
    fullName: string;
    ending: string;
    cases: Report[];
  };
  const groups = new Map<string, Group>();
  // The unique constraint gives each participant at most one entry per role and case.
  for (const row of rows) {
    const key = [row.role, row.kind, row.identifier].join('/');
    let group = groups.get(key);
    if (!group) {
      group = {
        id: JSON.stringify([row.report.id, row.role, row.slot]),
        role: row.role,
        kind: row.kind,
        fullName: row.fullName,
        ending: row.identifier.slice(-4),
        cases: [],
      };
      groups.set(key, group);
    }
    group.cases.push(row.report);
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.cases.length - a.cases.length ||
      a.fullName.localeCompare(b.fullName, 'pt-BR'),
  );
}
