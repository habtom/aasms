-- The tokens each run used, per model, and the cost and time expected when it started

-- AlterTable
ALTER TABLE "ScreeningRun" ADD COLUMN     "estimate" JSONB,
ADD COLUMN     "usage" JSONB;
