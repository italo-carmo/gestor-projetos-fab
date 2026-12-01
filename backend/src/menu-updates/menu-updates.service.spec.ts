import {
  CPCA_WORKFLOW_CONTEXT,
  CpcaService,
  SMIF_WORKFLOW_CONTEXT,
} from '../cpca/cpca.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { RbacUser } from '../rbac/rbac.types';
import { MenuUpdatesService } from './menu-updates.service';

function makeUser(): RbacUser {
  return {
    id: 'user-1',
    name: 'Usuário teste',
    email: 'teste@example.mil.br',
    omId: 'om-1',
    executiveHidePii: false,
    permissions: [],
    moduleAccessOverrides: [],
    roles: [
      { id: 'role-ti', name: 'TI', wildcard: true, permissions: [] },
    ],
  };
}

function setup() {
  const prisma = {
    cpcaPresidentSelfRegistration: { count: jest.fn().mockResolvedValue(2) },
    cpcaPresidentNominationRequest: { count: jest.fn().mockResolvedValue(1) },
    cpcaCommissionCoverageRequest: { count: jest.fn().mockResolvedValue(3) },
  };
  const cpca = { summarizeNeverViewedReports: jest.fn() };
  const service = new MenuUpdatesService(
    prisma as unknown as PrismaService,
    cpca as unknown as CpcaService,
  );
  return { service, prisma, cpca };
}

describe('MenuUpdatesService', () => {
  it('retorna apenas os indicadores de homologações e reportes', async () => {
    const { service, cpca } = setup();
    cpca.summarizeNeverViewedReports
      .mockResolvedValueOnce({ count: 2, lastEventAt: null })
      .mockResolvedValueOnce({ count: 1, lastEventAt: null });
    const user = makeUser();

    const result = await service.list(
      'cpca_cases,smif_complaints,cpca_president_approvals,tasks,cpca_commission,admin_email_failures,documents',
      user,
    );

    expect(result.items).toMatchObject([
      {
        menuKey: 'cpca_cases',
        unreadCount: 2,
        clearedByMenuSeen: false,
      },
      {
        menuKey: 'cpca_president_approvals',
        unreadCount: 6,
        clearedByMenuSeen: false,
      },
      {
        menuKey: 'smif_complaints',
        unreadCount: 1,
        clearedByMenuSeen: false,
      },
    ]);
    expect(cpca.summarizeNeverViewedReports).toHaveBeenCalledWith(
      user,
      CPCA_WORKFLOW_CONTEXT,
    );
    expect(cpca.summarizeNeverViewedReports).toHaveBeenCalledWith(
      user,
      SMIF_WORKFLOW_CONTEXT,
    );
  });

  it('não consulta homologações para usuário sem papel de gestão', async () => {
    const { service, prisma } = setup();
    const result = await service.list('cpca_president_approvals', {
      ...makeUser(),
      roles: [],
    });

    expect(result.items[0]).toMatchObject({ unreadCount: 0, hasUnread: false });
    expect(prisma.cpcaPresidentSelfRegistration.count).not.toHaveBeenCalled();
  });
});
