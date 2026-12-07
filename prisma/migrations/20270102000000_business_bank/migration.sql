-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "bankAccountName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "bankAccountNumber" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "bankSortCode" TEXT NOT NULL DEFAULT '';

