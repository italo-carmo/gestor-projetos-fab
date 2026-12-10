import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  Pagination,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useMe } from "../api/hooks";
import { canViewComplaintReports } from "../app/roleAccess";
import { ErrorState } from "../components/states/ErrorState";
import { SkeletonState } from "../components/states/SkeletonState";
import type { ComplaintWorkflow } from "../features/complaintsNavigation";

type Ranking = {
  id: string;
  role: "VICTIM" | "ACCUSED";
  kind: "CIVIL" | "MILITAR";
  fullName: string;
  ending: string;
  cases: { id: string; caseNumber: string; workflowScope: ComplaintWorkflow }[];
};

type Distribution = { role: Ranking["role"]; reports: number; people: number };

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const pageSize = 20;

export function ComplaintParticipantStatsPage() {
  const { data: me } = useMe();
  const [params] = useSearchParams();
  const globalLocalityId = params.get("globalLocalityId");
  const cpca = canViewComplaintReports(me, "cpca_cases");
  const [role, setRole] = useState<Ranking["role"]>("VICTIM");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: [
      "complaintParticipantStats",
      me?.id,
      me?.activeRole?.id ?? me?.activeRoleId,
      globalLocalityId,
      me?.omId,
      me?.executive_hide_pii,
      cpca,
      canViewComplaintReports(me, "smif_complaints"),
    ],
    queryFn: async () =>
      (
        await api.get<{ items?: Ranking[]; distribution?: Distribution[] }>(
          `${cpca ? "/cpca-cases" : "/smif-complaints"}/participant-stats`,
        )
      ).data,
    enabled: cpca || canViewComplaintReports(me, "smif_complaints"),
  });
  const distribution = query.data?.distribution?.filter(
    (item) => item.role === role,
  );
  const rows = (query.data?.items ?? []).filter(
    (row) =>
      row.role === role &&
      normalize(row.fullName).includes(normalize(search.trim())),
  );
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);

  return (
    <Stack spacing={2.5} sx={{ width: "100%", maxWidth: 1024, minWidth: 0 }}>
      <Box>
        <Typography variant="h4" component="h1" fontWeight={700}>
          Estatísticas de envolvidos
        </Typography>
        <Typography color="text.secondary">
          {me?.executive_hide_pii
            ? "Quantidade de pessoas por número de reportes."
            : "Reportes por pessoa identificada, do maior para o menor número de casos."}
        </Typography>
      </Box>
      <Tabs
        value={role}
        aria-label="Papel no reporte"
        onChange={(_, next) => {
          setRole(next);
          setPage(1);
        }}
      >
        <Tab label="Vítimas" value="VICTIM" />
        <Tab label="Acusados" value="ACCUSED" />
      </Tabs>
      {!me?.executive_hide_pii && (
        <TextField
          size="small"
          label="Buscar por nome"
          type="search"
          value={search}
          sx={{ maxWidth: 420 }}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      )}
      {query.isLoading ? (
        <SkeletonState />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : distribution?.length ? (
        <Stack spacing={1}>
          {distribution.map((item) => (
            <Box
              key={item.reports}
              sx={{ borderBottom: 1, borderColor: "divider", py: 1 }}
            >
              <Typography>
                {item.people} {item.people === 1 ? "pessoa" : "pessoas"} com{" "}
                {item.reports} {item.reports === 1 ? "reporte" : "reportes"}
              </Typography>
            </Box>
          ))}
        </Stack>
      ) : !rows.length ? (
        <Typography color="text.secondary">
          {search
            ? "Nenhuma pessoa encontrada para este nome."
            : "Nenhuma pessoa identificada neste grupo."}
        </Typography>
      ) : (
        <Box>
          {rows
            .slice((current - 1) * pageSize, current * pageSize)
            .map((row) => {
              return (
                <Accordion key={row.id} variant="outlined" disableGutters>
                  <AccordionSummary
                    expandIcon={<ExpandMoreRoundedIcon />}
                    sx={{
                      "& .MuiAccordionSummary-content": {
                        alignItems: "center",
                        gap: 1,
                        minWidth: 0,
                      },
                    }}
                  >
                    <Box
                      sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
                    >
                      <Typography fontWeight={600}>{row.fullName}</Typography>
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
                  </AccordionSummary>
                  <AccordionDetails>
                    <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
                      {row.cases.map((item) => (
                        <Button
                          key={item.id}
                          variant="outlined"
                          size="small"
                          component={Link}
                          to={`/cpca-cases?${new URLSearchParams({ scope: item.workflowScope, caseId: item.id, ...(globalLocalityId ? { globalLocalityId } : {}) })}`}
                        >
                          {item.caseNumber}
                        </Button>
                      ))}
                    </Stack>
                  </AccordionDetails>
                </Accordion>
              );
            })}
        </Box>
      )}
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
