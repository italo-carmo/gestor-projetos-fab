import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { throwError } from '../common/http-error';
import {
  CPCA_WORKFLOW_CONTEXT,
  CpcaService,
  SMIF_WORKFLOW_CONTEXT,
} from '../cpca/cpca.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  normalizeRoleName,
  ROLE_COMANDANTE_COMGEP,
  ROLE_TI,
} from '../rbac/role-access';
import type { RbacUser } from '../rbac/rbac.types';

const MENU_BADGES = {
  cpca_cases: CPCA_WORKFLOW_CONTEXT,
  cpca_president_approvals: null,
  smif_complaints: SMIF_WORKFLOW_CONTEXT,
};

type MenuBadgeKey = keyof typeof MENU_BADGES;

// Keep the existing seen endpoint compatible with older sidebar clients.
const MARK_SEEN_MENU_KEYS = new Set([
  ...Object.keys(MENU_BADGES),
  'activities_cipavd',
  'activities_smif',
  'admin_catalog',
  'admin_email_failures',
  'admin_oms',
  'admin_rbac',
  'ai',
  'best_practices',
  'bi',
  'cpca_checklist',
  'cpca_commission',
  'cpca_coverage',
  'cpca_dashboard',
  'cpca_emails',
  'elos',
  'gsd_recruits',
  'library',
  'meetings',
  'missions',
  'notices',
  'odgsa_admin',
  'odgsa_oms',
  'org_chart',
  'social_communication',
  'tasks',
]);

const CPCA_APPROVAL_ROLE_NAMES = new Set([
  normalizeRoleName(ROLE_TI),
  normalizeRoleName(ROLE_COMANDANTE_COMGEP),
]);

@Injectable()
export class MenuUpdatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cpca: CpcaService,
  ) {}

  async list(rawMenuKeys: string | string[] | undefined, user: RbacUser) {
    this.requireUserId(user);
    const items = await Promise.all(
      this.normalizeMenuKeys(rawMenuKeys).map(async (menuKey) => {
        const workflow = MENU_BADGES[menuKey];
        const { count, lastEventAt } = workflow
          ? await this.cpca.summarizeNeverViewedReports(user, workflow)
          : { count: await this.countPendingApprovals(user), lastEventAt: null };

        return {
          menuKey,
          unreadCount: count,
          hasUnread: count > 0,
          lastEventAt: lastEventAt?.toISOString() ?? null,
          seenAt: null,
          clearedByMenuSeen: false,
        };
      }),
    );
    return { items };
  }

  async markSeen(menuKeyRaw: string, user?: RbacUser) {
    const userId = this.requireUserId(user);
    const menuKey = menuKeyRaw.trim();
    if (!MARK_SEEN_MENU_KEYS.has(menuKey)) {
      throwError('VALIDATION_ERROR', {
        field: 'menuKey',
        reason: 'INVALID_MENU_KEY',
      });
    }

    const seenAt = new Date();

    await this.prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO "UserMenuUpdateRead" (
          "id",
          "userId",
          "menuKey",
          "seenAt",
          "updatedAt"
        )
        VALUES (
          ${randomUUID()},
          ${userId},
          ${menuKey},
          ${seenAt},
          ${seenAt}
        )
        ON CONFLICT ("userId", "menuKey")
        DO UPDATE
        SET
          "seenAt" = EXCLUDED."seenAt",
          "updatedAt" = EXCLUDED."updatedAt"
      `,
    );

    return { ok: true, menuKey, seenAt: seenAt.toISOString() };
  }

  private normalizeMenuKeys(rawMenuKeys: string | string[] | undefined) {
    if (rawMenuKeys === undefined) {
      return Object.keys(MENU_BADGES) as MenuBadgeKey[];
    }
    const tokens = (Array.isArray(rawMenuKeys) ? rawMenuKeys : [rawMenuKeys])
      .flatMap((value) => value.split(','))
      .map((value) => value.trim())
      .filter((key): key is MenuBadgeKey =>
        Object.prototype.hasOwnProperty.call(MENU_BADGES, key),
      );

    return Array.from(new Set(tokens)).sort();
  }

  private requireUserId(user?: RbacUser) {
    const userId = String(user?.id ?? '').trim();
    if (!userId) throwError('RBAC_FORBIDDEN');
    return userId;
  }

  private async countPendingApprovals(user: RbacUser) {
    const canReview = [...user.roles, ...(user.allRoles ?? [])].some((role) =>
      CPCA_APPROVAL_ROLE_NAMES.has(normalizeRoleName(role.name)),
    );
    if (!canReview) return 0;

    const where = { status: 'PENDING' as const };
    const [registrations, nominations, coverage] = await Promise.all([
      this.prisma.cpcaPresidentSelfRegistration.count({ where }),
      this.prisma.cpcaPresidentNominationRequest.count({ where }),
      this.prisma.cpcaCommissionCoverageRequest.count({ where }),
    ]);

    return registrations + nominations + coverage;
  }
}
