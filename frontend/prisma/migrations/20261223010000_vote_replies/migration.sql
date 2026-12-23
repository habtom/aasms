-- The reply of a model as it came, beside the vote that was read from it, and the model
-- version the provider says wrote it
ALTER TABLE "AnalysisVote" ADD COLUMN "reply" TEXT,
ADD COLUMN "served" TEXT;
