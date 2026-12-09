// CTL-45: captions, comments, notes and bios lose the bidirectional override and isolate
// characters before they are stored. The request schemas have already applied NFC, trimming and
// the length limits; this only shortens the text, so the limits still hold.

const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;

/** Removes U+202A to U+202E and U+2066 to U+2069 (bidirectional overrides and isolates); trims; null when nothing is left. Input is already NFC (the request schemas). */
export function normalizeSocialText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const text = raw.replace(BIDI_CONTROLS, '').trim();
  return text === '' ? null : text;
}
