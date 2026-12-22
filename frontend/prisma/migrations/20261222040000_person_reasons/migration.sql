-- Why a person decided as they did: the criterion they name, and a note
ALTER TABLE "PersonDecision" ADD COLUMN "reason" TEXT;
ALTER TABLE "PersonDecision" ADD COLUMN "note" TEXT;
