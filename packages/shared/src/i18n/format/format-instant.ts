/** The formatter options of each style (L-format-instant). */
const STYLE_OPTIONS: Readonly<Record<'time' | 'dateTime', Intl.DateTimeFormatOptions>> = {
  time: { hour: 'numeric', minute: '2-digit' },
  dateTime: { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
};

/**
 * An instant in the device's zone: 'time' "5:04 PM", 'dateTime' "Mar 5, 5:04 PM". Never a filing
 * deadline. RangeError for a string Date.parse rejects and for a zone Intl does not know.
 */
export function formatInstant(
  iso: string,
  zone: string,
  locale: string,
  style: 'time' | 'dateTime',
): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw new RangeError('Not an instant.');
  }
  return new Intl.DateTimeFormat(locale, { ...STYLE_OPTIONS[style], timeZone: zone }).format(
    new Date(ms),
  );
}
