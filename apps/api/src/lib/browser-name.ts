/** What a browser calls itself, as one word for the browser and one for the system. */
export type BrowserName = { name: string; system: string };

// In this order: most browsers also name those they are built on or want to be taken for.
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\b(OPR|OPiOS|Opera)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/\biPad\b/, 'iPad'],
  [/\biPhone\b/, 'iPhone'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bMacintosh\b/, 'Mac'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bLinux\b/, 'Linux'],
];

const firstOf = (names: typeof BROWSERS, agent: string): string | null =>
  names.find(([pattern]) => pattern.test(agent))?.[1] ?? null;

/**
 * For a question on a screen. Whoever asks writes this header, so nothing may be decided by it, and no word
 * of it is passed on. Null where it names nothing of the lists.
 */
export function browserNameOf(userAgent: string | undefined): BrowserName | null {
  const agent = userAgent?.slice(0, 1_024) ?? '';
  const [name, system] = [firstOf(BROWSERS, agent), firstOf(SYSTEMS, agent)];
  return name === null || system === null ? null : { name, system };
}
