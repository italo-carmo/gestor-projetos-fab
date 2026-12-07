import { describe, expect, it } from "vitest";
import {
  clearComplaintFilterParams,
  resolveComplaintOrigin,
} from "./complaintsNavigation";

describe("complaintsNavigation", () => {
  it("mostra todas as origens por padrão quando os dois fluxos estão disponíveis", () => {
    expect(
      resolveComplaintOrigin({
        requestedScope: null,
        canViewCpca: true,
        canViewSmif: true,
      }),
    ).toBe("ALL");
  });

  it.each(["CPCA", "SMIF"])("filtra a origem solicitada (%s)", (scope) => {
    expect(
      resolveComplaintOrigin({
        requestedScope: scope,
        canViewCpca: true,
        canViewSmif: true,
      }),
    ).toBe(scope);
  });

  it("direciona para o único fluxo permitido", () => {
    expect(
      resolveComplaintOrigin({
        requestedScope: "SMIF",
        canViewCpca: true,
        canViewSmif: false,
      }),
    ).toBe("CPCA");
    expect(
      resolveComplaintOrigin({
        requestedScope: null,
        canViewCpca: false,
        canViewSmif: true,
      }),
    ).toBe("SMIF");
  });

  it("limpa o filtro de origem e mantém as preferências da página", () => {
    const current = new URLSearchParams(
      "scope=CPCA&q=CPCA-1&localityId=om-1&validationStatus=PENDING&incidentYear=2024&reportedYear=2025&page=4&pageSize=50&globalLocalityId=global-1",
    );
    expect(clearComplaintFilterParams(current).toString()).toBe(
      "pageSize=50&globalLocalityId=global-1",
    );
  });
});
