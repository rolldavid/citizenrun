/** ceil(required × 1.25 ÷ rowsPerSheet) (D-334); null when either is null. */
export function sheetsToPrint(required: number | null, rowsPerSheet: number | null): number | null {
  if (required === null || rowsPerSheet === null) {
    return null;
  }
  // In integers: × 1.25 is × 5 ÷ 4, so no fraction of a float decides the rounding.
  return Math.ceil((required * 5) / (rowsPerSheet * 4));
}
