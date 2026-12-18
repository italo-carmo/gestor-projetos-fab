import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import FilterAltOutlinedIcon from "@mui/icons-material/FilterAltOutlined";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import {
  Autocomplete,
  Box,
  Button,
  Card,
  Chip,
  InputAdornment,
  MenuItem,
  Pagination,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import {
  useCpcaCaseLocalityOptions,
  useMe,
  useSmifComplaintLocalityOptions,
} from "../api/hooks";
import { formatOmLabel } from "../app/omLabel";
import { can } from "../app/rbac";
import { canViewComplaintReports } from "../app/roleAccess";
import { EmptyState } from "../components/states/EmptyState";
import { ErrorState } from "../components/states/ErrorState";
import { SkeletonState } from "../components/states/SkeletonState";
import {
  COMPLAINT_PROCEDURE_OPTIONS,
  getComplaintProcedureLabel,
} from "../features/complaintProcedureOptions";
import {
  COMPLAINT_STATUS_OPTIONS,
  getComplaintStatusLabel,
} from "../features/complaintStatus";
import { COMPLAINT_TYPE_OPTIONS } from "../features/complaintViolenceTypes";
import {
  readComplaintYearFilter,
  type ComplaintWorkflow,
} from "../features/complaintsNavigation";

type Report = {
  id: string;
  caseNumber: string;
  workflowScope: ComplaintWorkflow;
  om: { code: string; name: string } | null;
  complaintType: string;
  incidentYear: number | null;
  reportedYear: number;
  procedureType: string;
  status: "INVESTIGATION" | "CONCLUDED";
};

type Ranking = {
  id: string;
  role: "VICTIM" | "ACCUSED";
  kind: "CIVIL" | "MILITAR";
  fullName: string;
  ending: string;
  cases: Report[];
};

type Distribution = { role: Ranking["role"]; reports: number; people: number };
type OmOption = { id: string; label: string };

const selectFilters = [
  {
    key: "complaintType",
    label: "Tipo de assédio",
    options: COMPLAINT_TYPE_OPTIONS,
  },
  {
    key: "procedureType",
    label: "Procedimento administrativo",
    options: COMPLAINT_PROCEDURE_OPTIONS,
  },
  { key: "status", label: "Status", options: COMPLAINT_STATUS_OPTIONS },
] as const;

const yearFilters = [
  { key: "incidentYear", label: "Ano do fato" },
  { key: "reportedYear", label: "Ano da notificação" },
] as const;

const filterKeys = [
  ...selectFilters.map(({ key }) => key),
  ...yearFilters.map(({ key }) => key),
  "localityId",
] as const;

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const pageSize = 20;

function ParticipantReport({
  report,
  globalLocalityId,
}: {
  report: Report;
  globalLocalityId: string | null;
}) {
  const linkParams = new URLSearchParams({
    scope: report.workflowScope,
    caseId: report.id,
    ...(globalLocalityId ? { globalLocalityId } : {}),
  });
  const fields = [
    {
      label: "Tipo de assédio",
      value:
        COMPLAINT_TYPE_OPTIONS.find(
          ({ value }) => value === report.complaintType,
        )?.label ?? report.complaintType,
    },
    { label: "OM", value: formatOmLabel(report.om?.code, report.om?.name) },
    { label: "Ano do fato", value: report.incidentYear },
    { label: "Ano da notificação", value: report.reportedYear },
    {
      label: "Procedimento administrativo",
      value: getComplaintProcedureLabel(report.procedureType),
    },
  ];

  return (
    <Stack spacing={1} sx={{ px: { xs: 1.5, sm: 2.5 }, py: 1.5 }}>
      <Stack
        direction="row"
        useFlexGap
        gap={0.75}
        flexWrap="wrap"
        justifyContent="space-between"
        alignItems="center"
      >
        <Button
          size="small"
          component={Link}
          to={`/cpca-cases?${linkParams}`}
          endIcon={<ArrowForwardRoundedIcon fontSize="small" />}
          sx={{
            fontWeight: 700,
            textAlign: "left",
            overflowWrap: "anywhere",
            textTransform: "none",
          }}
        >
          {report.caseNumber}
        </Button>
        <Chip
          size="small"
          variant="outlined"
          label={getComplaintStatusLabel(report.status)}
          color={report.status === "CONCLUDED" ? "success" : "warning"}
          aria-label={`Status: ${getComplaintStatusLabel(report.status)}`}
        />
      </Stack>
      <Box
        component="dl"
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "repeat(2, minmax(0, 1fr))",
            md: "repeat(3, minmax(0, 1fr))",
            lg: "1fr 1.6fr 0.75fr 0.95fr 1.25fr",
          },
          columnGap: 2,
          rowGap: 1,
          m: 0,
        }}
      >
        {fields.map(({ label, value }) => (
          <Box key={label} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <Typography component="dt" variant="caption" color="text.secondary">
              {label}
            </Typography>
            <Typography
              component="dd"
              variant="body2"
              fontWeight={600}
              sx={{ m: 0 }}
            >
              {value || "Não informado"}
            </Typography>
          </Box>
        ))}
      </Box>
    </Stack>
  );
}

export function ComplaintParticipantStatsPage() {
  const { data: me } = useMe();
  const [params, setParams] = useSearchParams();
  const globalLocalityId = params.get("globalLocalityId")?.trim() || null;
  const cpca = canViewComplaintReports(me, "cpca_cases");
  const smif = canViewComplaintReports(me, "smif_complaints");
  const canListSmifOms =
    smif &&
    (Boolean(me?.omId) || can(me, "smif_complaints", "view", "NATIONAL"));
  const cpcaOms = useCpcaCaseLocalityOptions(cpca);
  const smifOms = useSmifComplaintLocalityOptions(canListSmifOms);
  const omId = params.get("localityId") || globalLocalityId;
  const { omOptions, omValue } = useMemo(() => {
    const options = new Map<string, OmOption>();
    for (const om of [
      ...(cpca ? (cpcaOms.data?.items ?? []) : []),
      ...(canListSmifOms ? (smifOms.data?.items ?? []) : []),
    ]) {
      options.set(om.id, { id: om.id, label: formatOmLabel(om.code, om.name) });
    }
    const value = omId
      ? (options.get(omId) ?? { id: omId, label: "OM selecionada" })
      : null;
    if (value) options.set(value.id, value);
    return {
      omOptions: [...options.values()].sort((a, b) =>
        a.label.localeCompare(b.label, "pt-BR"),
      ),
      omValue: value,
    };
  }, [canListSmifOms, cpca, cpcaOms.data?.items, omId, smifOms.data?.items]);

  const [role, setRole] = useState<Ranking["role"]>("VICTIM");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const filters = {
    localityId: omId || undefined,
    complaintType: params.get("complaintType") || undefined,
    procedureType: params.get("procedureType") || undefined,
    status: params.get("status") || undefined,
    incidentYear: readComplaintYearFilter(params.get("incidentYear") ?? ""),
    reportedYear: readComplaintYearFilter(params.get("reportedYear") ?? ""),
  };
  const hasFilters = filterKeys.some((key) => Boolean(params.get(key)));
  const query = useQuery({
    queryKey: [
      "complaintParticipantStats",
      me?.id,
      me?.activeRole?.id ?? me?.activeRoleId,
      me?.omId,
      me?.executive_hide_pii,
      cpca,
      smif,
      filters,
    ],
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items?: Ranking[]; distribution?: Distribution[] }>(
          `${cpca ? "/cpca-cases" : "/smif-complaints"}/participant-stats`,
          { params: filters, signal },
        )
      ).data,
    enabled: cpca || smif,
  });

  function changeFilter(key: (typeof filterKeys)[number], value: string) {
    // A seleção anterior já pode estar na URL enquanto o roteador atualiza a tela.
    const next = new URLSearchParams(window.location.search);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  }

  function clearFilters() {
    const next = new URLSearchParams(window.location.search);
    for (const key of filterKeys) next.delete(key);
    setParams(next, { replace: true });
    setSearch("");
    setPage(1);
  }

  const searchTerm = normalize(search.trim());
  const distribution = query.data?.distribution?.filter(
    (item) => item.role === role,
  );
  const rows = (query.data?.items ?? []).filter(
    (row) => row.role === role && normalize(row.fullName).includes(searchTerm),
  );
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);

  function renderSelect({
    key,
    label,
    options,
  }: (typeof selectFilters)[number]) {
    return (
      <TextField
        key={key}
        id={`participant-filter-${key}`}
        select
        fullWidth
        size="small"
        label={label}
        value={
          options.some(({ value }) => value === filters[key])
            ? filters[key]
            : ""
        }
        onChange={(event) => changeFilter(key, event.target.value)}
        slotProps={{
          inputLabel: { shrink: true },
          select: { displayEmpty: true },
        }}
      >
        <MenuItem value="">
          {key === "complaintType" ? "Todos os tipos" : "Todos"}
        </MenuItem>
        {options.map(({ value, label }) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </TextField>
    );
  }

  return (
    <Stack spacing={2} sx={{ width: "100%", maxWidth: 1080, minWidth: 0 }}>
      <Box>
        <Typography
          variant="h4"
          component="h1"
          fontWeight={700}
          sx={{ fontSize: { xs: "1.625rem", sm: "2rem" } }}
        >
          Estatísticas de envolvidos
        </Typography>
        <Typography color="text.secondary">
          {me?.executive_hide_pii
            ? "Quantidade de pessoas por número de reportes."
            : "Pessoas identificadas, em ordem de quantidade de reportes."}
        </Typography>
      </Box>
      <Tabs
        value={role}
        aria-label="Papel no reporte"
        sx={{ borderBottom: 1, borderColor: "divider" }}
        onChange={(_, next) => {
          setRole(next);
          setPage(1);
        }}
      >
        <Tab label="Vítimas" value="VICTIM" />
        <Tab label="Acusados" value="ACCUSED" />
      </Tabs>
      <Card
        variant="outlined"
        component="section"
        aria-labelledby="participant-filters"
        sx={{ p: { xs: 1.5, sm: 2.5 } }}
      >
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          sx={{ mb: 1.5 }}
        >
          <Stack direction="row" alignItems="center" spacing={0.75}>
            <FilterAltOutlinedIcon color="action" fontSize="small" />
            <Typography
              id="participant-filters"
              component="h2"
              fontWeight={700}
            >
              Filtros
            </Typography>
          </Stack>
          <Button
            size="small"
            disabled={!hasFilters && !search}
            onClick={clearFilters}
          >
            Limpar filtros
          </Button>
        </Stack>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: "repeat(2, minmax(0, 1fr))",
              lg: "repeat(3, minmax(0, 1fr))",
            },
            gap: 1.5,
          }}
        >
          {renderSelect(selectFilters[0])}
          <Autocomplete
            id="participant-filter-om"
            size="small"
            options={omOptions}
            value={omValue}
            isOptionEqualToValue={(option, selected) =>
              option.id === selected.id
            }
            getOptionKey={(option) => option.id}
            loading={
              (cpca && cpcaOms.isLoading) ||
              (canListSmifOms && smifOms.isLoading)
            }
            loadingText="Carregando OMs"
            noOptionsText="Nenhuma OM encontrada"
            clearText="Limpar OM"
            openText="Exibir OMs"
            closeText="Ocultar OMs"
            disableClearable={Boolean(
              globalLocalityId && !params.get("localityId"),
            )}
            onChange={(_, next) => changeFilter("localityId", next?.id ?? "")}
            renderInput={(input) => (
              <TextField
                {...input}
                label="OM"
                placeholder="Todas as OMs"
                slotProps={{ inputLabel: { shrink: true } }}
              />
            )}
          />
          {renderSelect(selectFilters[1])}
          {yearFilters.map(({ key, label }) => {
            const year = params.get(key) ?? "";
            return (
              <TextField
                key={key}
                id={`participant-filter-${key}`}
                size="small"
                label={label}
                placeholder="AAAA"
                value={year}
                error={year.length === 4 && !filters[key]}
                onChange={(event) =>
                  changeFilter(
                    key,
                    event.target.value.replace(/\D/g, "").slice(0, 4),
                  )
                }
                slotProps={{
                  inputLabel: { shrink: true },
                  htmlInput: { inputMode: "numeric", maxLength: 4 },
                }}
              />
            );
          })}
          {renderSelect(selectFilters[2])}
        </Box>
      </Card>
      {!me?.executive_hide_pii && (
        <TextField
          id="participant-name"
          size="small"
          label="Buscar por nome"
          type="search"
          value={search}
          sx={{ width: "100%", maxWidth: 420 }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRoundedIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      )}
      <Box
        component="section"
        aria-label="Resultados"
        aria-busy={query.isFetching}
      >
        {query.isLoading ? (
          <SkeletonState />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : distribution?.length ? (
          <Card variant="outlined">
            {distribution.map((item) => (
              <Box
                key={item.reports}
                sx={{
                  "& + &": { borderTop: 1, borderColor: "divider" },
                  px: 2,
                  py: 1.5,
                }}
              >
                <Typography>
                  {item.people} {item.people === 1 ? "pessoa" : "pessoas"} com{" "}
                  {item.reports} {item.reports === 1 ? "reporte" : "reportes"}
                </Typography>
              </Box>
            ))}
          </Card>
        ) : !rows.length ? (
          <EmptyState
            title="Nenhuma pessoa encontrada"
            description={
              searchTerm || hasFilters || omId
                ? "Nenhuma pessoa identificada neste grupo corresponde à consulta."
                : "As pessoas identificadas nos reportes deste grupo aparecerão aqui."
            }
          />
        ) : (
          <Stack spacing={1.5}>
            {rows
              .slice((current - 1) * pageSize, current * pageSize)
              .map((row) => (
                <Card key={row.id} variant="outlined" component="article">
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    gap={1}
                    sx={{
                      px: { xs: 1.5, sm: 2.5 },
                      py: 1.25,
                      bgcolor: "action.hover",
                    }}
                  >
                    <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <Typography component="h2" fontWeight={700}>
                        {row.fullName}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {row.kind === "CIVIL"
                          ? "Civil · CPF"
                          : "Militar · SARAM"}{" "}
                        final {row.ending}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      label={`${row.cases.length} ${row.cases.length === 1 ? "reporte" : "reportes"}`}
                    />
                  </Stack>
                  {row.cases.map((report) => (
                    <Box
                      key={report.id}
                      sx={{ borderTop: 1, borderColor: "divider" }}
                    >
                      <ParticipantReport
                        report={report}
                        globalLocalityId={globalLocalityId}
                      />
                    </Box>
                  ))}
                </Card>
              ))}
          </Stack>
        )}
      </Box>
      {pages > 1 && (
        <Pagination
          page={current}
          count={pages}
          onChange={(_, next) => setPage(next)}
        />
      )}
    </Stack>
  );
}
