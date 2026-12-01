BEGIN;

ALTER TABLE "CpcComplaintCase"
ADD COLUMN "hasBeenViewed" BOOLEAN NOT NULL DEFAULT false;

UPDATE "CpcComplaintCase" AS complaint
SET "hasBeenViewed" = true
WHERE EXISTS (
  SELECT 1
  FROM "CpcComplaintCaseRead" AS reading
  WHERE reading."complaintCaseId" = complaint."id"
);

COMMIT;
