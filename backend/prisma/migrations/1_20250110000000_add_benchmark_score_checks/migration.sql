-- Add CHECK constraints for BenchmarkScore fields
-- This migration adds database-level validation to ensure all score fields
-- are within the valid range of 1-10 as specified in the build guide.
-- 
-- Reference: docs/system_build_guide.md Section 8.1.1 (Benchmark_Scores Table)
-- All score fields must be between 1 and 10 (inclusive).

-- AlterTable
ALTER TABLE "benchmark_scores"
  ADD CONSTRAINT "chk_market_viability" 
    CHECK ("market_viability" IS NULL OR ("market_viability" >= 1 AND "market_viability" <= 10)),
  ADD CONSTRAINT "chk_implementation_difficulty" 
    CHECK ("implementation_difficulty" IS NULL OR ("implementation_difficulty" >= 1 AND "implementation_difficulty" <= 10)),
  ADD CONSTRAINT "chk_competitive_advantage" 
    CHECK ("competitive_advantage" IS NULL OR ("competitive_advantage" >= 1 AND "competitive_advantage" <= 10)),
  ADD CONSTRAINT "chk_financial_feasibility" 
    CHECK ("financial_feasibility" IS NULL OR ("financial_feasibility" >= 1 AND "financial_feasibility" <= 10)),
  ADD CONSTRAINT "chk_overall_success_probability" 
    CHECK ("overall_success_probability" IS NULL OR ("overall_success_probability" >= 1 AND "overall_success_probability" <= 10));

