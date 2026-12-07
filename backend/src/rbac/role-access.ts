import type { RbacUser } from './rbac.types';
import { PermissionScope } from '@prisma/client';

export const ROLE_COORDENACAO_CIPAVD = 'Coordenação CIPAVD';
export const ROLE_COMISSAO_CIPAVD = 'Comissão CIPAVD';
export const ROLE_CIPAVD = 'CIPAVD';
export const ROLE_COMGEP = 'COMGEP';
export const ROLE_COMANDANTE_COMGEP = ROLE_COMGEP;
export const ROLE_TI = 'TI';
export const ROLE_CPCA = 'CPCA';
export const ROLE_GSD_LOCALIDADE = 'GSD Localidade';
export const ROLE_ADM_MISSOES = 'Adm Missões';
export const ROLE_ADMIN_ESPECIALIDADE_LOCAL = 'Admin Especialidade Local';
export const ROLE_ADMIN_ESPECIALIDADE_NACIONAL = 'Admin Especialidade Nacional';
export const ROLE_ADMIN_LOCALIDADE = 'Admin Localidade';
export const ROLE_ADMINISTRACAO_LOCAL = 'Administração Local';

const COMGEP_ROLE_ALIASES = new Set(['comgep', 'comandante comgep']);

export function normalizeRoleName(roleName: string | null | undefined) {
  const normalized = String(roleName ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (COMGEP_ROLE_ALIASES.has(normalized)) return 'comgep';
  return normalized;
}

export function canonicalRoleName(roleName: string | null | undefined) {
  const normalized = normalizeRoleName(roleName);
  if (normalized === 'comgep') return ROLE_COMGEP;
  return String(roleName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasRole(user: RbacUser | undefined, roleName: string) {
  if (!user) return false;
  const expected = normalizeRoleName(roleName);
  return user.roles.some((role) => normalizeRoleName(role.name) === expected);
}

export function hasAnyRole(user: RbacUser | undefined, roleNames: string[]) {
  if (!user || roleNames.length === 0) return false;
  return roleNames.some((roleName) => hasRole(user, roleName));
}

export function hasPermission(
  user: RbacUser | undefined,
  resource: string,
  action: string,
  scope?: PermissionScope | string,
) {
  if (!user) return false;
  const targetResource = String(resource ?? '').trim();
  const targetAction = String(action ?? '').trim();
  const targetScope = scope ? String(scope).trim().toUpperCase() : null;
  return user.permissions.some((permission) => {
    const sameResource =
      permission.resource === targetResource || permission.resource === '*';
    if (!sameResource) return false;
    const sameAction =
      permission.action === targetAction || permission.action === '*';
    if (!sameAction) return false;
    if (!targetScope) return true;
    return String(permission.scope ?? '').toUpperCase() === targetScope;
  });
}

export function canViewComplaintReports(
  user: RbacUser | undefined,
  resource: 'cpca_cases' | 'smif_complaints',
  scope?: PermissionScope,
) {
  return (
    !hasRole(user, ROLE_COORDENACAO_CIPAVD) &&
    hasPermission(user, resource, 'view', scope)
  );
}

export function hasAnyPermission(
  user: RbacUser | undefined,
  requirements: Array<{
    resource: string;
    action: string;
    scope?: PermissionScope | string;
  }>,
) {
  if (!user) return false;
  return requirements.some((requirement) =>
    hasPermission(
      user,
      requirement.resource,
      requirement.action,
      requirement.scope,
    ),
  );
}

export function isNationalCommissionMember(user: RbacUser | undefined) {
  return hasAnyRole(user, [
    ROLE_CIPAVD,
    ROLE_COORDENACAO_CIPAVD,
    ROLE_COMISSAO_CIPAVD,
    ROLE_COMANDANTE_COMGEP,
  ]);
}

export function isTiUser(user: RbacUser | undefined) {
  return hasRole(user, ROLE_TI);
}

export function hasNationalManagementScope(user: RbacUser | undefined) {
  return isTiUser(user) || isNationalCommissionMember(user);
}

export function isLocalityAdmin(user: RbacUser | undefined) {
  return hasAnyRole(user, [
    ROLE_GSD_LOCALIDADE,
    ROLE_ADMIN_LOCALIDADE,
    ROLE_ADMINISTRACAO_LOCAL,
  ]);
}

export function isSpecialtyAdmin(user: RbacUser | undefined) {
  if (!user) return false;
  if (
    hasAnyRole(user, [
      ROLE_ADMIN_ESPECIALIDADE_LOCAL,
      ROLE_ADMIN_ESPECIALIDADE_NACIONAL,
    ])
  ) {
    return true;
  }
  return user.roles.some((role) =>
    role.name.toLowerCase().includes('admin especialidade'),
  );
}

export function isNationalSpecialtyAdmin(user: RbacUser | undefined) {
  return isSpecialtyAdmin(user) && !user?.localityId;
}

export function isLocalSpecialtyAdmin(user: RbacUser | undefined) {
  return isSpecialtyAdmin(user) && Boolean(user?.localityId);
}

export function resolveAccessProfile(user: RbacUser | undefined) {
  const ti = isTiUser(user);
  const nationalCommission = isNationalCommissionMember(user);
  const effectiveLocalityId =
    ti || nationalCommission ? undefined : (user?.localityId ?? undefined);
  const localityAdmin = isLocalityAdmin(user);
  const specialtyAdmin = isSpecialtyAdmin(user);
  const nationalSpecialtyAdmin = isNationalSpecialtyAdmin(user);
  const localSpecialtyAdmin = isLocalSpecialtyAdmin(user);

  return {
    ti,
    nationalCommission,
    localityAdmin,
    specialtyAdmin,
    nationalSpecialtyAdmin,
    localSpecialtyAdmin,
    // Users tied to a specialty can represent group-admin scope either by specialtyId or eloRoleId.
    groupSpecialtyId: user?.specialtyId ?? undefined,
    groupEloRoleId: user?.eloRoleId ?? undefined,
    localityId: effectiveLocalityId,
    isAdminLike: ti || nationalCommission || localityAdmin || specialtyAdmin,
  };
}

export function canEditRecruitsByRole(
  user: RbacUser | undefined,
  targetLocalityId: string,
) {
  if (!user) return false;
  if (
    hasAnyRole(user, [ROLE_COORDENACAO_CIPAVD, ROLE_COMISSAO_CIPAVD, ROLE_TI])
  ) {
    return true;
  }
  if (
    hasRole(user, ROLE_GSD_LOCALIDADE) &&
    user.localityId === targetLocalityId
  ) {
    return true;
  }
  return false;
}

export function hasCpcaWorkflowAccess(user: RbacUser | undefined) {
  return hasAnyRole(user, [
    ROLE_CPCA,
    ROLE_COORDENACAO_CIPAVD,
    ROLE_COMANDANTE_COMGEP,
    ROLE_TI,
  ]);
}
