-- A model may answer "unclear": decision is then empty, as it is for a failed vote,
-- which has its error. And each vote keeps the words of the paper it rests on.
ALTER TABLE "AnalysisVote" ALTER COLUMN "decision" DROP NOT NULL;
ALTER TABLE "AnalysisVote" ADD COLUMN "quote" TEXT;
ALTER TABLE "AnalysisVote" ADD COLUMN "quoteFound" BOOLEAN;
