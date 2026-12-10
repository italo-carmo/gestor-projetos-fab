import { useId, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { api } from "../../api/client";
import { parseApiError } from "../../app/apiErrors";
import {
  emptyIdentity,
  maskCpf,
  validCpf,
  type IdentityForm,
} from "../../features/complaintIdentity";
import type { ComplaintWorkflow } from "../../features/complaintsNavigation";

type Props = {
  label: string;
  fieldId: string;
  autoFocus?: boolean;
  value: IdentityForm;
  onChange: (value: IdentityForm) => void;
  workflow: ComplaintWorkflow;
  readOnly: boolean;
};

export function ParticipantIdentityFields({
  label,
  fieldId,
  autoFocus,
  value,
  onChange,
  workflow,
  readOnly,
}: Props) {
  const labelId = useId();
  const sequence = useRef(0);
  const [candidate, setCandidate] = useState<{
    identifier: string;
    fullName: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [cpfTouched, setCpfTouched] = useState(false);

  function changeIdentity(next: IdentityForm) {
    sequence.current++;
    setLoading(false);
    setCandidate(null);
    setError("");
    setCpfTouched(false);
    onChange(next);
  }

  async function lookup() {
    const request = ++sequence.current;
    setError("");
    setCandidate(null);
    setLoading(true);
    try {
      const path = workflow === "SMIF" ? "/smif-complaints" : "/cpca-cases";
      const { data } = await api.post<
        Pick<IdentityForm, "identifier" | "fullName">
      >(path + "/military-lookup", {
        saram: value.identifier,
      });
      if (request === sequence.current) setCandidate(data);
    } catch (err) {
      if (request === sequence.current)
        setError(parseApiError(err).message || "Falha ao buscar militar.");
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }

  if (readOnly)
    return (
      <Box>
        <Typography variant="subtitle2">{label}</Typography>
        {value.kind ? (
          <>
            <Typography>{value.fullName}</Typography>
            <Typography variant="body2" color="text.secondary">
              {value.kind === "CIVIL"
                ? `CPF ${maskCpf(value.identifier)}`
                : `SARAM ${value.identifier}`}
            </Typography>
          </>
        ) : (
          <Typography color="error">Identificação pendente</Typography>
        )}
      </Box>
    );
  const cpfInvalid =
    (cpfTouched || value.identifier.length === 11) &&
    !validCpf(value.identifier);
  return (
    <Stack
      id={fieldId}
      spacing={1.25}
      role="group"
      aria-label={label}
      sx={{ minWidth: 0 }}
    >
      <FormControl required>
        <FormLabel id={labelId}>{label}</FormLabel>
        <RadioGroup
          row
          aria-labelledby={labelId}
          value={value.kind}
          onChange={(e) =>
            changeIdentity({
              ...emptyIdentity(),
              kind: e.target.value as IdentityForm["kind"],
            })
          }
        >
          <FormControlLabel
            value="MILITAR"
            label="Militar"
            control={<Radio size="small" autoFocus={autoFocus} />}
          />
          <FormControlLabel
            value="CIVIL"
            label="Civil"
            control={<Radio size="small" />}
          />
        </RadioGroup>
      </FormControl>
      {value.kind === "CIVIL" && (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField
            required
            size="small"
            label="CPF"
            value={maskCpf(value.identifier)}
            onBlur={() => setCpfTouched(true)}
            onChange={(e) =>
              onChange({
                ...value,
                identifier: e.target.value.replace(/\D/g, "").slice(0, 11),
              })
            }
            error={cpfInvalid}
            helperText={cpfInvalid ? "Informe um CPF válido." : undefined}
            slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 14 } }}
          />
          <TextField
            required
            fullWidth
            size="small"
            label="Nome completo"
            value={value.fullName}
            slotProps={{ htmlInput: { maxLength: 250 } }}
            onChange={(e) => onChange({ ...value, fullName: e.target.value })}
          />
        </Stack>
      )}
      {value.kind === "MILITAR" && (
        <>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            alignItems={{ sm: "center" }}
            spacing={1}
          >
            <TextField
              required
              size="small"
              label="SARAM"
              value={value.identifier}
              slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 7 } }}
              onChange={(e) =>
                changeIdentity({
                  ...value,
                  identifier: e.target.value.replace(/\D/g, "").slice(0, 7),
                  fullName: "",
                })
              }
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  value.identifier.length === 7 &&
                  !loading &&
                  !value.fullName
                ) {
                  e.preventDefault();
                  void lookup();
                }
              }}
            />
            {!value.fullName && (
              <Button
                variant="outlined"
                disabled={value.identifier.length !== 7 || loading}
                onClick={lookup}
              >
                {loading ? "Buscando…" : "Buscar militar"}
              </Button>
            )}
          </Stack>
          {value.fullName && (
            <Alert severity="success">Nome confirmado · {value.fullName}</Alert>
          )}
          {!value.fullName && candidate?.identifier === value.identifier && (
            <Stack spacing={1} alignItems="flex-start" aria-live="polite">
              <Typography fontWeight={600}>{candidate.fullName}</Typography>
              <Button
                variant="contained"
                onClick={() =>
                  changeIdentity({ ...value, fullName: candidate.fullName })
                }
              >
                Confirmar nome
              </Button>
            </Stack>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </>
      )}
    </Stack>
  );
}
