ALTER TABLE "CpcComplaintCase" ADD COLUMN "participantVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TYPE "ComplaintParticipantRole" AS ENUM ('VICTIM', 'ACCUSED');
CREATE TYPE "ComplaintParticipantKind" AS ENUM ('MILITAR', 'CIVIL');

CREATE TABLE "ComplaintParticipant" (
    "caseId" TEXT NOT NULL REFERENCES "CpcComplaintCase"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "role" "ComplaintParticipantRole" NOT NULL,
    "slot" TEXT NOT NULL CHECK ("slot" <> '' AND ("role" <> 'ACCUSED' OR "slot" = 'accused')),
    "kind" "ComplaintParticipantKind" NOT NULL,
    "identifier" TEXT NOT NULL CHECK (
      ("kind" = 'CIVIL' AND "identifier" ~ '^[0-9]{11}$') OR
      ("kind" = 'MILITAR' AND "identifier" ~ '^[0-9]{7}$')
    ),
    "fullName" TEXT NOT NULL CHECK (trim("fullName") <> ''),
    PRIMARY KEY ("caseId", "role", "slot")
);
CREATE UNIQUE INDEX "ComplaintParticipant_caseId_role_kind_identifier_key"
    ON "ComplaintParticipant" ("caseId", "role", "kind", "identifier");
CREATE INDEX "ComplaintParticipant_role_kind_identifier_idx"
    ON "ComplaintParticipant" ("role", "kind", "identifier");
