-- Who made a decision or started a run, when the app runs behind the sign-in gate

-- AlterTable
ALTER TABLE "PersonDecision" ADD COLUMN     "decidedBy" TEXT;

-- AlterTable
ALTER TABLE "ScreeningRun" ADD COLUMN     "startedBy" TEXT;

-- AlterTable
ALTER TABLE "Source" ADD COLUMN     "auditDecidedBy" TEXT;
