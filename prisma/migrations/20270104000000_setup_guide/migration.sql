-- Guided setup for new businesses. Existing businesses keep setupGuideAt null, so they never see it.
ALTER TABLE "Settings" ADD COLUMN "setupGuideAt" TIMESTAMP(3),
ADD COLUMN "setupWizardDoneAt" TIMESTAMP(3),
ADD COLUMN "setupClosedAt" TIMESTAMP(3),
ADD COLUMN "setupSkipped" TEXT NOT NULL DEFAULT '';
