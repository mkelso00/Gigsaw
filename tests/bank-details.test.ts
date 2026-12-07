import { describe, expect, it } from "vitest";
import { bankTransferText, hasBankDetails, payReference } from "@/lib/proposal-pay";

// The business's bank details for customers paying by transfer (Settings, Contracts and invoices).

describe("paying the business by bank transfer", () => {
  const bank = { bankAccountName: "Suave Agency Ltd", bankSortCode: "123456", bankAccountNumber: "1234 5678" };

  it("shows nothing until all three details are given", () => {
    expect(hasBankDetails({ bankAccountName: "Suave", bankSortCode: "", bankAccountNumber: "12345678" })).toBe(false);
    expect(bankTransferText(null)).toBeNull();
    expect(bankTransferText({ ...bank, bankAccountNumber: " " })).toBeNull();
  });

  it("writes them out tidily, with the reference to quote", () => {
    expect(bankTransferText(bank, "Smith 14 Aug")).toBe(
      "Account name: Suave Agency Ltd\nSort code: 12-34-56\nAccount number: 12345678\nReference: Smith 14 Aug",
    );
    expect(bankTransferText(bank)).not.toContain("Reference");
  });

  it("makes a short reference from the surname and the date", () => {
    expect(payReference("Hannah Smith", "2030-08-14")).toBe("Smith 14 Aug");
    expect(payReference("Liv & Lewis", "2027-09-01")).toBe("Lewis 1 Sept");
    expect(payReference("Bartholomew-Featherstonehaugh", "2027-12-25").length).toBeLessThanOrEqual(18);
    expect(payReference("", "2027-01-05")).toBe("5 Jan");
  });
});
