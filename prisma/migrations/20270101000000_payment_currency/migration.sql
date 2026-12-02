-- Each payment records the currency it was in. Existing payments take their booking's currency (the only
-- currency they could have been in), then the column is required.
ALTER TABLE "Payment" ADD COLUMN "currency" TEXT;

UPDATE "Payment" p SET "currency" = b."currency" FROM "Booking" b WHERE b."id" = p."bookingId";

ALTER TABLE "Payment" ALTER COLUMN "currency" SET NOT NULL;
