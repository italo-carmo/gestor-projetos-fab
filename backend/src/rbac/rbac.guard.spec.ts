import { PermissionScope } from '@prisma/client';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { CpcaController } from '../cpca/cpca.controller';
import { SmifComplaintsController } from '../smif-complaints/smif-complaints.controller';
import { RbacGuard } from './rbac.guard';
import type { RbacService } from './rbac.service';
import type { RbacRole, RbacUser } from './rbac.types';
import { ROLE_COORDENACAO_CIPAVD, ROLE_TI } from './role-access';

const coordinator: RbacRole = {
  id: 'coordinator',
  name: ROLE_COORDENACAO_CIPAVD,
  wildcard: false,
  permissions: ['cpca_cases', 'smif_complaints', 'cpca_dashboard'].map(
    (resource) => ({
      resource,
      action: 'view',
      scope: PermissionScope.NATIONAL,
    }),
  ),
};
const ti: RbacRole = {
  id: 'ti',
  name: ROLE_TI,
  wildcard: true,
  permissions: [
    { resource: '*', action: '*', scope: PermissionScope.NATIONAL },
  ],
};

describe('RbacGuard for complaint reports', () => {
  const getUserAccess = jest.fn<Promise<RbacUser>, [string, string?]>();
  const guard = new RbacGuard(new Reflector(), {
    getUserAccess,
  } as unknown as RbacService);

  function authorize(
    controller: typeof CpcaController | typeof SmifComplaintsController,
    handler: (...args: never[]) => unknown,
    activeRole: RbacRole,
  ) {
    getUserAccess.mockResolvedValue({
      id: 'user',
      name: 'Usuário de teste',
      email: 'test@example.com',
      roles: [activeRole],
      allRoles: [coordinator, ti],
      activeRoleId: activeRole.id,
      permissions: activeRole.permissions,
      executiveHidePii: false,
      moduleAccessOverrides: [],
    });

    const request = {
      user: { userId: 'user' },
      headers: { 'x-active-role-id': activeRole.id },
    };
    return guard.canActivate(
      new ExecutionContextHost([request], controller, handler),
    );
  }

  it.each([
    [CpcaController, CpcaController.prototype.list],
    [CpcaController, CpcaController.prototype.update],
    [SmifComplaintsController, SmifComplaintsController.prototype.list],
    [SmifComplaintsController, SmifComplaintsController.prototype.update],
  ] as const)(
    'rejects report access as Coordenação CIPAVD and allows switching to TI (%p)',
    async (controller, handler) => {
      await expect(
        authorize(controller, handler, coordinator),
      ).rejects.toMatchObject({
        status: 403,
        response: { code: 'RBAC_FORBIDDEN' },
      });
      await expect(authorize(controller, handler, ti)).resolves.toBe(true);
    },
  );

  it('keeps the CPCA dashboard and its OM filter available to the coordinator', async () => {
    await expect(
      authorize(CpcaController, CpcaController.prototype.stats, coordinator),
    ).resolves.toBe(true);
    await expect(
      authorize(
        CpcaController,
        CpcaController.prototype.localityOptions,
        coordinator,
      ),
    ).resolves.toBe(true);
  });
});
