// The words of a slide as text: what is screened, what a screen reader hears and what a legal hold
// and the owner's export keep. Read leniently from the stored value, so no version and no unknown
// id can hide a word from the screening.

const LINE_ENDS = /\r\n?|\u2028|\u2029|\u0085/gu;
// Bidirectional overrides and isolates, which would make the drawn order differ from the stored one.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
// Under the `u` flag this matches a surrogate with no partner only, which the database also refuses.
const LONE_SURROGATES = /[\uD800-\uDFFF]/gu;

const LINE_BREAK = 0x0a;

/** Every other control character as a space. The database refuses U+0000 in JSON. */
function withoutControls(text: string): string {
  return Array.from(text, (ch) => {
    const point = ch.codePointAt(0) ?? 0;
    const control = point < 0x20 || (point >= 0x7f && point <= 0x9f);
    return control && point !== LINE_BREAK ? ' ' : ch;
  }).join('');
}

/** A box's text as it is stored and drawn: NFC, line breaks as `\n`, no control characters, trimmed. */
export function normalizeSlideText(raw: string): string {
  const plain = raw
    .replace(LONE_SURROGATES, '')
    .normalize('NFC')
    .replace(LINE_ENDS, '\n')
    .replace(BIDI_CONTROLS, '');
  return withoutControls(plain).trim();
}

type Read = { text: string; x: number; y: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function numberOf(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

function boxesOf(design: unknown): Read[] {
  if (!isRecord(design) || !Array.isArray(design['boxes'])) {
    return [];
  }
  return design['boxes'].flatMap((box: unknown) => {
    if (!isRecord(box) || typeof box['text'] !== 'string') {
      return [];
    }
    const text = box['text'].trim();
    return text === '' ? [] : [{ text, x: numberOf(box['x']), y: numberOf(box['y']) }];
  });
}

/**
 * The words of a stored slide in reading order (top to bottom, then left to right), each box on
 * lines of its own; null for no slide and for one with no words.
 */
export function slideWords(design: unknown): string | null {
  const boxes = boxesOf(design).sort((a, b) => a.y - b.y || a.x - b.x);
  return boxes.length === 0 ? null : boxes.map((box) => box.text).join('\n');
}

/**
 * Everything a post says: its caption, then the words of each slide in the post's order, joined by
 * line breaks. Null when it says nothing. The screening reads this and never the caption alone.
 */
export function postWords(caption: string | null, slides: readonly unknown[]): string | null {
  const parts = [caption, ...slides.map(slideWords)].filter(
    (part): part is string => part !== null && part !== '',
  );
  return parts.length === 0 ? null : parts.join('\n');
}
