-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "reviewToken" TEXT;

-- CreateTable
CREATE TABLE "ActReview" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL DEFAULT '',
    "canShare" BOOLEAN NOT NULL DEFAULT false,
    "hiddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActReview_artistId_idx" ON "ActReview"("artistId");

-- CreateIndex
CREATE INDEX "ActReview_agencyId_createdAt_idx" ON "ActReview"("agencyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ActReview_eventId_artistId_key" ON "ActReview"("eventId", "artistId");

-- CreateIndex
CREATE UNIQUE INDEX "Event_reviewToken_key" ON "Event"("reviewToken");

-- AddForeignKey
ALTER TABLE "ActReview" ADD CONSTRAINT "ActReview_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActReview" ADD CONSTRAINT "ActReview_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActReview" ADD CONSTRAINT "ActReview_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

