type LabelValue = string | null | undefined;

export function normalizeOmLabelSpacing(value: LabelValue) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(\d+)\s*\/\s*(\d+)\s*([A-Za-z])/, "$1/$2 $3");
}

export function getOmLabelParts(
  primaryValue: LabelValue,
  secondaryValue: LabelValue,
) {
  const primary = String(primaryValue ?? "").trim();
  const secondary = String(secondaryValue ?? "").trim();
  const matches =
    normalizeOmLabelSpacing(primary).localeCompare(
      normalizeOmLabelSpacing(secondary),
      "pt-BR",
      { sensitivity: "base" },
    ) === 0;

  return {
    primary: primary || secondary,
    secondary: primary && !matches ? secondary : "",
  };
}

export function formatOmLabel(
  code: LabelValue,
  name: LabelValue,
  separator = " - ",
) {
  const { primary, secondary } = getOmLabelParts(code, name);
  return secondary ? `${primary}${separator}${secondary}` : primary;
}

export function formatOmNameWithCode(name: LabelValue, code: LabelValue) {
  const { primary, secondary } = getOmLabelParts(name, code);
  return secondary ? `${primary} (${secondary})` : primary;
}
