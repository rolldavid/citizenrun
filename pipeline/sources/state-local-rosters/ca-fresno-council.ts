// Fresno sitting elected City Council Members from the City of Fresno's official City Council
// directory (`www.fresno.gov/citycouncil/`). Under the Fresno City Charter, voters elect seven
// Council Members from single-member Districts 1 through 7 to four-year terms.
//
// Reads only each `.cof-staff__body` card's member name heading and the title/district lines
// inside `.cof-staff__details`; phone (`P:`) and fax (`F:`) lines are dropped at parse.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-fresno-council'] as const;

export const CA_FRESNO_COUNCIL_URL = 'https://www.fresno.gov/citycouncil/';
export const CA_FRESNO_SEAT_COUNT = 7;

export const CA_FRESNO_COUNCIL: DirectorySource = {
  key: 'ca-fresno-council',
  state: 'CA',
  name: 'City of Fresno City Council Directory',
  publisher: 'City of Fresno',
  url: CA_FRESNO_COUNCIL_URL,
  hosts: ['www.fresno.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.fresno.gov/internet-policy/',
    sentence:
      'City of Fresno Internet Policy prohibits only unauthorized site modifications and states no restriction on reading or reusing published council member listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Fresno City Council directory listing all 7 sitting elected Council Members (Districts 1-7) and Council President role. Phone and fax numbers are discarded at parse.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_RE = /^District\s+([1-7])$/iu;
const LEADERSHIP_RE = /^(?:Council\s+)?(President|Vice\s+President)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|district|fresno)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Fresno City Council row to its exact canonical CA municipal template title. */
export function caFresnoCouncilTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Fresno' && unitName !== 'Fresno city') return null;
  if (role !== 'City Council Member' || seat === null) return null;
  if (!DISTRICT_RE.test(seat)) return null;
  return `Fresno City Council Member, ${seat}`;
}

/**
 * Parses the City of Fresno City Council HTML page into `DirectoryRow` entries for Districts 1-7.
 * Returns null if council cards are missing, duplicated, or do not match `expectedCount`.
 */
export function parseFresnoCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = CA_FRESNO_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.cof-staff__body').toArray();
  if (cards.length === 0) return null;

  const seenDistricts = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('h2.cof-staff__name').first().text());
    const detailsHtml = card.find('p.cof-staff__details').first().html() ?? '';
    if (rawName === '' || detailsHtml === '') continue;

    const lines = detailsHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '' && !/^[PF]:/iu.test(line));

    let districtNum: number | null = null;
    let leadershipRole: string | null = null;
    for (const line of lines) {
      const distMatch = DISTRICT_RE.exec(line);
      if (distMatch?.[1] !== undefined) {
        districtNum = Number(distMatch[1]);
        continue;
      }
      const roleMatch = LEADERSHIP_RE.exec(line);
      if (roleMatch?.[1] !== undefined) {
        leadershipRole = words(roleMatch[1]);
      }
    }

    if (districtNum === null) {
      unread.push(`${rawName} | ${lines.join(' / ')}`);
      continue;
    }
    if (seenDistricts.has(districtNum)) return null;
    seenDistricts.add(districtNum);

    const seat = `District ${String(districtNum)}`;
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const quoteParts = [rawName, ...(leadershipRole !== null ? [leadershipRole] : []), seat];
    rows.push(
      directoryRow({
        directory: CA_FRESNO_COUNCIL.key,
        unit: { state: 'CA', name: 'Fresno', kind: 'city', county: null },
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role: leadershipRole,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  if (seenDistricts.size === 0) return null;
  if (expectedCount !== null && seenDistricts.size !== expectedCount) return null;

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, '')) || 0;
    const nb = Number((b.seat ?? '').replace(/\D+/gu, '')) || 0;
    return na - nb;
  });
  return { rows, unread };
}

/** Reads the City of Fresno City Council directory through the fetcher. */
export async function readFresnoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_FRESNO_COUNCIL.key;
  const file = await fetchBody(ctx, CA_FRESNO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFresnoCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
