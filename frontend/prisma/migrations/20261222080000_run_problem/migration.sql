-- Why a run stopped before its end, or why papers of it were not judged
ALTER TABLE "ScreeningRun" ADD COLUMN "problem" TEXT;
