// City and Borough of Juneau, Alaska Mayor and Assembly Members from the official Juneau
// Assembly Members directory (`https://juneau.org/assembly/assembly-members`).
//
// Juneau elects a Mayor plus eight Assembly Members (two Areawide, three District 1, and three
// District 2) to three-year terms. Streams the HTML without caching because cards contain street
// addresses, phone numbers, and email links; reads ONLY section headings, member name headings,
// and printed term spans.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['ak-juneau-assembly'] as const;

export const AK_JUNEAU_ASSEMBLY_URL = 'https://juneau.org/assembly/assembly-members';

export const AK_JUNEAU_ASSEMBLY: DirectorySource = {
  key: 'ak-juneau-assembly',
  state: 'AK',
  name: 'City and Borough of Juneau Assembly Members',
  publisher: 'City and Borough of Juneau',
  url: AK_JUNEAU_ASSEMBLY_URL,
  hosts: ['juneau.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Sitting City and Borough of Juneau Mayor and Assembly Members (Areawide, District 1, District 2) with printed term dates streamed without caching from juneau.org; addresses, phone numbers, and emails are never retained.',
};

const JUNEAU_UNIT: DirectoryUnit = {
  state: 'AK',
  name: 'Juneau',
  kind: 'municipality',
  county: null,
};

const MAX_BYTES = 2_000_000;
const TERM_RE = /^Term:\s*(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{4})$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

type SectionKind =
  | { readonly officeTitle: 'Mayor'; readonly bodyName: null; readonly seat: null }
  | {
      readonly officeTitle: 'Assembly Member';
      readonly bodyName: 'Assembly';
      readonly seat: 'Areawide' | 'District 1' | 'District 2';
    };

function sectionOf(heading: string): SectionKind | 'stop' | null {
  if (/^Mayor$/iu.test(heading)) {
    return { officeTitle: 'Mayor', bodyName: null, seat: null };
  }
  if (/^Areawide\s+Assembly\s+Members$/iu.test(heading)) {
    return { officeTitle: 'Assembly Member', bodyName: 'Assembly', seat: 'Areawide' };
  }
  if (/^District\s+1\s+Assembly\s+Members$/iu.test(heading)) {
    return { officeTitle: 'Assembly Member', bodyName: 'Assembly', seat: 'District 1' };
  }
  if (/^District\s+2\s+Assembly\s+Members$/iu.test(heading)) {
    return { officeTitle: 'Assembly Member', bodyName: 'Assembly', seat: 'District 2' };
  }
  if (/^(?:Printable\s+Assemblymember|Assembly\s+Committee)/iu.test(heading)) {
    return 'stop';
  }
  return null;
}

/** Parses the City and Borough of Juneau Assembly Members HTML into DirectoryRows. */
export function parseJuneauAssembly(
  html: string,
  day: string,
  sourceUrl: string = AK_JUNEAU_ASSEMBLY_URL,
): DirectoryRead {
  const directory = AK_JUNEAU_ASSEMBLY.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const elements = $('h2, h3, b').toArray();
  if (elements.length === 0) return invalid;

  let currentSection: SectionKind | null = null;
  type PendingEntry = {
    readonly section: SectionKind;
    readonly rawName: string;
    termStart: string | null;
    termEnd: string | null;
    rawTerm: string | null;
  };
  const entries: PendingEntry[] = [];

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') continue;

    if (tag === 'h2') {
      const next = sectionOf(text);
      if (next === 'stop') {
        currentSection = null;
        continue;
      }
      if (next !== null) {
        currentSection = next;
      }
      continue;
    }

    if (currentSection === null) continue;

    if (tag === 'h3') {
      if (/^Biography$/iu.test(text)) continue;
      if (/^(?:Printable\s+Assemblymember|Assembly\s+Committee)/iu.test(text)) {
        currentSection = null;
        continue;
      }
      entries.push({
        section: currentSection,
        rawName: text,
        termStart: null,
        termEnd: null,
        rawTerm: null,
      });
      continue;
    }

    if (tag === 'b') {
      const termMatch = TERM_RE.exec(text);
      const last = entries.at(-1);
      if (termMatch?.[1] && termMatch[2] && termMatch[3] && termMatch[4] && last !== undefined) {
        last.termStart = `${termMatch[2]}-${termMatch[1]}`;
        last.termEnd = `${termMatch[4]}-${termMatch[3]}`;
        last.rawTerm = text;
      }
    }
  }

  if (entries.length === 0) return invalid;

  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let skipped = 0;

  for (const entry of entries) {
    if (NON_SITTING.test(entry.rawName)) {
      skipped += 1;
      continue;
    }
    const holder = holderName(entry.rawName);
    if (holder === null || hasUnsafeComma(entry.rawName, holder)) {
      skipped += 1;
      continue;
    }
    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const seatLabel = entry.section.seat ?? entry.section.officeTitle;
    const quoteParts = [seatLabel, holder.full, ...(entry.rawTerm !== null ? [entry.rawTerm] : [])];

    candidates.push(
      directoryRow({
        directory,
        unit: JUNEAU_UNIT,
        officeTitle: entry.section.officeTitle,
        bodyName: entry.section.bodyName,
        seat: entry.section.seat,
        holder,
        termStart: entry.termStart,
        termEnd: entry.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: day,
      }),
    );
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the Juneau Assembly Members page without caching so contact fields stay uncached. */
export async function readJuneauAssembly(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AK_JUNEAU_ASSEMBLY.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: AK_JUNEAU_ASSEMBLY_URL,
      class: 'adapter',
      state: 'AK',
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return readFailure(directory, failureOf(AK_JUNEAU_ASSEMBLY_URL, result));
  }
  if (result.finalUrl !== AK_JUNEAU_ASSEMBLY_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: AK_JUNEAU_ASSEMBLY_URL };
  }
  return parseJuneauAssembly(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
