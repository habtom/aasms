-- What a person had read when they decided on a paper, for the flow diagram
CREATE TYPE "DecisionStage" AS ENUM ('ABSTRACT', 'FULL_TEXT');
ALTER TABLE "PersonDecision" ADD COLUMN "stage" "DecisionStage";

-- The method checklist after Petersen et al. (2015) and the threats to validity
CREATE TABLE "MethodNote" (
    "id" TEXT NOT NULL,
    "studyId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "done" BOOLEAN,
    "note" TEXT,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MethodNote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MethodNote_studyId_key_key" ON "MethodNote"("studyId", "key");

ALTER TABLE "MethodNote" ADD CONSTRAINT "MethodNote_studyId_fkey"
    FOREIGN KEY ("studyId") REFERENCES "Study"("id") ON DELETE CASCADE ON UPDATE CASCADE;
