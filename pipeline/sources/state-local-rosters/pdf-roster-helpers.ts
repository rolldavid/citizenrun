// Shared pure helpers for streaming county PDF roster directories in memory
// (`transientStream: true`) and grouping coordinate-positioned PDF items into lines
// without retaining street addresses, phone numbers, or email columns.
import type { RunContext } from '../../lib/runner.ts';
import { failureOf, hasUnsafeComma, holderName, words } from './types.ts';
import type { FetchFailure, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export type PdfLine = readonly PdfItem[];

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE =
  /,?\s+(?:Ed\.?\s*D\.?|Ph\.?\s*D\.?|M\.?\s*D\.?|J\.?\s*D\.?|D\.?\s*O\.?|Esq\.?|CPA|RN)$/iu;

export const BLOCKED_ROSTER_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|n\/a|position|office|resigned|deceased|appointed|board|district|township|county|village|city|clerk|treasurer|trustee|supervisor|chairman|chairperson|fiscal|equalization|appraisal|appraisals|bank|financial|inc\.?|llc)\b/iu;

/** Deterministic byte-order string comparator. */
export function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Groups one page's `PdfItem` entries into top-to-bottom visual lines sorted left-to-right. */
export function groupPdfLines(page: readonly PdfItem[], yTolerance = 2): PdfLine[] {
  const sorted = [...page].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfItem[][] = [];
  for (const item of sorted) {
    const last = lines.at(-1);
    if (last?.[0] !== undefined && Math.abs(last[0].y - item.y) <= yTolerance) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
  }
  return lines;
}

/** Joins PDF items on a line whose x-coordinate lies within `[minX, maxX]`. */
export function lineSlice(line: PdfLine, minX: number, maxX: number): string {
  return words(
    line
      .filter((item) => item.x >= minX && item.x <= maxX)
      .map((item) => item.str)
      .join(' '),
  );
}

/** Converts an ALL-CAPS or mixed-case local jurisdiction label into clean title case. */
export function titleCasePlace(raw: string): string {
  const cleaned = words(raw);
  const minor = new Set(['of', 'and', 'the', 'du', 'de', 'la']);
  return cleaned
    .split(' ')
    .map((token, idx) =>
      token
        .split('-')
        .map((part, pIdx) => {
          if (part === '') return '';
          const lower = part.toLowerCase();
          if (idx > 0 && pIdx === 0 && minor.has(lower)) return lower;
          if (/^[A-Za-z]'[A-Za-z]+$/u.test(part)) {
            const [a = '', b = ''] = part.split("'");
            return `${a.toUpperCase()}'${b.charAt(0).toUpperCase()}${b.slice(1).toLowerCase()}`;
          }
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
        .join('-'),
    )
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
}

/** Normalizes a person name from a county PDF (fixing ALL-CAPS, stripping honorifics/credentials). */
export function parseRosterPerson(raw: string): HolderName | null {
  let text = words(
    raw
      .replace(/[\u200B-\u200D\uFEFF]/gu, '')
      .replace(/[“"]\s*([^"”]+?)\s*[”"]/gu, '"$1"')
      .replace(/^\*+|\*+$/gu, '')
      .replace(/\s*\(\s*[RDINPU]\s*\)\s*$/iu, ''),
  );
  text = text.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 3 && CREDENTIAL_RE.test(text); i += 1) {
    text = text.replace(CREDENTIAL_RE, '').trim();
  }
  if (/^[A-Z][A-Z .'-]+$/u.test(text) && /[A-Z]{2}/u.test(text)) {
    text = text
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI)$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return titleCasePlace(part);
      })
      .join(' ');
  }
  text = text.replace(/,\s*$/u, '').trim();
  if (text === '' || BLOCKED_ROSTER_NAME_RE.test(text)) return null;
  const holder = holderName(text);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(text, holder)
  ) {
    return null;
  }
  return holder;
}

/** Streams a PDF through `ctx.fetcher.stream` in memory (`transientStream: true`) and extracts pages. */
export async function streamPdfPages(
  ctx: RunContext,
  opts: { readonly url: string; readonly state: string; readonly maxBytes: number },
): Promise<
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly pages: readonly (readonly PdfItem[])[];
    }
  | { readonly kind: 'error'; readonly failure: FetchFailure }
> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: opts.url,
      class: 'adapter',
      state: opts.state,
      maxBytes: opts.maxBytes,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return { kind: 'error', failure: failureOf(opts.url, streamed) };
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'error', failure: { kind: 'fetch_error', url: streamed.finalUrl } };
  }
  try {
    const pages = await pdfItems(Buffer.concat(chunks));
    return { kind: 'ok', finalUrl: streamed.finalUrl, pages };
  } catch {
    return { kind: 'error', failure: { kind: 'fetch_error', url: streamed.finalUrl } };
  }
}
