export type ComplaintWorkflow = "CPCA" | "SMIF";
export type ComplaintOriginFilter = ComplaintWorkflow | "ALL";

export function readComplaintYearFilter(value: string) {
  return /^\d{4}$/.test(value) && value !== "0000" ? value : undefined;
}

const COMPLAINT_FILTER_PARAMS = [
  "caseId",
  "q",
  "localityId",
  "status",
  "complaintType",
  "detailedViolenceType",
  "procedureType",
  "validationStatus",
  "incidentYear",
  "reportedYear",
  "page",
];

export function resolveComplaintOrigin(args: {
  requestedScope: string | null;
  canViewCpca: boolean;
  canViewSmif: boolean;
}): ComplaintOriginFilter {
  const requested = args.requestedScope?.toUpperCase();
  if (!args.canViewSmif) return "CPCA";
  if (!args.canViewCpca) return "SMIF";
  return requested === "CPCA" || requested === "SMIF" ? requested : "ALL";
}

export function clearComplaintFilterParams(
  currentParams: URLSearchParams,
): URLSearchParams {
  const next = new URLSearchParams(currentParams);
  next.delete("scope");
  COMPLAINT_FILTER_PARAMS.forEach((param) => next.delete(param));
  return next;
}
