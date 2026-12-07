const SEXUAL_VIOLENCE_TYPES = new Set([
  'ASSEDIO_SEXUAL',
  'VIOLENCIA_DOMESTICA_SEXUAL',
  'IMPORTUNACAO_SEXUAL',
  'ATO_DE_LIBIDINAGEM',
  'PRESUNCAO_DE_VIOLENCIA',
  'CORRUPCAO_DE_MENORES',
  'ESTUPRO_DE_VULNERAVEL',
  'SEDUCAO',
  'REGISTRO_NAO_AUTORIZADO_DE_INTIMIDADE_SEXUAL',
  'VIOLACAO_SEXUAL_MEDIANTE_FRAUDE',
  'ESTUPRO',
]);

export function readComplaintViolenceTypes(item: {
  detailedViolenceType?: unknown;
  detailedViolenceTypes?: unknown;
}): string[] {
  if (
    Array.isArray(item.detailedViolenceTypes) &&
    item.detailedViolenceTypes.length
  ) {
    return item.detailedViolenceTypes;
  }
  const legacyType = String(item.detailedViolenceType ?? '').trim();
  return legacyType ? [legacyType] : [];
}

export function inferComplaintType(types: string[]) {
  if (!types.length) return undefined;
  return types.some((type) => SEXUAL_VIOLENCE_TYPES.has(type))
    ? 'SEXUAL'
    : 'MORAL';
}

export function parseComplaintViolenceTypeFilter(value?: string | string[]) {
  const values = Array.isArray(value) ? value : [value ?? ''];
  const types = values.flatMap((entry) => entry.split(','));
  return [...new Set(types.map((type) => type.trim()).filter(Boolean))];
}
