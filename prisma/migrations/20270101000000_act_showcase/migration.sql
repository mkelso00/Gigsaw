-- AlterTable
ALTER TABLE "Artist" ADD COLUMN     "bio" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "galleryUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "headline" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "moreVideoUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "priceFromMinor" INTEGER,
ADD COLUMN     "showcaseOn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "showcaseSlug" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Artist_agencyId_showcaseSlug_key" ON "Artist"("agencyId", "showcaseSlug");
