// Florida Second Judicial Circuit (Franklin, Gadsden, Jefferson, Leon, Liberty, and Wakulla
// Counties) sitting elected Circuit Court Judges and County Court Judges from the official Second
// Judicial Circuit Judicial Directory (`2ndcircuit.leoncountyfl.gov/judges/directory.php`).
//
// Reads ONLY the `Last Name`, `First Name`, `Title`, and county courthouse indicator (for County
// Court Judges) from the directory table. Skips judicial assistants, street addresses, phone
// numbers, emails, magistrates, and senior/retired judges.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-2cir-judges'] as const;

export const FL_2CIR_URL = 'https://2ndcircuit.leoncountyfl.gov/judges/directory.php';

export const FL_2CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Second Judicial Circuit of Florida Judicial Directory',
  publisher: 'Second Judicial Circuit of Florida',
  url: FL_2CIR_URL,
  hosts: ['2ndcircuit.leoncountyfl.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://2ndcircuit.leoncountyfl.gov/privacy.php',
    sentence:
      'Public government website privacy policy states no restriction on automated reading or noncommercial civic reuse of official judicial rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-page official judicial directory covering sitting elected Circuit Judges (Judicial Circuit 2) and County Court Judges in Franklin, Gadsden, Jefferson, Leon, Liberty, and Wakulla Counties. Discards assistant names, addresses, phones, and emails at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const CITY_TO_COUNTY: readonly (readonly [RegExp, string])[] = [
  [/\b(?:Tallahassee|Leon County)\b/iu, 'Leon County'],
  [/\b(?:Quincy|Gadsden County)\b/iu, 'Gadsden County'],
  [/\b(?:Crawfordville|Wakulla County)\b/iu, 'Wakulla County'],
  [/\b(?:Apalachicola|Franklin County)\b/iu, 'Franklin County'],
  [/\b(?:Monticello|Jefferson County)\b/iu, 'Jefferson County'],
  [/\b(?:Bristol|Liberty County)\b/iu, 'Liberty County'],
];

function inferCountyFromCourthouse(text: string): string | null {
  for (const [re, county] of CITY_TO_COUNTY) {
    if (re.test(text)) return county;
  }
  return null;
}

/** Parses the Second Judicial Circuit Judicial Directory HTML table into `DirectoryRow` records. */
export function parseFl2CirHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const trEl of trs) {
    const tds = $(trEl).find('td').toArray();
    if (tds.length < 5) continue;

    const last = words($(tds[0]).text());
    const first = words($(tds[1]).text());
    const title = words($(tds[2]).text());
    const locationText = words($(tds[4]).text());

    if (last === '' || first === '' || title === '') continue;
    if (/^Last Name$/iu.test(last)) continue;
    if (isBlockedJudgeText(title) || isBlockedJudgeText(`${first} ${last}`)) continue;

    const isChief = /^Chief\s+Judge$/iu.test(title);
    const isCircuit = isChief || /^Circuit\s+Judge$/iu.test(title);
    const isCounty = /^County\s+(?:Court\s+)?Judge$/iu.test(title);
    if (!isCircuit && !isCounty) continue;

    const fullRaw = words(`${first} ${last}`)
      .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
      .replace(/,?\s+(II|III|IV|V|VI)\s*$/u, ', $1')
      .replace(/\s+,/gu, ',');
    const holder = parseJudgeName(fullRaw);
    if (holder === null) {
      unread.push(`${title} | ${fullRaw}`);
      continue;
    }

    let officeTitle: string;
    let bodyName: string;
    let unit: DirectoryRow['unit'];

    if (isCircuit) {
      officeTitle = 'Circuit Judge, Judicial Circuit 2';
      bodyName = 'Second Judicial Circuit Court of Florida';
      unit = { state: 'FL', name: 'Florida', kind: null, county: null };
    } else {
      const county = inferCountyFromCourthouse(locationText);
      if (county === null) {
        unread.push(`Unknown County | ${holder.full}`);
        continue;
      }
      officeTitle = `County Court Judge, ${county}`;
      bodyName = `${county} Court`;
      unit = { state: 'FL', name: county, kind: 'county', county: null };
    }

    const dedupKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const role = isChief ? 'Chief Judge' : null;
    rows.push(
      directoryRow({
        directory: FL_2CIR_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Second Judicial Circuit of Florida Judicial Directory. */
export async function readFl2CirJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? FL_2CIR_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (body.kind !== 'ok') {
    return readFailure(FL_2CIR_JUDGES.key, body);
  }

  const parsed = parseFl2CirHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: FL_2CIR_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: FL_2CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
