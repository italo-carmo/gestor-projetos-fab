export function readComplaintViolenceTypes(item: {
  detailedViolenceType?: string | null;
  detailedViolenceTypes?: string[] | null;
}): string[] {
  if (item.detailedViolenceTypes?.length) return item.detailedViolenceTypes;
  const legacyType = item.detailedViolenceType?.trim();
  return legacyType ? [legacyType] : [];
}
