type LabelValue = string | null | undefined;

function normalizeOmLabelSpacing(value: string) {
  return value
    .replace(/\s+/g, ' ')
    .replace(/^(\d+)\s*\/\s*(\d+)\s*([A-Za-z])/, '$1/$2 $3');
}

function getOmLabelParts(primaryValue: LabelValue, secondaryValue: LabelValue) {
  const primary = String(primaryValue ?? '').trim();
  const secondary = String(secondaryValue ?? '').trim();
  const matches =
    normalizeOmLabelSpacing(primary).localeCompare(
      normalizeOmLabelSpacing(secondary),
      'pt-BR',
      { sensitivity: 'base' },
    ) === 0;

  return {
    primary: primary || secondary,
    secondary: primary && !matches ? secondary : '',
  };
}

export function formatOmLabel(
  code: LabelValue,
  name: LabelValue,
  separator = ' - ',
) {
  const { primary, secondary } = getOmLabelParts(code, name);
  return secondary ? `${primary}${separator}${secondary}` : primary;
}

export function formatOmNameWithCode(name: LabelValue, code: LabelValue) {
  const { primary, secondary } = getOmLabelParts(name, code);
  return secondary ? `${primary} (${secondary})` : primary;
}
