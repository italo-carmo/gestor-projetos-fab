import { expect, test, type Page } from "@playwright/test";

function report(
  id: string,
  status: string,
  incidentDate: string | null = "2026-11-09T12:00:00Z",
  reportedAt = "2026-11-10T12:00:00Z",
) {
  return {
    id,
    caseNumber: id,
    status,
    workflowScope: "CPCA",
    localityId: "om",
    omId: "om",
    locality: { id: "om", code: "OM", name: "Organização" },
    complaintType: "MORAL",
    detailedViolenceType: "ASSEDIO_MORAL",
    detailedViolenceTypes: [] as string[],
    notifierType: "VITIMA",
    aggressorRank: "CAPITAO",
    aggressorGender: "MASCULINO",
    victimRank: "SOLDADO",
    victimGender: "FEMININO",
    victimIsNotifier: true,
    reportedAt,
    incidentDate,
    updatedAt: "2026-11-11T12:00:00Z",
    processOpened: true,
    procedureType: "IPM",
    procedureCurrentSituation: "",
    procedureStartDate: "2026-11-10T12:00:00Z",
    occurrenceForms: ["HUMILHACAO_PUBLICA"],
    incidentFrequency: "DUAS_VEZES",
    outcomeSummary: "",
    accusedDefenseEnsured: false,
    validation: { isValidated: true },
    comments: [],
    statusHistory: [],
  };
}

async function setup(
  page: Page,
  scope = "CPCA",
  reports = [
    report("ABERTO", "INVESTIGATION"),
    report("TRIAGEM", "RECEIVED"),
    report("FECHADO", "CONCLUDED"),
    report("LEGADO", "ARCHIVED"),
  ],
) {
  const rows = reports.map((row) => ({
    ...row,
    workflowScope: scope === "ALL" ? row.workflowScope : scope,
  }));
  const writes: Record<string, unknown>[] = [];
  const statusOf = (row: { status: string }) =>
    ["CONCLUDED", "ARCHIVED"].includes(row.status)
      ? "CONCLUDED"
      : "INVESTIGATION";
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (!["xhr", "fetch"].includes(request.resourceType()))
      return route.continue();
    const url = new URL(request.url());
    const path = url.pathname;
    const filter = url.searchParams.get("status");
    const natureFilter = url.searchParams
      .get("detailedViolenceType")
      ?.split(",");
    const incidentYear = url.searchParams.get("incidentYear");
    const reportedYear = url.searchParams.get("reportedYear");
    const search = url.searchParams.get("q")?.toUpperCase();
    let body: unknown = { items: [], total: 0 };
    if (path.endsWith("/auth/me"))
      body = {
        id: "user",
        name: "Teste Reportes",
        roles: [{ id: "ti", name: "TI" }],
        permissions: [{ resource: "*", action: "*", scope: "NATIONAL" }],
      };
    else if (path.endsWith("/localities")) body = [rows[0].locality];
    else if (path.endsWith("/locality-options"))
      body = { items: [rows[0].locality] };
    else if (path.endsWith("/military-lookup")) {
      body = {
        identifier: request.postDataJSON().saram,
        fullName: "Marina Exemplo",
      };
    } else if (path.endsWith("/postos/options"))
      body = { items: [{ name: "CAPITAO" }, { name: "SOLDADO" }] };
    else if (path.endsWith("/cpca-cases/stats"))
      body = {
        summary: {
          totalCases: 4,
          openCases: 2,
          concludedCases: 2,
          archivedCases: 0,
          closureRatePercent: 50,
        },
        statusDistribution: [
          { status: "INVESTIGATION", count: 2 },
          { status: "CONCLUDED", count: 2 },
        ],
      };
    else if (/\/(cpca-cases|smif-complaints)$/.test(path)) {
      const endpointOrigin = path.endsWith("/smif-complaints")
        ? "SMIF"
        : "CPCA";
      const includeBoth =
        endpointOrigin === "CPCA" && url.searchParams.get("scope") === "ALL";
      if (request.method() === "POST") {
        const payload = request.postDataJSON();
        writes.push(payload);
        const created = {
          ...report("NOVO", payload.status),
          ...payload,
          workflowScope: endpointOrigin,
        };
        rows.push(created);
        body = created;
      } else {
        const filteredRows = rows.filter(
          (row) =>
            (includeBoth || row.workflowScope === endpointOrigin) &&
            (!search || row.caseNumber.toUpperCase().includes(search)) &&
            (!filter || statusOf(row) === filter) &&
            (!natureFilter ||
              natureFilter.some((type) =>
                (row.detailedViolenceTypes.length
                  ? row.detailedViolenceTypes
                  : [row.detailedViolenceType]
                ).includes(type),
              )) &&
            (!incidentYear || row.incidentDate?.slice(0, 4) === incidentYear) &&
            (!reportedYear || row.reportedAt.slice(0, 4) === reportedYear),
        );
        const pageSize = url.searchParams.get("pageSize") ?? "20";
        const start =
          (Number(url.searchParams.get("page") ?? 1) - 1) * Number(pageSize);
        body = {
          items:
            pageSize === "all"
              ? filteredRows
              : filteredRows.slice(start, start + Number(pageSize)),
          total: filteredRows.length,
        };
      }
    } else {
      const row = rows.find((item) => path.endsWith(`/${item.id}`));
      if (row) {
        if (request.method() === "PUT") {
          const payload = request.postDataJSON();
          writes.push(payload);
          Object.assign(row, payload);
        }
        body = row;
      }
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  return { writes };
}

test("unifica CPCA e SMIF e combina o filtro de origem com a busca", async ({
  page,
}) => {
  await setup(page, "ALL", [
    report("CPCA-DEMO-C", "RECEIVED"),
    { ...report("SMIF-DEMO-S", "RECEIVED"), workflowScope: "SMIF" },
    { ...report("SMIF-OUTRO", "RECEIVED"), workflowScope: "SMIF" },
  ]);
  await page.goto("/cpca-cases?q=DEMO");

  const origin = page.getByRole("combobox", { name: "Origem" });
  const table = page.getByRole("table", { name: "Reportes" });
  const cpcaRow = table.getByRole("button", { name: /DEMO-C/ });
  const smifRow = table.getByRole("button", { name: /DEMO-S/ });
  const selectOrigin = async (value: string) => {
    await origin.click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };

  await expect(origin).toHaveText("Todas");
  await expect(cpcaRow).toBeVisible();
  await expect(cpcaRow.getByText("SMIF", { exact: true })).toHaveCount(0);
  await expect(smifRow.getByText("SMIF", { exact: true })).toBeVisible();
  await expect(table.getByText("OUTRO", { exact: true })).toHaveCount(0);
  await expect(page.getByText("1-2 de 2")).toBeVisible();

  const smifDetail = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/smif-complaints/SMIF-DEMO-S"),
  );
  await smifRow.press("Enter");
  await smifDetail;
  const drawer = page.locator(".MuiDrawer-paperAnchorRight");
  await expect(drawer.getByText("SMIF", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Fechar", exact: true }).click();

  await selectOrigin("SMIF");
  await expect(smifRow).toBeVisible();
  await expect(cpcaRow).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Número do caso" }),
  ).toHaveValue("DEMO");
  await expect(page.getByText("1-1 de 1")).toBeVisible();
  await page.reload();
  await expect(origin).toHaveText("SMIF");
  await selectOrigin("CPCA");
  await expect(cpcaRow).toBeVisible();
  await expect(smifRow).toHaveCount(0);

  await page.getByRole("button", { name: "Limpar", exact: true }).click();
  await expect(origin).toHaveText("Todas");
  await expect(table.getByText("OUTRO", { exact: true })).toBeVisible();
  await expect(page.getByText("1-3 de 3")).toBeVisible();

  await page
    .getByRole("button", { name: "Nova notificação", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "SMIF", exact: true }).click();
  await expect(drawer.getByText("Nova notificação SMIF")).toBeVisible();
});

test("mantém os links antigos do SMIF com o filtro selecionado", async ({
  page,
}) => {
  await setup(page, "SMIF");
  await page.goto("/smif-complaints?q=ABERTO");
  await expect(page).toHaveURL(/\/cpca-cases\?q=ABERTO&scope=SMIF$/);
  await expect(page.getByRole("combobox", { name: "Origem" })).toHaveText(
    "SMIF",
  );
  await expect(page.getByText("ABERTO", { exact: true })).toBeVisible();
});

test("CPCA: carrega o histórico ao expandir a seção", async ({ page }) => {
  await setup(page);
  let historyRequests = 0;
  await page.route(/\/cpca-cases\/history(?:\?|$)/, async (route) => {
    historyRequests += 1;
    await route.fulfill({
      json: {
        items: [
          {
            id: "history-1",
            createdAt: "2026-11-11T12:00:00Z",
            case: { caseNumber: "ABERTO" },
            actionLabel: "Atualização",
            summary: "Alteração de demonstração",
          },
        ],
        total: 1,
      },
    });
  });
  await page.goto("/cpca-cases");

  const summary = page.getByRole("button", {
    name: "Histórico de modificações",
    exact: true,
  });
  const panel = page.getByRole("region", {
    name: "Histórico de modificações",
    exact: true,
  });
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("ABERTO", { exact: true })).toBeVisible();
  await expect(panel).toBeHidden();
  expect(historyRequests).toBe(0);

  await summary.locator("svg").click();
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByText("Alteração de demonstração")).toBeVisible();
  expect(historyRequests).toBe(1);

  await summary.press("Enter");
  await expect(panel).toBeHidden();
  await summary.press("Space");
  await expect(panel).toBeVisible();
  await page.reload();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toBeHidden();
});

for (const scope of ["CPCA", "SMIF"]) {
  test(`${scope}: exige as datas da notificação e do fato ao salvar`, async ({
    page,
  }) => {
    const { writes } = await setup(page, scope, [
      report("SEM-DATA", "RECEIVED", null),
    ]);
    await page.goto(`/cpca-cases${scope === "SMIF" ? "?scope=SMIF" : ""}`);
    await page.getByRole("button", { name: /^SEM-DATA / }).click();
    const drawer = page.locator(".MuiDrawer-paperAnchorRight");
    const reportedAt = drawer.getByLabel(/Data da notificação/);
    const incidentDate = drawer.getByLabel(/Data do fato/);
    const save = drawer.getByRole("button", {
      name: "Salvar alterações",
      exact: true,
    });

    await expect(reportedAt).toHaveValue("2026-11-10");
    await reportedAt.fill("");
    await drawer
      .getByRole("button", { name: /2\) Acolhimento e proteção/ })
      .click();
    await save.click();
    await expect(reportedAt).toHaveAttribute("required", "");
    await expect(reportedAt).toHaveAttribute("aria-invalid", "true");
    expect(writes).toHaveLength(0);

    await reportedAt.fill("2026-11-10");
    await save.click();
    await expect(incidentDate).toHaveAttribute("required", "");
    await expect(incidentDate).toHaveAttribute("aria-invalid", "true");
    expect(writes).toHaveLength(0);

    await incidentDate.fill("2026-11-09");
    await save.click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({
      reportedAt: "2026-11-10",
      incidentDate: "2026-11-09",
    });
  });

  test(`${scope}: salva várias naturezas e filtra por qualquer uma das selecionadas`, async ({
    page,
  }) => {
    const { writes } = await setup(page, scope, [
      report("MULTIPLO", "INVESTIGATION"),
      {
        ...report("OUTRO", "RECEIVED"),
        detailedViolenceType: "VIOLENCIA_DOMESTICA_FISICA",
      },
      {
        ...report("FORA-DO-FILTRO", "RECEIVED"),
        detailedViolenceType: "VIOLENCIA_DOMESTICA_MORAL",
      },
    ]);
    await page.goto(`/cpca-cases${scope === "SMIF" ? "?scope=SMIF" : ""}`);
    const multipleRow = page.getByRole("button", { name: /^MULTIPLO / });
    const drawer = page.locator(".MuiDrawer-paperAnchorRight");
    const nature = drawer.getByRole("combobox", {
      name: /^Natureza do Relato(?:\s|$)/,
    });
    const discrimination = page.getByRole("option", {
      name: "Discriminação",
      exact: true,
    });

    await multipleRow.click();
    await expect(nature).toHaveText("Assédio Moral");
    await nature.click();
    await discrimination.click();
    await expect(discrimination).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await drawer
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].detailedViolenceTypes).toEqual([
      "ASSEDIO_MORAL",
      "DISCRIMINACAO",
    ]);
    await drawer.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(multipleRow).toContainText("Assédio Moral, Discriminação");

    await multipleRow.click();
    await expect(nature).toHaveText("Assédio Moral, Discriminação");
    await drawer.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(drawer).toBeHidden();

    await page
      .getByRole("combobox", { name: "Natureza do Relato", exact: true })
      .click();
    await discrimination.click();
    await page
      .getByRole("option", {
        name: "Violência doméstica - Física",
        exact: true,
      })
      .click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(
      /detailedViolenceType=DISCRIMINACAO%2CVIOLENCIA_DOMESTICA_FISICA/,
    );
    await expect(multipleRow).toBeVisible();
    await expect(page.getByText("OUTRO", { exact: true })).toBeVisible();
    await expect(page.getByText("FORA-DO-FILTRO", { exact: true })).toHaveCount(
      0,
    );
  });

  test(`${scope}: combina os anos do fato e da notificação e conta todos os resultados`, async ({
    page,
  }) => {
    const reports = [
      report("AMBOS-OS-ANOS", "RECEIVED", "2024-12-31", "2025-01-01"),
      report("SOMENTE-ANO-DO-FATO", "RECEIVED", "2024-07-10", "2024-08-02"),
      report(
        "SOMENTE-ANO-DA-NOTIFICACAO",
        "RECEIVED",
        "2025-04-01",
        "2025-05-15",
      ),
      report("FATO-SEM-DATA", "RECEIVED", null, "2025-03-04"),
      ...Array.from({ length: 20 }, (_, index) =>
        report(`REPORTE-2026-${index + 1}`, "RECEIVED"),
      ),
    ];
    await setup(page, scope, reports);
    await page.goto(
      `/cpca-cases?page=2${scope === "SMIF" ? "&scope=SMIF" : ""}`,
    );

    const total = page
      .getByText("Total de Reportes", { exact: true })
      .locator("../..")
      .getByRole("heading", { level: 4 });
    const incidentYear = page.getByRole("textbox", { name: "Ano do fato" });
    const reportedYear = page.getByRole("textbox", {
      name: "Ano da notificação",
    });

    await expect(total).toHaveText("24");
    await expect(page.getByText("21-24 de 24")).toBeVisible();

    await incidentYear.fill("2024");
    await expect(page).toHaveURL(/incidentYear=2024/);
    await expect(page).toHaveURL(/page=1/);
    await expect(total).toHaveText("2");

    await reportedYear.fill("2025");
    await expect(total).toHaveText("1");
    await expect(
      page.getByText("AMBOS-OS-ANOS", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("FATO-SEM-DATA", { exact: true })).toHaveCount(
      0,
    );
    await page.reload();
    await expect(incidentYear).toHaveValue("2024");
    await expect(reportedYear).toHaveValue("2025");

    await incidentYear.clear();
    await expect(total).toHaveText("3");
    await expect(
      page.getByText("FATO-SEM-DATA", { exact: true }),
    ).toBeVisible();

    await incidentYear.fill("2024");
    await expect(total).toHaveText("1");
    await reportedYear.fill("2026");
    await expect(total).toHaveText("0");
    await expect(
      page.getByText("Nenhum reporte corresponde aos filtros aplicados."),
    ).toBeVisible();

    await page.getByRole("button", { name: "Limpar", exact: true }).click();
    await expect(total).toHaveText("24");
    await expect(incidentYear).toHaveValue("");
    await expect(reportedYear).toHaveValue("");
  });

  test(`${scope}: adiciona vítimas com ocorrências próprias, salva, reabre e remove mantendo os dados`, async ({
    page,
  }, testInfo) => {
    const { writes } = await setup(page, scope);
    await page.goto(`/cpca-cases${scope === "SMIF" ? "?scope=SMIF" : ""}`);
    await page.locator("tr").filter({ hasText: "ABERTO" }).click();
    const first = page.getByRole("region", { name: "Vítima 1", exact: true });
    const second = page.getByRole("region", { name: "Vítima 2", exact: true });
    const select = async (
      region: typeof first,
      name: RegExp,
      label: string,
    ) => {
      await region.getByRole("combobox", { name }).click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };
    await expect(
      first.getByRole("combobox", { name: /^Frequência/ }),
    ).toHaveText("Duas vezes");
    await select(first, /^Relação hierárquica/, "Superior hierárquico");
    await page
      .getByRole("button", { name: "Adicionar mais vítimas", exact: true })
      .click();
    await expect(second).toBeVisible();
    await expect(
      second.getByRole("combobox", { name: /^Posto\/grad/ }),
    ).toHaveText(/^[\s\u200b]*$/);
    await expect(
      second.getByRole("combobox", { name: /^Forma de ocorrência/ }),
    ).toHaveText("Selecionar");
    await expect(
      second.getByRole("combobox", { name: /^Posto\/grad/ }),
    ).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.getByText("Identificação pendente no reporte · acusado, vítima 1."),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert", { includeHidden: true })
        .filter({ hasText: "Informe o posto/graduação da vítima 2." }),
    ).toBeVisible();
    expect(writes).toHaveLength(0);
    await expect(second.getByLabel("SARAM")).toHaveCount(0);
    await select(second, /^Posto\/grad/, "Civil");
    await second.getByLabel("CPF").fill("52998224725");
    await select(second, /^Posto\/grad/, "SOLDADO");
    await expect(second.getByLabel("CPF")).toHaveCount(0);
    await expect(second.getByLabel("SARAM")).toBeEmpty();
    await second.getByLabel("SARAM").fill("0123456");
    await second.getByRole("button", { name: "Buscar militar" }).click();
    await expect(
      second.getByText("Marina Exemplo", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect(
      page.getByText("Vítima 2 — Busque o SARAM e confirme o nome."),
    ).toBeVisible();
    expect(writes).toHaveLength(0);
    await second.getByRole("button", { name: "Confirmar nome" }).click();
    await select(second, /^Posto\/grad/, "CAPITAO");
    await expect(
      second.getByText("Nome confirmado · Marina Exemplo"),
    ).toBeVisible();
    await select(second, /^Sexo da vítima/, "Masculino");
    await select(second, /^Faixa etária/, "31 a 35 anos");
    await select(second, /^Frequência/, "Uma vez");
    await select(second, /^Relação hierárquica/, "Mesma Graduação");
    await select(second, /^Forma de ocorrência/, "Ameaças/Intimidação");
    await page.keyboard.press("Escape");
    await second
      .getByRole("radio", { name: "Esta vítima é a noticiante" })
      .check();
    await expect(
      first.getByRole("combobox", { name: /^Frequência/ }),
    ).toHaveText("Duas vezes");
    await expect(
      first.getByRole("combobox", { name: /^Forma de ocorrência/ }),
    ).toHaveText("Humilhação Pública");
    await first
      .locator("..")
      .screenshot({ path: testInfo.outputPath("victims.png") });
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({
      victimRank: "SOLDADO",
      notifierRank: "CAPITAO",
      notifierGender: "MASCULINO",
      victims: [
        {
          victimRank: "SOLDADO",
          victimGender: "FEMININO",
          incidentFrequency: "DUAS_VEZES",
          hierarchicalFunctionalRelation: "SUPERIOR_HIERARQUICO",
          occurrenceForms: ["HUMILHACAO_PUBLICA"],
          isNotifier: false,
        },
        {
          victimRank: "CAPITAO",
          victimGender: "MASCULINO",
          victimAgeRange: "31_35",
          incidentFrequency: "UMA_VEZ",
          hierarchicalFunctionalRelation: "MESMA_GRADUACAO",
          occurrenceForms: ["AMEACAS_INTIMIDACAO"],
          isNotifier: true,
        },
      ],
    });
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(page.locator(".MuiDrawer-modal")).not.toBeVisible();
    await expect(
      page.locator("tr").filter({ hasText: "ABERTO" }),
    ).toContainText("2 vítimas");
    await page.locator("tr").filter({ hasText: "ABERTO" }).click();
    await expect(
      second.getByRole("combobox", { name: /^Frequência/ }),
    ).toHaveText("Uma vez");
    await expect(
      second.getByRole("radio", { name: "Esta vítima é a noticiante" }),
    ).toBeChecked();
    await first.getByRole("button", { name: "Remover vítima 1" }).click();
    await expect(second).toHaveCount(0);
    await expect(
      first.getByRole("combobox", { name: /^Posto\/grad/ }),
    ).toHaveText("CAPITAO");
    await expect(
      first.getByRole("combobox", { name: /^Forma de ocorrência/ }),
    ).toHaveText("Ameaças/Intimidação");
    await expect(first.getByRole("button", { name: /Remover/ })).toHaveCount(0);
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(2);
    expect(writes[1].victims).toHaveLength(1);
    expect(writes[1]).toMatchObject({
      victimRank: "CAPITAO",
      incidentFrequency: "UMA_VEZ",
      occurrenceForms: ["AMEACAS_INTIMIDACAO"],
    });
    if (scope === "SMIF") {
      await page.setViewportSize({ width: 390, height: 844 });
      const drawer = page.locator(".MuiDrawer-paperAnchorRight");
      await expect(first).toBeVisible();
      expect(
        await drawer.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      ).toBe(true);
    }
  });

  test(`${scope}: processo aberto exige data de início e sinaliza o campo vazio em vermelho`, async ({
    page,
  }) => {
    const { writes } = await setup(page, scope);
    await page.goto(`/cpca-cases${scope === "SMIF" ? "?scope=SMIF" : ""}`);
    await page.locator("tr").filter({ hasText: "ABERTO" }).click();
    await page.getByRole("button", { name: /3\) Triagem e apuração/ }).click();
    const process = page.getByRole("combobox", {
      name: /^Abriu processo apuratório/,
    });
    const start = page.getByLabel("Data de início do procedimento", {
      exact: false,
    });
    await process.click();
    await page.getByRole("option", { name: "Não", exact: true }).click();
    await expect(start).toHaveCount(0);
    await process.click();
    await page.getByRole("option", { name: "Sim", exact: true }).click();
    await expect(start).toHaveValue("");
    await expect(start).toHaveAttribute("required", "");
    await expect(start).toHaveAttribute("aria-invalid", "true");
    await expect(start.locator("..")).toHaveClass(/Mui-error/);
    await page
      .getByRole("combobox", { name: /^Procedimento administrativo/ })
      .click();
    await page.getByRole("option", { name: "IPM", exact: true }).click();
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect(
      page
        .getByRole("alert", { includeHidden: true })
        .filter({ hasText: "Informe a data de início do procedimento." }),
    ).toBeVisible();
    expect(writes).toHaveLength(0);
    await start.fill("2026-11-12");
    await expect(start).toHaveAttribute("aria-invalid", "false");
    await expect(start.locator("..")).not.toHaveClass(/Mui-error/);
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({
      processOpened: true,
      procedureStartDate: "2026-11-12",
    });
  });

  test(`${scope}: etapa 4 e filtros oferecem dois status; salvar usa concluído e legado é exibido como concluído`, async ({
    page,
  }) => {
    const { writes } = await setup(page, scope);
    await page.goto(`/cpca-cases${scope === "SMIF" ? "?scope=SMIF" : ""}`);
    await page.locator("tr").filter({ hasText: "ABERTO" }).click();
    await page.getByRole("button", { name: /4\) Acompanhamento/ }).click();
    const conclusion = page.getByRole("combobox", {
      name: /^Status de conclusão/,
    });
    await expect(conclusion).toHaveText("Em apuração");
    await conclusion.click();
    await expect(page.getByRole("option")).toHaveText([
      "Em apuração",
      "Concluído",
    ]);
    await page.getByRole("option", { name: "Concluído", exact: true }).click();
    await page
      .getByLabel("Ampla defesa e contraditório assegurados", { exact: true })
      .check();
    await page
      .getByRole("textbox", { name: "Síntese do resultado", exact: true })
      .fill("Apuração finalizada e resultado comunicado.");
    await page
      .getByRole("button", { name: "Salvar alterações", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].status).toBe("CONCLUDED");
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(page.locator(".MuiDrawer-modal")).not.toBeVisible();

    await page.locator("tr").filter({ hasText: "LEGADO" }).click();
    await page.getByRole("button", { name: /4\) Acompanhamento/ }).click();
    await expect(conclusion).toHaveText("Concluído");
    await conclusion.click();
    await expect(page.getByRole("option")).toHaveText([
      "Em apuração",
      "Concluído",
    ]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(page.locator(".MuiDrawer-modal")).not.toBeVisible();

    const status = page
      .getByRole("combobox", { name: /^Status(?:\s|$)/ })
      .first();
    await status.click();
    await expect(page.getByRole("option")).toHaveText([
      "Todos",
      "Em apuração",
      "Concluído",
    ]);
    await page.getByRole("option", { name: "Concluído", exact: true }).click();
    await expect(page).toHaveURL(/status=CONCLUDED/);
    await expect(
      page.locator("tr").filter({ hasText: "LEGADO" }),
    ).toContainText("Concluído");
    await expect(page.locator("tr").filter({ hasText: "TRIAGEM" })).toHaveCount(
      0,
    );
  });
}

test("CPCA permite concluir a sindicância e o procedimento posterior antes do primeiro salvamento", async ({
  page,
}, testInfo) => {
  const { writes } = await setup(page);
  await page.goto("/cpca-cases?scope=CPCA");
  await page
    .getByRole("button", { name: "Nova notificação", exact: true })
    .click();
  const drawer = page.locator(".MuiDrawer-paperAnchorRight");
  const select = async (name: string | RegExp, option: string | RegExp) => {
    await drawer.getByRole("combobox", { name }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  };

  await select("OM", /Organização/);
  await drawer.getByLabel(/Data do fato/).fill("2026-11-09");
  await select("Natureza do Relato", "Assédio Moral");
  await page
    .getByRole("option", { name: "Discriminação", exact: true })
    .click();
  await page.keyboard.press("Escape");
  const accused = drawer.getByRole("group", {
    name: "Identificação do acusado",
    exact: true,
  });
  await select(/^Posto\/grad. acusado/, "CAPITAO");
  await accused.getByLabel("SARAM").fill("0123456");
  await select(/^Posto\/grad. acusado/, "Civil");
  await expect(accused.getByLabel("SARAM")).toHaveCount(0);
  await expect(accused.getByLabel("CPF")).toBeEmpty();
  await accused.getByLabel("CPF").fill("11111111111");
  await expect(accused.getByText("Informe um CPF válido.")).toBeVisible();
  await accused.getByLabel("CPF").fill("52998224725");
  await expect(accused.getByLabel("CPF")).toHaveValue("529.982.247-25");
  await accused.getByLabel("Nome completo").fill("Vicente Exemplo");
  const victim = drawer.getByRole("region", { name: "Vítima 1", exact: true });
  await victim.getByRole("combobox", { name: /^Posto\/grad/ }).click();
  await page.getByRole("option", { name: "SOLDADO", exact: true }).click();
  await victim.getByLabel("SARAM").fill("0123456");
  await victim.getByRole("button", { name: "Buscar militar" }).click();
  await victim.getByRole("button", { name: "Confirmar nome" }).click();
  await drawer
    .getByText("Dados do acusado", { exact: true })
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await drawer.screenshot({
    path: testInfo.outputPath("identificacao-por-posto.png"),
  });
  await drawer
    .getByRole("button", { name: /2\) Acolhimento e proteção/ })
    .click();
  await drawer.getByLabel("Suporte psicológico", { exact: true }).check();
  await drawer.getByRole("button", { name: /3\) Triagem e apuração/ }).click();
  await select(/^Abriu processo apuratório/, "Sim");
  await select(/^Procedimento administrativo/, /Sindicância/i);
  await drawer
    .getByLabel("Data de início do procedimento", { exact: false })
    .fill("2026-11-12");
  await select(/^Status da triagem\/apuração/, "Concluído");
  await select(/^Abriu novo procedimento ao final da Sindicância/, "Sim");
  await select(/^Novo procedimento administrativo/, "IPM");
  await select(/^Status do novo procedimento/, "Concluído");
  await drawer.getByRole("button", { name: /4\) Acompanhamento/ }).click();
  await expect(
    drawer.getByRole("combobox", { name: /^Status de conclusão/ }),
  ).toHaveText("Concluído");
  await drawer
    .getByLabel("Ampla defesa e contraditório assegurados", { exact: true })
    .check();
  await drawer
    .getByRole("textbox", { name: "Síntese do resultado", exact: true })
    .fill("Apuração finalizada e resultado comunicado.");
  expect(writes).toHaveLength(0);
  await drawer
    .getByRole("button", { name: "Criar notificação", exact: true })
    .click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    aggressorRank: "Civil",
    accusedIdentity: {
      kind: "CIVIL",
      identifier: "52998224725",
      fullName: "Vicente Exemplo",
    },
    victims: [
      {
        victimRank: "SOLDADO",
        identity: {
          kind: "MILITAR",
          identifier: "0123456",
          fullName: "Marina Exemplo",
        },
      },
    ],
    detailedViolenceTypes: ["ASSEDIO_MORAL", "DISCRIMINACAO"],
    procedureType: "SINDICANCIA",
    status: "CONCLUDED",
    subsequentProcedureType: "IPM",
    subsequentProcedureStatus: "CONCLUDED",
  });
});

test("CPCA informa os dois status quando o backend bloqueia a transição", async ({
  page,
}) => {
  await setup(page);
  await page.route("**/cpca-cases/ABERTO", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fulfill({
      status: 400,
      json: {
        code: "VALIDATION_ERROR",
        message: "Dados inválidos.",
        details: {
          field: "status",
          reason: "INVALID_STATUS_TRANSITION",
          from: "INVESTIGATION",
          to: "PRELIMINARY_ANALYSIS",
        },
      },
    });
  });
  await page.goto("/cpca-cases");
  await page.locator("tr").filter({ hasText: "ABERTO" }).click();
  await page.getByRole("button", { name: /3\) Triagem e apuração/ }).click();
  await page
    .getByRole("combobox", { name: /^Status da triagem\/apuração/ })
    .click();
  await page
    .getByRole("option", { name: "Análise preliminar", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Salvar alterações", exact: true })
    .click();
  await expect(
    page.getByText(
      "O reporte está em “Em apuração”. A mudança para “Análise preliminar” foi bloqueada.",
    ),
  ).toBeVisible();
});

test("indicadores e gráfico separam somente em apuração e concluído", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/dashboard/cpca");
  await expect(
    page.getByText("2 casos concluídos", { exact: false }),
  ).toBeVisible();
  const chart = page.locator(".MuiCard-root").filter({
    has: page.getByText("Distribuição por status", { exact: true }),
  });
  await expect(
    chart.locator(".recharts-xAxis").getByText("Em apuração", { exact: true }),
  ).toBeVisible();
  await expect(
    chart.locator(".recharts-xAxis").getByText("Concluído", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Arquivadas|arquivadas|Arquivada/, { exact: false }),
  ).toHaveCount(0);
});

test("estatísticas de envolvidos filtram reportes e abrem o fluxo de origem", async ({
  page,
}, testInfo) => {
  const alfa = { id: "alfa", code: "BAAL", name: "Base Aérea Alfa" };
  const bravo = { id: "bravo", code: "BABR", name: "Base Aérea Bravo" };
  const aberto = {
    ...report("CPCA-2026-0012", "RECEIVED"),
    locality: alfa,
    localityId: alfa.id,
    omId: alfa.id,
  };
  const concluido = {
    ...report("SMIF-2026-0008", "CONCLUDED", "2025-12-10T12:00:00Z"),
    workflowScope: "SMIF",
    locality: bravo,
    localityId: bravo.id,
    omId: bravo.id,
    complaintType: "SEXUAL",
    detailedViolenceType: "ASSEDIO_SEXUAL",
    procedureType: "SINDICANCIA",
  };
  const reportSummary = (item: typeof aberto) => ({
    id: item.id,
    caseNumber: item.caseNumber,
    workflowScope: item.workflowScope,
    om: item.locality,
    complaintType: item.complaintType,
    incidentYear: item.incidentDate
      ? Number(item.incidentDate.slice(0, 4))
      : null,
    reportedYear: Number(item.reportedAt.slice(0, 4)),
    procedureType: item.procedureType,
    status: item.status === "CONCLUDED" ? "CONCLUDED" : "INVESTIGATION",
  });
  const people = [
    {
      id: "1",
      role: "VICTIM",
      kind: "MILITAR",
      fullName: "Marina Exemplo",
      ending: "3456",
      cases: [reportSummary(aberto), reportSummary(concluido)],
    },
    {
      id: "2",
      role: "VICTIM",
      kind: "CIVIL",
      fullName: "Joana Exemplo",
      ending: "7735",
      cases: [reportSummary(aberto)],
    },
    {
      id: "3",
      role: "ACCUSED",
      kind: "CIVIL",
      fullName: "Vicente Exemplo",
      ending: "4725",
      cases: [reportSummary(aberto)],
    },
  ];
  await setup(page, "ALL", [aberto, concluido]);
  await page.route("**/locality-options*", (route) =>
    route.fulfill({ json: { items: [alfa, bravo] } }),
  );
  await page.route("**/participant-stats*", (route) => {
    const filters = new URL(route.request().url()).searchParams;
    const items = people
      .map((person) => ({
        ...person,
        cases: person.cases.filter((item) =>
          [
            ["complaintType", item.complaintType],
            ["localityId", item.om.id],
            ["incidentYear", item.incidentYear],
            ["reportedYear", item.reportedYear],
            ["procedureType", item.procedureType],
            ["status", item.status],
          ].every(
            ([key, value]) =>
              !filters.has(String(key)) ||
              filters.get(String(key)) === String(value),
          ),
        ),
      }))
      .filter((person) => person.cases.length);
    return route.fulfill({ json: { items } });
  });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/complaint-participants");
  await page.getByRole("tab", { name: "Acusados" }).click();
  await expect(page.getByText("Vicente Exemplo")).toBeVisible();
  await page.getByRole("tab", { name: "Vítimas" }).click();
  const marina = page
    .getByRole("article")
    .filter({ hasText: "Marina Exemplo" });
  await expect(marina.getByText("2 reportes")).toBeVisible();
  await expect(marina.getByText("BAAL - Base Aérea Alfa")).toBeVisible();
  await expect(marina.getByText("BABR - Base Aérea Bravo")).toBeVisible();
  await expect(marina.getByText("Assédio sexual")).toBeVisible();
  await expect(marina.getByText("Sindicância")).toBeVisible();
  await expect(marina.getByText("2025")).toBeVisible();
  await expect(marina.getByText("Em apuração")).toBeVisible();
  await expect(marina.getByText("Concluído")).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("estatisticas-desktop.png"),
  });

  for (const [field, option] of [
    ["Tipo de assédio", "Assédio sexual"],
    ["Procedimento administrativo", "Sindicância"],
    ["Status", "Concluído"],
  ]) {
    await page.getByRole("combobox", { name: new RegExp(`^${field}`) }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
  }
  const om = page.getByRole("combobox", { name: "OM", exact: true });
  await om.fill("Bravo");
  await page.getByRole("option", { name: "BABR - Base Aérea Bravo" }).click();
  await page.getByLabel("Ano do fato").fill("2025");
  const finalRequest = page.waitForRequest(
    (request) =>
      request.url().includes("/participant-stats") &&
      new URL(request.url()).searchParams.has("reportedYear"),
  );
  await page.getByLabel("Ano da notificação").fill("2026");
  const applied = new URL((await finalRequest).url()).searchParams;
  expect(Object.fromEntries(applied)).toEqual({
    complaintType: "SEXUAL",
    localityId: "bravo",
    incidentYear: "2025",
    reportedYear: "2026",
    procedureType: "SINDICANCIA",
    status: "CONCLUDED",
  });
  await expect(marina.getByText("1 reporte", { exact: true })).toBeVisible();
  await expect(
    marina.getByRole("link", { name: aberto.caseNumber }),
  ).toHaveCount(0);
  await expect(page.getByText("Joana Exemplo")).toHaveCount(0);
  await page.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(marina.getByText("2 reportes")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 760 });
  await page.reload();
  const smifLink = marina.getByRole("link", { name: concluido.caseNumber });
  await expect(smifLink).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    animations: "disabled",
    fullPage: true,
    path: testInfo.outputPath("estatisticas-320.png"),
  });
  await smifLink.click();
  const drawer = page.locator(".MuiDrawer-paperAnchorRight");
  await expect(
    drawer.getByText("Identificação pendente no reporte · acusado, vítima 1."),
  ).toBeVisible();
  await expect(
    drawer.getByText(concluido.caseNumber, { exact: false }).first(),
  ).toBeVisible();
});
