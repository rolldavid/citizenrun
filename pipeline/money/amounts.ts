// Amounts of the funding pipeline: integer cents parsed exactly from the decimal string, never
// through a float.

/** A text that is not a decimal amount of at most two decimals. The message holds no value. */
export class AmountFormatError extends Error {
  override readonly name = 'AmountFormatError';

  constructor() {
    super('not a decimal amount with at most two decimals');
  }
}

const AMOUNT = /^([+-]?)(\d+)(?:\.(\d{0,2}))?$/;

/** `"-6"` is -600, `"10.5"` is 1050, `"4.01"` is 401; `"10.005"`, `""`, `"1e3"` and `"12,000"` throw. */
export function parseCents(text: string): number {
  const match = AMOUNT.exec(text.trim());
  if (match === null || text.trim() === '') {
    throw new AmountFormatError();
  }
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2] ?? '';
  const fraction = (match[3] ?? '').padEnd(2, '0');
  const digits = `${whole.replace(/^0+(?=\d)/, '')}${fraction}`;
  const cents = Number(digits);
  if (!Number.isSafeInteger(cents)) {
    throw new AmountFormatError();
  }
  return cents === 0 ? 0 : sign * cents;
}
