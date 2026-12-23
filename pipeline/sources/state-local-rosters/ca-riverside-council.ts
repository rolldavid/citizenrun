// Riverside, California sitting elected City Council Members from the City of Riverside official
// City Council directory (`https://riversideca.gov/council`). Under the Riverside City Charter,
// 7 City Council Members are elected by ward (`Ward 1` through `Ward 7`).
//
// Reads only `.rcc-council-item` ward cards (`Ward 1` through `Ward 7`) with `.rcc-council-name`
// and `.rcc-council-role`. The page prints the Mayor by surname only (`Mayor <Surname>`), so the
// Mayor card is intentionally omitted unless a full name is printed. Zero contact data is read.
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

export const SOURCE_IDS = ['ca-riverside-council'] as const;

export const CA_RIVERSIDE_COUNCIL_URL = 'https://riversideca.gov/council';

export const CA_RIVERSIDE_COUNCIL: DirectorySource = {
  key: 'ca-riverside-council',
  state: 'CA',
  name: 'City of Riverside City Council Directory',
  publisher: 'City of Riverside',
  url: CA_RIVERSIDE_COUNCIL_URL,
  hosts: ['riversideca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://riversideca.gov/website-disclaimer-limit-liability',
    sentence:
      'City of Riverside website disclaimer is a standard limitation of liability notice with no restriction on automated reading or reuse of council rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Riverside City Council page listing all 7 sitting Ward Councilmembers (Wards 1-7); omits surname-only Mayor cards and retains zero contact data.',
};

const RIVERSIDE_UNIT: DirectoryUnit = {
  state: 'CA',
  name: 'Riverside',
  kind: 'city',
  county: 'Riverside',
};

const MAX_BYTES = 1_500_000;
const WARD_RE = /^Ward\s+([1-7])$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|councilmember|ward)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses City of Riverside `.rcc-council-item` ward cards into `DirectoryRow` records. */
export function parseRiversideCouncil(
  html: string,
  day: string,
  sourceUrl: string = CA_RIVERSIDE_COUNCIL_URL,
): DirectoryRead {
  const directory = CA_RIVERSIDE_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const items = $('li.rcc-council-item').toArray();
  if (items.length === 0) return invalid;

  const seenWards = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of items) {
    const rawName = words($(el).find('.rcc-council-name').first().text());
    const rawRole = words($(el).find('.rcc-council-role').first().text());
    const wardMatch = WARD_RE.exec(rawRole);
    if (wardMatch === null || !wardMatch[1]) continue;
    matched += 1;

    const seat = `Ward ${wardMatch[1]}`;
    if (seenWards.has(seat)) return invalid;
    seenWards.add(seat);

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

    candidates.push(
      directoryRow({
        directory,
        unit: RIVERSIDE_UNIT,
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} — ${seat}`,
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

export async function readRiversideCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_RIVERSIDE_COUNCIL.key;
  const res = await fetchBody(ctx, CA_RIVERSIDE_COUNCIL_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseRiversideCouncil(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: CA_RIVERSIDE_COUNCIL_URL };
  }
}
