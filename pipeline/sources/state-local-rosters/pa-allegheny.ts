// Read the structured rows of the public Committee Directory in memory.
// No script execution, members portal, contact fields or candidate results.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ALLEGHENY_2026, alleghenyReviewActive } from '../../stages/expand/pa-allegheny.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRow, DirectoryRead, DirectorySource } from './types.ts';

const directory = 'pa-allegheny-democratic-committee';
const url = 'https://www.alleghenydems.com/committee-directory';
export const ALLEGHENY_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'PA',
  name: 'Committee Directory',
  publisher: 'Allegheny County Democratic Committee',
  url,
  hosts: ['www.alleghenydems.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-20' },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf'],
  notes:
    'Use the dated public precinct directory only. Exclude officers, vacancies and ambiguous pairs. The Last changed stamp is for the roster as a whole.',
};
const position = z.int().min(0).max(99).nullable();
const seatSchema = z.strictObject({
  committeeSlug: z.string().min(1),
  committeeName: z.string().min(1),
  ward: position,
  district: position,
  seatLabel: z.string().nullable(),
  fullName: z.string().nullable(),
  office: z.string().nullable(),
  vacant: z.boolean(),
});
type Seat = z.infer<typeof seatSchema>;
const prefix = 'self.__next_f.push(';
function seatsIn(scripts: readonly string[]) {
  const found: unknown[] = [];
  const collect = (value: unknown, depth: number): void => {
    if (depth > 40 || !value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'rows') found.push(child);
      else collect(child, depth + 1);
    }
  };
  for (const text of scripts) {
    if (!text.includes('committeeSlug')) continue;
    if (!text.startsWith(prefix) || !text.endsWith(')')) return null;
    try {
      const data: unknown = JSON.parse(text.slice(prefix.length, -1));
      if (!Array.isArray(data) || data[0] !== 1 || typeof data[1] !== 'string') return null;
      const body = data[1].trim();
      if (!/^[a-f0-9]+:\[/u.test(body)) return null;
      collect(JSON.parse(body.slice(body.indexOf(':') + 1)), 0);
    } catch {
      return null;
    }
  }
  if (found.length !== 1) return null;
  const parsed = z.array(seatSchema).min(1).max(4000).safeParse(found[0]);
  return parsed.success ? parsed.data : null;
}

// Pittsburgh repeats its ward in the committee name. Never drop an
// unrelated number, infer a missing district, or expand a municipal alias.
function labelOf(name: string, ward: number, district: number) {
  if (!/^[A-Za-z0-9.' -]{1,60}$/u.test(name) || name !== words(name)) return null;
  if (name.startsWith('Pittsburgh Ward ')) {
    if (!ward || name !== 'Pittsburgh Ward ' + String(ward)) return null;
    name = 'Pittsburgh';
  }
  if (/\b(?:Ward|District)\b|\d/iu.test(name)) return null;
  return (
    name.toUpperCase() +
    (ward ? ' WARD ' + String(ward).padStart(2, '0') : '') +
    (district ? ' DISTRICT ' + String(district).padStart(2, '0') : '')
  );
}

// Keep the publisher's committee name and both numbered fields in proof.
export function alleghenyMember(
  committee: string,
  ward: number,
  district: number,
  name: string,
  readOn: string,
  asOf: string,
) {
  const holder = holderName(name),
    seat = labelOf(committee, ward, district);
  if (
    !holder ||
    !seat ||
    holder.full !== name ||
    !nameKey(holder.first, holder.last) ||
    /\b(?:vacant|vacancy|unfilled|unknown|pending|resigned|withdrawn|candidate|committee|officer|chair|secretary|treasurer)\b/iu.test(
      name,
    ) ||
    asOf < '2026-12-20' ||
    asOf > readOn ||
    readOn >= ALLEGHENY_2026.recheckOn
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { name: ALLEGHENY_2026.unit, state: 'PA', kind: null, county: null },
    officeTitle: 'Committee Member',
    seat,
    holder,
    party: 'democratic',
    readOn,
    asOf,
    sourceUrl: url,
    quote: [
      'Allegheny County Democratic Committee',
      'Committee Directory',
      'Last changed',
      asOf,
      committee,
      String(ward),
      String(district),
      name,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function readAlleghenyPage(html: string, today: string, now: Date): DirectoryRow[] | null {
  const $ = load(html),
    time = $('main time[datetime]'),
    stamp = time.attr('datetime');
  if (
    !alleghenyReviewActive(today, now) ||
    $('title').text() !== 'Committee Directory | Allegheny County Democratic Committee' ||
    words($('main h1').text()) !== 'Committee Directory' ||
    time.length !== 1 ||
    !words(time.parent().text()).startsWith('Last changed ') ||
    !stamp ||
    !z.iso.datetime().safeParse(stamp).success ||
    Date.parse(stamp) < Date.parse('2026-12-20T16:00:17.275Z') ||
    Date.parse(stamp) > now.getTime()
  )
    return null;
  const seats = seatsIn(
    $('script')
      .toArray()
      .map((s) => $(s).text()),
  );
  if (!seats) return null;
  const groups = new Map<string, Seat[]>(),
    names = new Map<string, number>();
  for (const s of seats) {
    if (s.vacant !== (s.fullName === null)) return null;
    const full = s.fullName === null ? null : words(s.fullName);
    const holder = full && holderName(full);
    const key = holder && nameKey(holder.first, holder.last);
    if (key) names.set(key, (names.get(key) ?? 0) + 1);
    if (s.ward === null || s.district === null) {
      if (s.ward !== null || s.district !== null || !s.office) return null;
      continue;
    }
    const label = labelOf(s.committeeName, s.ward, s.district);
    if (!label) continue;
    const group = groups.get(label) ?? [];
    group.push(s);
    groups.set(label, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (
      group.length !== 2 ||
      !first ||
      group.some(
        (s) =>
          s.office !== null ||
          s.seatLabel !== null ||
          s.committeeSlug !== first.committeeSlug ||
          s.committeeName !== first.committeeName,
      )
    )
      continue;
    const batch = group
      .filter((s) => !s.vacant)
      .map((s) => {
        if (!s.fullName || s.ward === null || s.district === null) return null;
        const row = alleghenyMember(
          s.committeeName,
          s.ward,
          s.district,
          words(s.fullName),
          today,
          stamp.slice(0, 10),
        );
        const key = row?.holder && nameKey(row.holder.first, row.holder.last);
        return key && names.get(key) === 1 ? row : null;
      });
    if (batch.every((row) => row !== null)) rows.push(...batch);
  }
  return rows.length ? rows : null;
}
export async function readAlleghenyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!alleghenyReviewActive(ctx.today, ctx.now)) return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 900000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const rows = readAlleghenyPage(Buffer.concat(chunks).toString('utf8'), ctx.today, ctx.now);
  if (!rows) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
