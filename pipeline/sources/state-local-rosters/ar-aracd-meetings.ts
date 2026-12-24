// Arkansas Conservation Districts regular board meeting schedules from the Arkansas Association of
// Conservation Districts statewide schedule table
// (`https://aracd.org/events/districtmeetings.htm`).
//
// Reads only the District, Meeting Date, and Time columns so street addresses and venue locations
// are never retained.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ar-aracd-meetings'] as const;

export const AR_ARACD_MEETINGS_URL = 'https://aracd.org/events/districtmeetings.htm';

export const AR_ARACD_MEETINGS: DirectorySource = {
  key: 'ar-aracd-meetings',
  state: 'AR',
  name: 'Arkansas Conservation Districts Meeting Schedule',
  publisher: 'Arkansas Association of Conservation Districts',
  url: AR_ARACD_MEETINGS_URL,
  hosts: ['aracd.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['bodyName', 'meetingSchedule'],
  notes:
    'Single-page statewide table of Arkansas Conservation Districts regular monthly board meeting days and times; omits office locations and street venues so zero contact or address data is retained.',
};

const MAX_BYTES = 500_000;
const PLACEHOLDER_RE = /^(?:n\/a|none|tba|tbd|varies|call|as\s+needed|-+|–+)$/iu;

function normalizeDistrictName(raw: string): {
  readonly name: string;
  readonly county: string | null;
} {
  const cleaned = words(raw).replace(/\bMisissippi\b/giu, 'Mississippi');
  const withoutSuffix = cleaned.replace(/\s+Conservation\s+District$/iu, '');
  const countyMatch = /^(.+?)\s+County$/iu.exec(withoutSuffix);
  const name = /\bConservation\s+District$/iu.test(cleaned)
    ? cleaned
    : `${withoutSuffix} Conservation District`;
  return {
    name,
    county: countyMatch?.[1] ? words(countyMatch[1]) : null,
  };
}

/** Parses the ARACD Conservation Districts Meeting Schedule HTML table into DirectoryRows. */
export function parseArArcdMeetings(
  html: string,
  day: string,
  sourceUrl: string = AR_ARACD_MEETINGS_URL,
): DirectoryRead {
  const directory = AR_ARACD_MEETINGS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  let scheduleTable: ReturnType<typeof $> | null = null;
  for (const tableEl of $('table').toArray()) {
    const headerRow = $(tableEl)
      .find('tr')
      .toArray()
      .find((tr) => {
        const cells = $(tr)
          .children('td, th')
          .map((_, cell) => words($(cell).text()).toLowerCase())
          .get();
        return (
          cells.length >= 4 &&
          cells[0] === 'district' &&
          cells.some((c) => c.includes('meeting date'))
        );
      });
    if (headerRow !== undefined) {
      scheduleTable = $(tableEl);
      break;
    }
  }
  if (scheduleTable === null) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let skipped = 0;

  for (const tr of scheduleTable.find('tr').toArray()) {
    const cells = $(tr)
      .children('td, th')
      .map((_, cell) => words($(cell).text()))
      .get();
    if (cells.length < 4) continue;
    const rawDistrict = cells[0] ?? '';
    const meetingDate = cells[2] ?? '';
    const meetingTime = cells[3] ?? '';

    if (
      rawDistrict === '' ||
      /^district$/iu.test(rawDistrict) ||
      /^conservation\s+districts\s+meeting\s+schedule/iu.test(rawDistrict)
    ) {
      continue;
    }

    if (
      meetingDate === '' ||
      PLACEHOLDER_RE.test(meetingDate) ||
      (meetingTime !== '' && PLACEHOLDER_RE.test(meetingTime))
    ) {
      skipped += 1;
      continue;
    }

    const { name, county } = normalizeDistrictName(rawDistrict);
    const dedupeKey = name.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const meetingSchedule = meetingTime !== '' ? `${meetingDate} at ${meetingTime}` : meetingDate;

    candidates.push(
      directoryRow({
        directory,
        unit: {
          state: 'AR',
          name,
          kind: 'special_district',
          county,
        },
        bodyName: 'Board of Directors',
        meetingSchedule,
        sourceUrl,
        quote: `${rawDistrict} | ${meetingDate}${meetingTime !== '' ? ` | ${meetingTime}` : ''}`,
        readOn: day,
      }),
    );
  }

  if (candidates.length === 0) return invalid;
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

/** Reads the Arkansas Conservation Districts meeting schedule page through the fetcher. */
export async function readArArcdMeetings(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AR_ARACD_MEETINGS.key;
  const res = await fetchBody(ctx, AR_ARACD_MEETINGS_URL, {
    class: 'adapter',
    state: 'AR',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    const html = new TextDecoder('utf-8').decode(res.bytes);
    return parseArArcdMeetings(html, ctx.today, res.finalUrl);
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }
}
