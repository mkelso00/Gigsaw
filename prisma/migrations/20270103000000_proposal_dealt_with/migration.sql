-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "dealtWithAt" TIMESTAMP(3),
ADD COLUMN     "dealtWithById" TEXT;


-- Proposals accepted before this count as dealt with, so only new acceptances are flagged.
UPDATE "Quote" SET "dealtWithAt" = COALESCE("answeredAt", CURRENT_TIMESTAMP) WHERE "status" = 'ACCEPTED';
