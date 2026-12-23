// District of Columbia Democratic State Committee Officers and Ward Chairs from the DC Democratic
// Party's official leadership page (`https://www.dcdemocraticparty.org/whoweare`). Under D.C.
// Code § 1-1001.01, members of the District of Columbia Democratic State Committee are elected on
// the primary ballot.
//
// Reads only each Wix repeater card's title (`<h4>`) and member name (`<p>`); all `mailto:` email
// button links are completely discarded at parse time.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['dc-democratic-state-committee'] as const;

export const DC_DEM_STATE_COMMITTEE_URL = 'https://www.dcdemocraticparty.org/whoweare';
export const DC_DEM_MIN_LEADERS = 10;

export const DC_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: 'dc-democratic-state-committee',
  state: 'DC',
  name: 'DC Democratic State Committee Officers and Ward Leadership',
  publisher: 'DC Democratic Party',
  url: DC_DEM_STATE_COMMITTEE_URL,
  hosts: ['www.dcdemocraticparty.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Official DC Democratic Party roster listing sitting DC Democratic State Committee officers and all 8 Ward Chairs. Discards all mailto links at parse time.',
};

const MAX_BYTES = 2_000_000;
const WARD_CHAIR_RE = /^WARD\s+([1-8])\s+CHAIR(?:\s*,\s*(.+))?$/iu;
const OFFICER_TITLES: Readonly<Record<string, string>> = {
  chair: 'Chair',
  'vice chair': 'Vice Chair',
  treasurer: 'Treasurer',
  'recording secretary': 'Recording Secretary',
  'corresponding secretary': 'Corresponding Secretary',
};
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|pending|none|tbd|open|office|committee|chair|email)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the DC Democratic Party Who We Are page into sitting DC Democratic State Committee
 * officer and Ward 1-8 chair `DirectoryRow` entries.
 */
export function parseDcDemCommitteeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = DC_DEM_MIN_LEADERS,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const elements = $('h4, p').toArray();
  if (elements.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let pending: { readonly seat: string; readonly role: string } | null = null;

  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (text === '') continue;

    if (tag === 'h4') {
      const wardMatch = WARD_CHAIR_RE.exec(text);
      if (wardMatch?.[1] !== undefined) {
        pending = { seat: `Ward ${wardMatch[1]}`, role: `Ward ${wardMatch[1]} Chair` };
      } else {
        const officerRole = OFFICER_TITLES[text.toLowerCase()];
        pending = officerRole !== undefined ? { seat: 'At-Large', role: officerRole } : null;
      }
      continue;
    }

    if (tag === 'p' && pending !== null) {
      const { seat, role } = pending;
      pending = null;
      const rawName = text;
      if (BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`${role} | ${rawName}`);
        continue;
      }
      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${role} | ${rawName}`);
        continue;
      }
      const dedupeKey = `${role}|${holder.full}`.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: DC_DEMOCRATIC_STATE_COMMITTEE.key,
          unit: { state: 'DC', name: 'District of Columbia', kind: 'city', county: null },
          officeTitle: 'DC Democratic State Committee Member',
          bodyName: 'DC Democratic State Committee',
          seat,
          holder,
          role,
          party: 'Democratic',
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${role} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the DC Democratic State Committee officers and ward leadership roster. */
export async function readDcDemocraticStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DC_DEMOCRATIC_STATE_COMMITTEE.key;
  const file = await fetchBody(ctx, DC_DEM_STATE_COMMITTEE_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseDcDemCommitteeHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
