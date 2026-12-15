export type IdentityForm = {
  kind: "" | "MILITAR" | "CIVIL";
  identifier: string;
  fullName: string;
};

export function emptyIdentity(): IdentityForm {
  return { kind: "", identifier: "", fullName: "" };
}

export function maskCpf(value: string) {
  return value
    .replace(/\D/g, "")
    .slice(0, 11)
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/(\.\d{3})(\d)/, "$1.$2")
    .replace(/(\.\d{3})(\d)/, "$1-$2");
}

export function validCpf(value: string) {
  if (!/^\d{11}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  for (const length of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(value[i]) * (length + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(value[length])) return false;
  }
  return true;
}

export function identityError(value: IdentityForm) {
  if (!value.kind) return "Informe o posto/graduação.";
  if (value.kind === "MILITAR") {
    return /^\d{7}$/.test(value.identifier) && value.fullName
      ? ""
      : "Busque o SARAM e confirme o nome.";
  }
  if (!validCpf(value.identifier)) return "Informe um CPF válido.";
  if (
    !/^\p{L}[\p{L}\p{M}.'’ -]* \p{L}[\p{L}\p{M}.'’ -]*$/u.test(
      value.fullName.trim().replace(/\s+/g, " "),
    )
  )
    return "Informe o nome completo.";
  return "";
}

export function identityKindForRank(rank: string): IdentityForm["kind"] {
  const normalized = rank.trim().toUpperCase();
  if (!normalized) return "";
  return normalized === "CIVIL" ? "CIVIL" : "MILITAR";
}

export function identityAfterRankChange(
  identity: IdentityForm,
  rank: string,
): IdentityForm {
  if (!identity.kind || identity.kind === identityKindForRank(rank))
    return identity;
  return emptyIdentity();
}
