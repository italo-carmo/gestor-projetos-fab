ALTER TABLE "CpcComplaintCase"
ADD COLUMN "detailedViolenceTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
