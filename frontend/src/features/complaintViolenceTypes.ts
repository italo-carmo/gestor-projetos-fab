export const COMPLAINT_TYPE_OPTIONS = [
  { value: "MORAL", label: "Assédio moral" },
  { value: "SEXUAL", label: "Assédio sexual" },
] as const;

export function readComplaintViolenceTypes(item: {
  detailedViolenceType?: string | null;
  detailedViolenceTypes?: string[] | null;
}): string[] {
  if (item.detailedViolenceTypes?.length) return item.detailedViolenceTypes;
  const legacyType = item.detailedViolenceType?.trim();
  return legacyType ? [legacyType] : [];
}
