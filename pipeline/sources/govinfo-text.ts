// GovInfo bill text (PIPE-records-congress step 6; PIPE-version-match rule 5): the BILLS XML of a
// text version as plain text with block breaks, NFC, stored at `cache/text/<sha>.txt.gz`: the exact
// string a label request sends and grounding reads.
import type { CongressMeasureType } from '@citizenrun/shared/record';
import { load } from 'cheerio';
import { storeText } from '../crawlers/text-store.ts';
import type { RunContext } from '../lib/runner.ts';

/** An omnibus bill's XML passes the 20 MB page default. */
export const BILL_TEXT_MAX_BYTES = 50_000_000;

export function billTextUrl(
  congress: number,
  session: number,
  type: CongressMeasureType,
  number: number,
  code: string,
): string {
  const c = String(congress);
  return `https://www.govinfo.gov/bulkdata/BILLS/${c}/${String(session)}/${type}/BILLS-${c}${type}${String(number)}${code}.xml`;
}

/** 1 when the date's year is the Congress's first year (1789 + 2 × (congress − 1)), else 2. */
export function sessionOfDate(congress: number, date: string): 1 | 2 {
  return Number(date.slice(0, 4)) === 1789 + 2 * (congress - 1) ? 1 : 2;
}

export type BillText = {
  text: string;
  textSha256: string;
  divisions: readonly { heading: string; text: string }[];
  titleHeadings: number;
  url: string;
  /** The fetched XML's SHA-256: its object in `cache/raw/`. */
  rawSha256: string;
};

/** Elements before which a line break is written. */
const BLOCKS: ReadonlySet<string> = new Set([
  'division',
  'title',
  'subtitle',
  'part',
  'subpart',
  'chapter',
  'subchapter',
  'section',
  'subsection',
  'paragraph',
  'subparagraph',
  'clause',
  'subclause',
  'item',
  'subitem',
  'quoted-block',
  'official-title',
  'legis-body',
  'resolution-body',
  'preamble',
  'whereas',
  'toc',
  'toc-entry',
  'header',
  'text',
]);

/** The document's metadata block (Dublin Core): not the bill's text. */
const SKIPPED: ReadonlySet<string> = new Set(['metadata']);

type Line = { text: string; heading: 'division' | 'title' | null };

/** The parts of a parsed node this walk reads. */
type Element = {
  readonly type: string;
  readonly name: string;
  readonly children: readonly unknown[];
};
type TextNode = { readonly type: 'text'; readonly data: string };

function isElement(node: unknown): node is Element {
  if (typeof node !== 'object' || node === null) return false;
  const candidate = node as Partial<Element>;
  return (
    (candidate.type === 'tag' || candidate.type === 'script' || candidate.type === 'style') &&
    typeof candidate.name === 'string' &&
    Array.isArray(candidate.children)
  );
}

function isText(node: unknown): node is TextNode {
  if (typeof node !== 'object' || node === null) return false;
  const candidate = node as Partial<TextNode>;
  return candidate.type === 'text' && typeof candidate.data === 'string';
}

function isCdata(node: unknown): node is Element {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as Partial<Element>).type === 'cdata' &&
    Array.isArray((node as Partial<Element>).children)
  );
}

function nameOf(node: Element): string {
  return node.name.toLowerCase();
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ');
}

function textContent(node: unknown): string {
  if (isText(node)) {
    return node.data;
  }
  if (isElement(node) || isCdata(node)) {
    return node.children.map(textContent).join('');
  }
  return '';
}

function firstChild(node: Element, name: string): Element | null {
  for (const child of node.children) {
    if (isElement(child) && nameOf(child) === name) {
      return child;
    }
  }
  return null;
}

/**
 * Element text with block breaks, NFC (the spirit of PIPE-text-extract rule 1). A `division`'s
 * first line is `DIVISION <enum>—<header>` and a `title`'s `TITLE <enum>—<header>` (U+2014), so the heading
 * test reads the converted text the model also reads. `divisions` splits the text at each
 * division heading outside a quoted block; `titleHeadings` counts the title headings outside a
 * division and a quoted block.
 */
export function billXmlToText(xml: string): Omit<BillText, 'textSha256' | 'url' | 'rawSha256'> {
  const $ = load(xml, { xml: true });
  const lines: Line[] = [];
  let current = '';
  const flush = () => {
    const trimmed = current.trim();
    if (trimmed !== '') {
      lines.push({ text: trimmed, heading: null });
    }
    current = '';
  };

  const walk = (node: unknown, ancestors: readonly string[]): void => {
    if (isText(node) || isCdata(node)) {
      current += collapse(textContent(node));
      return;
    }
    if (!isElement(node)) {
      return;
    }
    const name = nameOf(node);
    if (SKIPPED.has(name)) {
      return;
    }
    const parent = ancestors.at(-1) ?? '';
    if (BLOCKS.has(name) && !(name === 'header' && parent === 'enum')) {
      flush();
    }
    const inner = [...ancestors, name];
    if (name === 'division' || name === 'title') {
      const enumNode = firstChild(node, 'enum');
      const headerNode = firstChild(node, 'header');
      if (enumNode !== null && headerNode !== null) {
        const label = name === 'division' ? 'DIVISION' : 'TITLE';
        const enumText = collapse(textContent(enumNode)).trim();
        const headerText = collapse(textContent(headerNode)).trim();
        const quoted = ancestors.includes('quoted-block');
        const counted = !quoted && (name === 'division' || !ancestors.includes('division'));
        lines.push({
          text: `${label} ${enumText}\u2014${headerText}`,
          heading: counted ? name : null,
        });
        for (const child of node.children) {
          if (child !== enumNode && child !== headerNode) {
            walk(child, inner);
          }
        }
        flush();
        return;
      }
    }
    for (const child of node.children) {
      walk(child, inner);
    }
  };

  for (const node of $.root().contents().toArray() as unknown[]) {
    walk(node, []);
  }
  flush();

  const normalized = lines
    .map((line) => ({ ...line, text: line.text.normalize('NFC') }))
    .filter((line) => line.text !== '');
  const text = normalized.map((line) => line.text).join('\n');
  const divisions: { heading: string; text: string }[] = [];
  let open: { heading: string; lines: string[] } | null = null;
  for (const line of normalized) {
    if (line.heading === 'division') {
      if (open !== null) {
        divisions.push({ heading: open.heading, text: open.lines.join('\n') });
      }
      open = { heading: line.text, lines: [line.text] };
    } else if (open !== null) {
      open.lines.push(line.text);
    }
  }
  if (open !== null) {
    divisions.push({ heading: open.heading, text: open.lines.join('\n') });
  }
  const titleHeadings = normalized.filter((line) => line.heading === 'title').length;
  return { text, divisions, titleHeadings };
}

/** A bill text the run could not read; it carries the HTTP status only. */
export class BillTextUnavailable extends Error {
  override readonly name = 'BillTextUnavailable';
  readonly status: number | null;

  constructor(status: number | null) {
    super(`bill text unavailable (status ${status === null ? 'none' : String(status)})`);
    this.status = status;
  }
}

/**
 * Fetches one text version (the body is a public record: the raw cache is its place). The
 * session folder is `session` when given, else the session of `versionDate`; a 404 there is
 * tried once in the other session's folder.
 */
export async function loadBillText(
  ctx: RunContext,
  p: {
    congress: number;
    type: CongressMeasureType;
    number: number;
    code: string;
    versionDate: string | null;
    session?: 1 | 2;
  },
): Promise<BillText> {
  const first: 1 | 2 =
    p.session ?? (p.versionDate === null ? 1 : sessionOfDate(p.congress, p.versionDate));
  let url = billTextUrl(p.congress, first, p.type, p.number, p.code);
  let result = await ctx.fetcher.fetch({ url, class: 'dataset', maxBytes: BILL_TEXT_MAX_BYTES });
  if (result.kind === 'error' && result.status === 404) {
    url = billTextUrl(p.congress, first === 1 ? 2 : 1, p.type, p.number, p.code);
    result = await ctx.fetcher.fetch({ url, class: 'dataset', maxBytes: BILL_TEXT_MAX_BYTES });
  }
  if (result.kind !== 'ok') {
    throw new BillTextUnavailable(
      result.kind === 'error' || result.kind === 'challenge' ? result.status : null,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new BillTextUnavailable(result.status);
  }
  if (!billXmlShape(bytes, p)) throw new BillTextUnavailable(result.status);
  const loaded = await cachedBillText(ctx, bytes, url, result.sha256);
  if (loaded.text.trim() === '') throw new BillTextUnavailable(result.status);
  return loaded;
}

/** Single-document reads and official BILLS archive members share the same text and provenance. */
export async function cachedBillText(
  ctx: RunContext,
  bytes: Uint8Array,
  url: string,
  rawSha256: string,
): Promise<BillText> {
  const converted = billXmlToText(Buffer.from(bytes).toString('utf8'));
  const sha = await storeText(ctx.bucket, converted.text);
  return { ...converted, textSha256: sha, url, rawSha256 };
}

/** Apply identical shape checks to individual files. A rejected zip member
 * must not become verified merely by requesting the same malformed XML again. */
export function billXmlShape(
  bytes: Uint8Array,
  request: { type: CongressMeasureType; code: string },
): boolean {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const prefix = raw.subarray(0, 32_768).toString('utf8');
  const root = /<([a-z][a-z0-9:-]*)(?:\s|>)/iu.exec(prefix)?.[1];
  const expected = request.type === 'hr' || request.type === 's' ? 'bill' : 'resolution';
  // GPO encodes engrossed House and Senate amendments as their own XML
  // document type. Accept that root only for a specifically selected EAH/EAS.
  const amendment = root === 'amendment-doc' && /^(?:eah|eas)$/u.test(request.code);
  if (root === undefined || (root !== expected && !amendment)) return false;
  if (
    !raw
      .subarray(-1024)
      .toString('utf8')
      .trimEnd()
      .endsWith('</' + root + '>')
  )
    return false;
  return true;
}
