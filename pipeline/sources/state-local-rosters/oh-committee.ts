// Elected Officials > Central Committee Members. Read only the public officials form.
// Each county has its own outcome. No session, form state or raw report goes to the bucket.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryRead, DirectorySource, DirectoryRow, FetchFailure } from './types.ts';
import {
  words,
  cleanRows,
  holderName,
  directoryRow,
  countsOf,
  failureOf,
  readFailure,
} from './types.ts';
import { ohioCommitteeCounties } from './oh-committee-counties.ts';
import { formBody, parseCommittee } from './oh-committee-parser.ts';

function source(county: string, fips: string): DirectorySource & { county: string; fips: string } {
  const slug = county.toLowerCase().replace(/\s+/gu, '');
  const keySlug = county.toLowerCase().replace(/\s+/gu, '-');
  return {
    key: 'oh-' + keySlug + '-central-committee',
    state: 'OH',
    county,
    fips,
    publisher: county + ' County Board of Elections',
    name: 'Elected Officials, Central Committee Members',
    url: 'https://lookup.boe.ohio.gov/vtrapp/' + slug + '/cnm.aspx',
    hosts: ['lookup.boe.ohio.gov'],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-17' },
    fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection', 'asOf'],
    notes:
      'Current county central committee report. Require an exact, single-seat precinct. Omit all contact information. A title match makes no claim about boundary continuity.',
  };
}
export const ohioCommitteeSources = [...ohioCommitteeCounties].map(([fips, county]) =>
  source(county, fips),
);
type Source = (typeof ohioCommitteeSources)[number];
export function ohioCommitteeSource(key: string) {
  return ohioCommitteeSources.find((s) => s.key === key);
}
const parties = { democratic: 'Democratic', republican: 'Republican' };
function unitName(s: Source, p: keyof typeof parties) {
  return s.county + ' County ' + parties[p] + ' Party';
}
const role = 'County Central Committee Member, Precinct ';
function seatTitle(precinct: string) {
  return role + precinct;
}
export function ohioCommitteeTitle(unit: string, title: string) {
  return title.startsWith(role) && title.length > role.length ? unit + ' ' + title : null;
}
type KeyRow = {
  unit_name: string;
  unit_kind: string | null;
  office_title: string | null;
  seat: string | null;
  read_on: string;
  as_of?: string | undefined;
  term_start?: string | null | undefined;
  source_url: string;
  term_end: string | null;
  directory: string;
};
export function ohioCommitteeUnit(
  s: Source,
  row: KeyRow,
  units: readonly Pick<BJurisdiction, 'name' | 'state' | 'kind' | 'source_key'>[],
  today: string,
) {
  if (
    row.directory !== s.key ||
    row.source_url !== s.url ||
    row.unit_kind !== null ||
    !row.seat ||
    row.office_title !== seatTitle(row.seat) ||
    !row.term_end ||
    !/^\d{4}-\d\d-\d\d$/u.test(row.term_end) ||
    row.term_end <= today ||
    !row.as_of ||
    row.as_of > row.read_on ||
    !(Date.parse(today) - Date.parse(row.as_of) <= 7 * 86400000) ||
    (row.term_start != null && row.term_start > row.as_of) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86400000)
  )
    return null;
  const party = (['democratic', 'republican'] as const).find(
    (p) => unitName(s, p) === row.unit_name,
  );
  if (!party) return null;
  const key = 'party:OH:' + s.fips + ':' + party;
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'OH' && u.source_key === key && u.name === row.unit_name,
  );
  return found.length === 1 ? key : null;
}

async function screen(
  ctx: RunContext,
  s: Source,
  form?: string,
): Promise<{ kind: 'ok'; html: string } | FetchFailure> {
  const { url } = s;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      transientStream: true,
      state: 'OH',
      maxBytes: 8000000,
      followRedirect: () => false,
      ...(form === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(form),
          }),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.finalUrl !== url || result.aborted || result.status !== 200)
    return { kind: 'fetch_error', url };
  const html = new TextDecoder().decode(Buffer.concat(chunks));
  const $ = load(html);
  const title = words($('title').text()).replace(/\s*,\s*Ohio,?$/u, '');
  if (
    title !== 'Elected Officials - ' + s.county ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', url, status: 200 };
  return { kind: 'ok', html };
}

export function committeeRead(
  s: Source,
  day: string,
  report: ReturnType<typeof parseCommittee>,
): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  if (
    !report.asOf ||
    report.asOf > day ||
    !(Date.parse(day) - Date.parse(report.asOf) <= 7 * 86400000) ||
    !report.counts.cards
  )
    return invalid;
  const candidates: DirectoryRow[] = [];
  for (const r of report.rows) {
    const holder = holderName(r.name);
    if (
      !holder ||
      !r.precinct ||
      !r.quote ||
      r.termEnd <= day ||
      (r.termStart !== null && r.termStart > day)
    )
      continue;
    candidates.push(
      directoryRow({
        directory,
        unit: { state: 'OH', kind: null, name: unitName(s, r.party), county: s.county + ' County' },
        holder,
        seat: r.precinct,
        officeTitle: seatTitle(r.precinct),
        party: parties[r.party],
        // An appointee may have joined a term already in progress.
        selection: r.appointed ? 'appointed' : null,
        termStart: r.appointed ? null : r.termStart,
        termEnd: r.termEnd,
        sourceUrl: url,
        quote: r.quote,
        readOn: day,
        asOf: report.asOf,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length && report.counts.cards !== report.counts.vacant) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(
      rows,
      2,
      droppedContact,
      report.counts.cards - rows.length - report.counts.vacant,
    ),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readOhioCommittee(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ohioCommitteeSources.includes(s)) return { kind: 'not_found', directory, url };
  const first = await screen(ctx, s);
  if (first.kind !== 'ok') return readFailure(directory, first);
  const form = formBody(first.html);
  if (!form) return { kind: 'format', directory, url };
  const result = await screen(ctx, s, form);
  if (result.kind !== 'ok') return readFailure(directory, result);
  return committeeRead(s, ctx.today, parseCommittee(result.html, ctx.today, s.fips));
}
