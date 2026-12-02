-- Splitting an act's pay between its people by percentage (src/lib/pay-split.ts): the act's default split
-- (ActPayShare) and one gig's own split (BookingPayShare). With a split, a gig has one live invoice per share, so the
-- one-live-invoice-per-booking rule moves from liveBookingId to liveKey: the booking's id for the whole fee (every
-- invoice made before now), "<bookingId>:<personId>" for one person's share.

-- DropIndex
DROP INDEX "ActInvoice_liveBookingId_key";

-- AlterTable
ALTER TABLE "ActInvoice" ADD COLUMN     "liveKey" TEXT,
ADD COLUMN     "shareBp" INTEGER;

-- Every live invoice so far is for the whole fee.
UPDATE "ActInvoice" SET "liveKey" = "liveBookingId" WHERE "liveBookingId" IS NOT NULL;

-- CreateTable
CREATE TABLE "ActPayShare" (
    "id" TEXT NOT NULL,
    "artistId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "bp" INTEGER NOT NULL,

    CONSTRAINT "ActPayShare_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingPayShare" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "bp" INTEGER NOT NULL,

    CONSTRAINT "BookingPayShare_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActPayShare_personId_idx" ON "ActPayShare"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "ActPayShare_artistId_personId_key" ON "ActPayShare"("artistId", "personId");

-- CreateIndex
CREATE INDEX "BookingPayShare_personId_idx" ON "BookingPayShare"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "BookingPayShare_bookingId_personId_key" ON "BookingPayShare"("bookingId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "ActInvoice_liveKey_key" ON "ActInvoice"("liveKey");

-- CreateIndex
CREATE INDEX "ActInvoice_liveBookingId_idx" ON "ActInvoice"("liveBookingId");

-- AddForeignKey
ALTER TABLE "ActPayShare" ADD CONSTRAINT "ActPayShare_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "Artist"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActPayShare" ADD CONSTRAINT "ActPayShare_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingPayShare" ADD CONSTRAINT "BookingPayShare_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingPayShare" ADD CONSTRAINT "BookingPayShare_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

