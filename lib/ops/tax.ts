/** Prototype policy, not tax advice. All monetary input/output is integer fils. */
export type Category =
  | "packaging"
  | "logistics"
  | "entertainment"
  | "fines"
  | "services";
export type Warning =
  | "invalid_trn"
  | "missing_vat"
  | "vat_mismatch"
  | "non_deductible"
  | "partial_deduction";
export interface TaxInput {
  net_fils: number;
  trn: string;
  category: Category;
  supplied_vat_fils?: number;
}
export const CEO_THRESHOLD_FILS = 1_000_000;
export function validTrn(trn: string): boolean {
  return /^100[0-9]{12}$/.test(trn);
}
function money(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000_000_000)
    throw new RangeError("Invalid integer fils");
}
export function evaluateInvoice(input: TaxInput) {
  money(input.net_fils);
  if (input.supplied_vat_fils !== undefined) money(input.supplied_vat_fils);
  const deductiblePercent = {
    packaging: 100,
    logistics: 100,
    entertainment: 50,
    fines: 0,
    services: 100,
  }[input.category];
  if (deductiblePercent === undefined) throw new RangeError("Invalid category");
  // Half-up rounding to the nearest fil. Integer arithmetic only; no LLM calls.
  const vat_fils = Math.floor((input.net_fils * 5 + 50) / 100);
  const total_fils = input.net_fils + vat_fils;
  const deductible_fils = Math.floor(
    (input.net_fils * deductiblePercent + 50) / 100,
  );
  const warnings: Warning[] = [];
  if (!validTrn(input.trn)) warnings.push("invalid_trn");
  if (input.supplied_vat_fils === undefined) warnings.push("missing_vat");
  else if (input.supplied_vat_fils !== vat_fils) warnings.push("vat_mismatch");
  if (deductiblePercent === 0) warnings.push("non_deductible");
  if (deductiblePercent === 50) warnings.push("partial_deduction");
  return {
    vat_fils,
    total_fils,
    deductible_fils,
    deductiblePercent,
    trn_valid: validTrn(input.trn),
    corporate_tax_rate: 9,
    warnings,
    above_threshold: total_fils > CEO_THRESHOLD_FILS,
    requires_approval: total_fils > CEO_THRESHOLD_FILS || warnings.length > 0,
  };
}
export type TaxResult = ReturnType<typeof evaluateInvoice>;
