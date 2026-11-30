// Exact amounts and dates of the `.fec` format (PIPE-fec-reader rule 5). Never through a float.

const AMOUNT = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** A decimal string to integer cents by string arithmetic; more than two decimals, or anything else, is not ok. */
export function toCents(raw: string): { ok: true; cents: number } | { ok: false } {
  const match = AMOUNT.exec(raw);
  if (match === null) {
    return { ok: false };
  }
  const [, sign = '', whole = '', fraction = ''] = match;
  const cents = Number(`${whole}${fraction.padEnd(2, '0')}`);
  if (!Number.isSafeInteger(cents)) {
    return { ok: false };
  }
  return { ok: true, cents: sign === '-' && cents !== 0 ? -cents : cents };
}

const YYYYMMDD = /^(\d{4})(\d{2})(\d{2})$/;

/** YYYYMMDD to YYYY-MM-DD when it is a real date, else null. */
export function toIsoDate(raw: string): string | null {
  const match = YYYYMMDD.exec(raw);
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}
