// Palm Beach County, Florida Board of County Commissioners sitting members from the official
// Palm Beach County website (`https://discover.pbc.gov/countycommissioners/Pages/default.aspx`).
// Under the Palm Beach County Home Rule Charter, 7 County Commissioners are elected from single-
// member districts (Districts 1-7) to four-year terms, and the Board selects a Mayor and Vice
// Mayor from among its members.
//
// Reads only each commissioner's `<h4>` block (`District <n>`, name, optional `Mayor`/`Vice Mayor`
// role, and `Term ends MM/YYYY`). Phone numbers, fax numbers, and email links outside the `<h4>`
// heading are never parsed or retained.
import { load } from 'cheerio';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['fl-palmbeach-commission'] as const;

export const FL_PALMBEACH_COMMISSION_URL =
  'https://discover.pbc.gov/countycommissioners/Pages/default.aspx';

export const FL_PALMBEACH_COMMISSION: DirectorySource = {
  key: 'fl-palmbeach-commission',
  state: 'FL',
  name: 'Palm Beach County Board of County Commissioners Directory',
  publisher: 'Palm Beach County, Florida',
  url: FL_PALMBEACH_COMMISSION_URL,
  hosts: ['discover.pbc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://discover.pbc.gov/Pages/Web-Site-Disclaimer.aspx',
    sentence:
      'Palm Beach County website disclaimer states standard public-record and no-warranty notices with no restriction on automated reading or reuse of commissioner rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Official Palm Beach County page listing all 7 sitting County Commissioners (Districts 1-7), Mayor/Vice Mayor roles, and term end months; phone numbers and email links are never parsed.',
};

const PALMBEACH_UNIT: DirectoryUnit = {
  state: 'FL',
  name: 'Palm Beach County',
  kind: 'county',
  county: 'Palm Beach',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /^District\s+([1-7])$/iu;
const ROLE_RE = /^(Mayor|Vice\s+Mayor)$/iu;
const TERM_END_RE = /^Term\s+ends\s+(0?[1-9]|1[0-2])\/(20\d\d)$/iu;
const ELECTED_RE = /^(?:Re)?elected\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|commissioner|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Palm Beach County Board of County Commissioners `<h4>` blocks into `DirectoryRow` rows. */
export function parsePalmBeachCommission(
  html: string,
  day: string,
  sourceUrl: string = FL_PALMBEACH_COMMISSION_URL,
): DirectoryRead {
  const directory = FL_PALMBEACH_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const headings = $('h4').toArray();
  if (headings.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of headings) {
    const innerHtml = $(el).html() ?? '';
    const lines = innerHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '');
    if (lines.length < 2) continue;

    const distMatch = DISTRICT_RE.exec(lines[0] ?? '');
    if (distMatch === null || !distMatch[1]) continue;
    matched += 1;

    const seat = `District ${distMatch[1]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    const rawName = lines[1] ?? '';
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    let role: string | null = null;
    let termEnd: string | null = null;
    for (const line of lines.slice(2)) {
      if (ROLE_RE.test(line)) {
        role = line;
      } else {
        const termMatch = TERM_END_RE.exec(line);
        if (termMatch !== null && termMatch[1] && termMatch[2]) {
          termEnd = `${termMatch[2]}-${termMatch[1].padStart(2, '0')}`;
        } else if (ELECTED_RE.test(line)) {
          continue;
        }
      }
    }

    const quoteParts = [seat, holder.full];
    if (role !== null) quoteParts.push(role);
    if (termEnd !== null) quoteParts.push(`Term ends ${termEnd}`);

    candidates.push(
      directoryRow({
        directory,
        unit: PALMBEACH_UNIT,
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat,
        holder,
        role,
        termEnd,
        selection: 'elected',
        sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  candidates.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

export async function readPalmBeachCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_PALMBEACH_COMMISSION.key;
  const res = await fetchBody(ctx, FL_PALMBEACH_COMMISSION_URL, {
    class: 'adapter',
    state: 'FL',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parsePalmBeachCommission(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: FL_PALMBEACH_COMMISSION_URL };
  }
}
