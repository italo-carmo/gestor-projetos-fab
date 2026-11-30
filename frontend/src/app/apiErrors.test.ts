import { describe, expect, it } from "vitest";
import { parseApiError } from "./apiErrors";

it("traduz a data obrigatória do procedimento aberto", () => {
  expect(
    parseApiError({
      response: {
        data: {
          code: "VALIDATION_ERROR",
          message: "Dados inválidos.",
          details: {
            field: "procedureStartDate",
            reason: "PROCESS_OPENED_REQUIRES_START_DATE",
          },
        },
      },
    }).message,
  ).toBe("Informe a data de início do procedimento.");
});

describe("erros ao salvar a cobertura CPCA", () => {
  it.each([
    {
      details: {
        reason: "CPCA_COVERAGE_TARGET_ALREADY_ASSIGNED",
        managedLocalityCode: "BASV",
        managerLocalityCode: "BACO",
      },
      message:
        "A OM BASV já é coberta pela CPCA da OM BACO. Para transferir a cobertura, remova primeiro o vínculo atual.",
    },
    {
      details: {
        reason: "CPCA_COVERAGE_TARGET_ALREADY_HAS_CPCA",
        localityCode: "BASV",
      },
      message:
        "A OM BASV já possui CPCA própria e não pode ser vinculada a outra comissão.",
    },
    {
      details: { reason: "LOCALITY_INVALID_ID" },
      message:
        "Uma das OMs selecionadas não está mais disponível. Recarregue a página e revise a cobertura.",
    },
  ])("explica o motivo $details.reason", ({ details, message }) => {
    expect(
      parseApiError({
        response: {
          data: {
            code: "VALIDATION_ERROR",
            message: "Dados inválidos.",
            details,
          },
        },
      }).message,
    ).toBe(message);
  });
});

describe("erros da importação do Google Sheets", () => {
  it.each([
    "domestic_violence",
    "recruits",
    "best_practices_cycle",
    "cpca_meeting",
  ])("explica o timeout da pesquisa %s", (prefix) => {
    const result = parseApiError({
      response: {
        data: {
          code: "VALIDATION_ERROR",
          message: "Erro de validação",
          details: { reason: `${prefix}_api_timeout` },
        },
      },
    });
    expect(result.message).toContain("Google Sheets demorou para responder");
    expect(result.message).toContain("respostas existentes foram preservadas");
  });

  it("mantém mensagens de erros não relacionados à integração", () => {
    expect(
      parseApiError({
        response: {
          data: { message: "Sem permissão", code: "RBAC_FORBIDDEN" },
        },
      }),
    ).toEqual({ message: "Sem permissão", code: "RBAC_FORBIDDEN" });
  });
});
