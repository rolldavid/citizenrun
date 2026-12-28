/** US dollars from integer cents: whole dollars when the amount is whole, else two decimals; RangeError for a fraction of a cent. */
export function formatMoney(cents: number, locale: string): string {
  if (!Number.isInteger(cents)) {
    throw new RangeError('Money is held in whole cents.');
  }
  const digits = cents % 100 === 0 ? 0 : 2;
  // The one place cents become dollars for display.
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100);
}

const WHOLE_FROM_CENTS = 100_000;

/**
 * A sum on a card, in a row or in a headline: whole dollars from $1,000 up, where cents say nothing
 * and only take room. The exact amount stands where the pay or the money is explained.
 */
export function formatWholeMoney(cents: number, locale: string): string {
  const whole = Number.isInteger(cents) && Math.abs(cents) >= WHOLE_FROM_CENTS;
  return formatMoney(whole ? Math.round(cents / 100) * 100 : cents, locale);
}
