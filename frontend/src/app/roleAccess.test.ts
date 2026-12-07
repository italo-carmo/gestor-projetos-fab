import { describe, expect, it } from "vitest";
import {
  canViewComplaintReports,
  resolveHomePath,
  ROLE_COORDENACAO_CIPAVD,
  ROLE_TI,
} from "./roleAccess";

const coordinator = { id: "coord", name: ROLE_COORDENACAO_CIPAVD };
const ti = { id: "ti", name: ROLE_TI };
const user = {
  roles: [coordinator, ti],
  permissions: [
    { resource: "cpca_cases", action: "view" },
    { resource: "smif_complaints", action: "view" },
  ],
};

describe("access to Reportes", () => {
  it.each(["cpca_cases", "smif_complaints"] as const)(
    "requires the corresponding permission and an eligible active profile for %s",
    (resource) => {
      expect(
        canViewComplaintReports({ ...user, activeRole: coordinator }, resource),
      ).toBe(false);
      expect(
        canViewComplaintReports({ ...user, activeRole: ti }, resource),
      ).toBe(true);
      expect(
        canViewComplaintReports({ activeRole: ti, permissions: [] }, resource),
      ).toBe(false);
    },
  );

  it("keeps Comissão CPCA as a home route for the coordinator without earlier candidates", () => {
    expect(resolveHomePath({ ...user, activeRole: coordinator })).toBe(
      "/cpca-commission",
    );
  });
});
