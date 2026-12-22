// Extracts plain text from an RTF document for quote grounding.

const SKIP_DESTINATIONS: ReadonlySet<string> = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'headerl',
  'headerr',
  'headerf',
  'footer',
  'footerl',
  'footerr',
  'footerf',
  'footnote',
  'fldinst',
  'datafield',
  'listtable',
  'listoverridetable',
  'revtbl',
  'rsidtbl',
  'mmathPr',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'xmlnstbl',
  'pgdsctbl',
  'bkmkstart',
  'bkmkend',
  'xe',
  'tc',
  'rxe',
]);

// Windows-1252 extensions in 0x80..0x9f; other bytes map directly to U+0000..U+00FF.
const CP1252: ReadonlyMap<number, number> = new Map([
  [0x80, 0x20ac],
  [0x82, 0x201a],
  [0x83, 0x0192],
  [0x84, 0x201e],
  [0x85, 0x2026],
  [0x86, 0x2020],
  [0x87, 0x2021],
  [0x88, 0x02c6],
  [0x89, 0x2030],
  [0x8a, 0x0160],
  [0x8b, 0x2039],
  [0x8c, 0x0152],
  [0x8e, 0x017d],
  [0x91, 0x2018],
  [0x92, 0x2019],
  [0x93, 0x201c],
  [0x94, 0x201d],
  [0x95, 0x2022],
  [0x96, 0x2013],
  [0x97, 0x2014],
  [0x98, 0x02dc],
  [0x99, 0x2122],
  [0x9a, 0x0161],
  [0x9b, 0x203a],
  [0x9c, 0x0153],
  [0x9e, 0x017e],
  [0x9f, 0x0178],
]);

function decodeCp1252(byte: number): string {
  const mapped = CP1252.get(byte);
  return String.fromCodePoint(mapped ?? byte);
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

type GroupState = {
  uc: number;
  skip: boolean;
};

/**
 * Extracts normalized plain text from raw RTF bytes. Skips metadata, formatting tables, headers,
 * footers and field instructions while keeping visible body text and field results.
 */
export function extractRtfText(bytes: Uint8Array): string {
  // RTF control syntax is 7-bit ASCII; byte values >= 0x80 are decoded as Windows-1252.
  const src = new TextDecoder('latin1').decode(bytes);
  const len = src.length;
  const stack: GroupState[] = [{ uc: 1, skip: false }];
  const out: string[] = [];
  let i = 0;
  let ignorable = false;

  const current = (): GroupState => stack[stack.length - 1] ?? { uc: 1, skip: false };

  while (i < len) {
    const ch = src.charCodeAt(i);
    if (ch === 123) {
      // '{'
      const top = current();
      stack.push({ uc: top.uc, skip: top.skip });
      ignorable = false;
      i += 1;
      continue;
    }
    if (ch === 125) {
      // '}'
      if (stack.length > 1) {
        stack.pop();
      }
      ignorable = false;
      i += 1;
      continue;
    }
    if (ch === 13 || ch === 10) {
      // Raw CR/LF in RTF source is insignificant unless escaped.
      i += 1;
      continue;
    }
    if (ch !== 92) {
      // Regular character
      if (!current().skip) {
        out.push(ch >= 0x80 ? decodeCp1252(ch) : (src[i] ?? ''));
      }
      i += 1;
      continue;
    }

    // Backslash escape or control word
    i += 1;
    if (i >= len) break;
    const next = src.charCodeAt(i);

    if (next === 42) {
      // \* marks an ignorable destination group
      ignorable = true;
      i += 1;
      continue;
    }
    if (next === 39) {
      // \'hh hex-encoded byte
      const hi = i + 1 < len ? hexValue(src.charCodeAt(i + 1)) : -1;
      const lo = i + 2 < len ? hexValue(src.charCodeAt(i + 2)) : -1;
      if (hi >= 0 && lo >= 0) {
        if (!current().skip) {
          out.push(decodeCp1252((hi << 4) | lo));
        }
        i += 3;
      } else {
        i += 1;
      }
      continue;
    }
    if (next === 92 || next === 123 || next === 125) {
      if (!current().skip) {
        out.push(src[i] ?? '');
      }
      i += 1;
      continue;
    }
    if (next === 126) {
      // \~ non-breaking space
      if (!current().skip) out.push(' ');
      i += 1;
      continue;
    }
    if (next === 95) {
      // \_ non-breaking hyphen
      if (!current().skip) out.push('-');
      i += 1;
      continue;
    }
    if (next === 45) {
      // \- optional hyphen
      i += 1;
      continue;
    }
    if (next === 13 || next === 10) {
      // Escaped newline acts as \par
      if (!current().skip) out.push('\n');
      i += 1;
      if (next === 13 && i < len && src.charCodeAt(i) === 10) {
        i += 1;
      }
      continue;
    }
    if (!isAsciiLetter(next)) {
      // Other single-character control symbol
      i += 1;
      continue;
    }

    // Control word: [a-zA-Z]+ followed by optional signed integer parameter and optional delimiter space
    const wordStart = i;
    while (i < len && isAsciiLetter(src.charCodeAt(i))) {
      i += 1;
    }
    const word = src.slice(wordStart, i);

    let param: number | null = null;
    if (i < len) {
      const sign = src.charCodeAt(i) === 45 ? -1 : 1;
      const digitStart = sign === -1 ? i + 1 : i;
      if (digitStart < len && isAsciiDigit(src.charCodeAt(digitStart))) {
        let end = digitStart;
        while (end < len && isAsciiDigit(src.charCodeAt(end))) {
          end += 1;
        }
        param = sign * Number.parseInt(src.slice(digitStart, end), 10);
        i = end;
      }
    }
    if (i < len && src.charCodeAt(i) === 32) {
      // Delimiter space consumed by control word
      i += 1;
    }

    const state = current();
    if (ignorable || SKIP_DESTINATIONS.has(word)) {
      state.skip = true;
      ignorable = false;
      continue;
    }
    if (state.skip) {
      continue;
    }

    if (word === 'uc' && param !== null && param >= 0) {
      state.uc = param;
    } else if (word === 'u' && param !== null) {
      const codePoint = param < 0 ? param + 65536 : param;
      out.push(String.fromCodePoint(codePoint));
      // Skip `state.uc` fallback characters (each \'hh counts as one character).
      let remaining = state.uc;
      while (remaining > 0 && i < len) {
        const c = src.charCodeAt(i);
        if (c === 123 || c === 125) break;
        if (c === 92 && i + 3 < len && src.charCodeAt(i + 1) === 39) {
          i += 4;
        } else {
          i += 1;
        }
        remaining -= 1;
      }
    } else if (
      word === 'par' ||
      word === 'line' ||
      word === 'sect' ||
      word === 'page' ||
      word === 'row'
    ) {
      out.push('\n');
    } else if (word === 'tab' || word === 'cell') {
      out.push(' ');
    } else if (word === 'endash') {
      out.push('\u2013');
    } else if (word === 'emdash') {
      out.push('\u2014');
    } else if (word === 'lquote') {
      out.push('\u2018');
    } else if (word === 'rquote') {
      out.push('\u2019');
    } else if (word === 'ldblquote') {
      out.push('\u201c');
    } else if (word === 'rdblquote') {
      out.push('\u201d');
    } else if (word === 'bullet') {
      out.push('\u2022');
    } else if (word === 'bin' && param !== null && param > 0) {
      i = Math.min(len, i + param);
    }
  }

  return out
    .join('')
    .replaceAll('\u00a0', ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
    .normalize('NFC');
}
