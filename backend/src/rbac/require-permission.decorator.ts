import { SetMetadata } from '@nestjs/common';
import { PermissionRequirement } from './rbac.types';

export const PERMISSION_METADATA_KEY = 'rbac:permission';
export const EXCLUDED_ROLES_METADATA_KEY = 'rbac:excluded-roles';

// A method-level declaration overrides the controller list.
export function ExcludeRoles(...roleNames: string[]) {
  return SetMetadata(EXCLUDED_ROLES_METADATA_KEY, roleNames);
}

export function RequirePermission(
  resource: string,
  action: string,
  scope?: string,
) {
  const requirement: PermissionRequirement = { resource, action, scope };
  return SetMetadata(PERMISSION_METADATA_KEY, requirement);
}
