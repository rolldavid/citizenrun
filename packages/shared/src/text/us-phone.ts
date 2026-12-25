// United States telephone numbers: the one place that reads, writes and dials them.

const EXTENSION = /\s*(?:ext\.?|extension|x)\s*\d+$/i;
const CODE = /^[2-9]\d{2}$/;

/**
 * The ten digits of a United States number, or null for anything that is none: another length, an
 * area code or exchange that cannot exist, a service code such as 911, one that bills the caller, a
 * placeholder. An extension is dropped.
 */
export function normaliseUsPhone(raw: string): string | null {
  let digits = raw.trim().replace(EXTENSION, '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10 || /^(\d)\1{9}$/.test(digits)) {
    return null;
  }
  const area = digits.slice(0, 3);
  const exchange = digits.slice(3, 6);
  const line = Number(digits.slice(6));
  if ([area, exchange].some((code) => !CODE.test(code) || code.endsWith('11'))) {
    return null;
  }
  // 900 and 976 numbers bill the caller.
  if (area === '900' || exchange === '976') {
    return null;
  }
  // 555-0100 to 555-0199 are kept for fiction.
  return exchange === '555' && line >= 100 && line <= 199 ? null : digits;
}

/** A number as it is stored and shown, `(336) 555-2368`; null when it is not a United States number. */
export function formatUsPhone(raw: string): string | null {
  const digits = normaliseUsPhone(raw);
  return digits === null
    ? null
    : `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** The `tel:` address of a number; null when it is not a United States number. */
export function usPhoneHref(raw: string): string | null {
  const digits = normaliseUsPhone(raw);
  return digits === null ? null : `tel:+1${digits}`;
}
