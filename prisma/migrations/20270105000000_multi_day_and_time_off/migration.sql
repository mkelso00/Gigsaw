-- Bookings, proposal lines and events over several days
ALTER TABLE "Booking" ADD COLUMN "lastDay" TEXT;
ALTER TABLE "QuoteLine" ADD COLUMN "endDate" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Event" ADD COLUMN "endDate" TEXT;

-- Team members' time off
CREATE TABLE "StaffTimeOff" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffTimeOff_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffTimeOff_agencyId_endDate_idx" ON "StaffTimeOff"("agencyId", "endDate");
CREATE INDEX "StaffTimeOff_userId_endDate_idx" ON "StaffTimeOff"("userId", "endDate");
ALTER TABLE "StaffTimeOff" ADD CONSTRAINT "StaffTimeOff_agencyId_fkey" FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffTimeOff" ADD CONSTRAINT "StaffTimeOff_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
