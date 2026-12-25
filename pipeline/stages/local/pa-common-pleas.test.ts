import { describe, expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  PA_PLEAS,
  paPleasRows,
  paPleasMember,
  readPaPleas,
} from '../../sources/state-local-rosters/pa-common-pleas.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { paPleasSeats } from './pa-common-pleas.ts';

const today = '2026-12-21',
  at = today + 'T08:30:00.000Z',
  now = new Date(at);
const key = PA_PLEAS.key;
const table = (body: string) =>
  '<h1>Common Pleas Judges</h1><table><thead><tr><th>County</th><th>Name &amp; Address</th><th>Contact</th></tr></thead><tbody>' +
  body +
  '</tbody></table>';
const row = (area: string, label: string) =>
  '<tr><td>' +
  area +
  '</td><td><strong>' +
  label +
  '</strong><br>Ignore Another Name</td><td>ignore@example.org</td></tr>';
const sample = 'Honorable Avery Sample';
const site = table(row('Adams County 51', sample));
function judge(county = 'Adams', number = '51', label = sample) {
  const member = paPleasMember(county, number, label, today);
  const fact = member && directoryHolderOf(member);
  if (!fact) throw new Error('Bad fixture');
  return fact;
}
function fixture(rows = [judge()], number = '51', title = 'Adams County', seats = 4) {
  const properties = {
    office_type_id: 'trial-judge',
    jurisdiction_key: 'state:PA',
    district_key: 'county_union:PA:court-district-' + number,
    term_years: 10,
    body_size: seats,
    seats,
  };
  const o = office('pa-example', {
    ...properties,
    title: 'Judge of the Court of Common Pleas of ' + title,
  });
  const ref = officeRef(o.slug, {
    ...properties,
    template_key: 'common-pleas-court-' + number,
    schedule: 'pa_court_judicial',
    track_set: 'pa_court_cross_file',
  });
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  const read = {
    source: 'directories' as const,
    state: 'PA',
    read_at: at,
    read_on: today,
    payload,
  };
  return {
    o,
    ref,
    read,
    input: { read, now, refs: [ref], records: new Map([[o.slug, o]]), blocked: new Set<string>() },
  };
}

describe('Pennsylvania statewide Common Pleas register', () => {
  it('reads only the official judge heading and the matching county and district', () => {
    const html = table(
      row('Adams County 51', sample) +
        row('Adams County 51', 'President Judge Honorable Reese Example') +
        row(
          'Philadelphia County 01',
          'Court of Common Pleas - Criminal Division Honorable Alex Test',
        ) +
        row(
          'Philadelphia County 01',
          'Court of Common Pleas - Orphans’ Court Division Honorable Morgan "Mo" Sample, V',
        ),
    );
    const result = paPleasRows(html, today);
    expect(result?.rows.map((r) => r.holder?.full)).toEqual([
      'Avery Sample',
      'Reese Example',
      'Alex Test',
      'Morgan "Mo" Sample, V',
    ]);
    expect(JSON.stringify(result)).not.toMatch(/@|Ignore Another Name/);
    for (const label of [
      '(Vacant) Sample',
      'President Judge (Vacant) Sample',
      'Senior Judge ' + sample,
      'Former ' + sample,
      'Assigned ' + sample,
      'Acting Judge ' + sample,
      sample + ' (Retired)',
      'Honorable Taylor Elect',
      'Honorable Vacant Example',
      'Honorable A',
      'Honorable ignore@example.org',
    ])
      expect(paPleasMember('Adams', '51', label, today)).toBeNull();
    for (const area of ['Adams County', 'Adams County 52', 'Adams 51', 'Adams County 051'])
      expect(paPleasRows(table(row(area, sample)), today)?.rows).toEqual([]);
    for (const changed of [
      site.replace('Common Pleas', 'Municipal'),
      site.replace('County</th>', 'Location</th>'),
      site.replace('<strong>', '<strong hidden>'),
      site + site,
      site.replace('</table>', ''),
    ])
      expect(paPleasRows(changed, today)).toBeNull();
  });
  it('requires current verified provenance and a unique matching state judicial office', () => {
    const { o, ref, input, read } = fixture();
    const h = paPleasSeats(input);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({
      name: 'Avery Sample',
      officeKey: o.slug,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: { checked_at: at, source_url: PA_PLEAS.url },
    });
    const payload = read.payload;
    for (const changed of [
      { ...input, blocked: new Set([o.slug]) },
      { ...input, refs: [ref, ref] },
      { ...input, refs: [{ ...ref, term_years: 6 }] },
      { ...input, records: new Map([[o.slug, { ...o, title: 'Other Court' }]]) },
      { ...input, records: new Map([[o.slug, { ...o, seats: 3 }]]) },
      { ...input, now: new Date('2026-12-21T00:00:00Z') },
      { ...input, read: { ...read, payload: { ...payload, outcomes: { [key]: 'failed' } } } },
      { ...input, read: { ...read, payload: { ...payload, retained_checks: { [key]: at } } } },
    ])
      expect(paPleasSeats(changed)).toEqual([]);
    // Past day 7 and failed reads with retained_checks keep active judges with original checked_at.
    expect(paPleasSeats({ ...input, now: new Date('2026-12-29T00:00:00Z') })).toHaveLength(1);
    const carried = paPleasSeats({
      ...input,
      now: new Date('2026-12-29T12:00:00Z'),
      read: {
        ...read,
        read_at: '2026-12-29T06:00:00Z',
        payload: {
          ...payload,
          outcomes: { [key]: 'fetch_error' },
          attempted_at: { [key]: '2026-12-29T06:00:00Z' },
          retained_checks: { [key]: at },
        },
      },
    });
    expect(carried).toHaveLength(1);
    expect(carried.every((h) => h.carried === true && h.proof.checked_at === at)).toBe(true);
    for (const altered of [
      { quote: 'Unrelated' },
      { seat: '01' },
      { source_url: 'https://example.org/path' },
      { first: 'Other' },
      { name: 'Other Example' },
      { term_end: '2028' },
      { role: 'Senior Judge' },
    ])
      expect(paPleasSeats(fixture([{ ...judge(), ...altered }]).input)).toEqual([]);
  });
  it('separates the Philadelphia Municipal Court even though type and district coincide', () => {
    const { input, ref } = fixture([judge('Philadelphia', '01')], '1', 'Philadelphia County', 93);
    const municipal = {
      ...ref,
      template_key: 'philadelphia-municipal-court',
      term_years: 6,
      slug: 'pa-municipal',
    };
    expect(paPleasSeats({ ...input, refs: [municipal] })).toEqual([]);
    expect(paPleasSeats({ ...input, refs: [municipal, ref] })).toHaveLength(1);
  });
  it('coalesces two identical district judge headings across shared counties only', () => {
    const a = judge('Cameron', '59'),
      b = judge('Elk', '59');
    const shared = (rows: (typeof a)[]) =>
      paPleasSeats(fixture(rows, '59', 'the Fifty-ninth Judicial District', 1).input);
    const holdings = shared([a, b]);
    expect(holdings).toHaveLength(1);
    expect(shared([a, a])).toEqual([]);
    expect(shared([a, b, b])).toEqual([]);
    expect(shared([a, judge('Elk', '59', 'Honorable Avery J. Sample')])).toEqual([]);
    expect(shared([a, judge('Elk', '59', 'President Judge ' + sample)])).toEqual([]);
    expect(shared([a, judge('Elk', '59', 'Honorable Different Example')])).toEqual([]);
    expect(shared([a, judge()])).toEqual([]);
    const base = {
      people: [],
      officeholders: [],
      derived: [],
      holdings,
      seats: new Map([['pa-example', 1]]),
    };
    const first = mergeRosterHolders(base);
    expect(first.officeholders).toHaveLength(1);
    expect(
      mergeRosterHolders({ ...base, people: first.people, officeholders: first.officeholders })
        .counts['roster_new'],
    ).toBe(0);
  });
  it('honors an access refusal and never caches or follows another page', async () => {
    const { ctx } = harness({}, now);
    const read = await readPaPleas({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        stream(req) {
          expect(req.url).toBe(PA_PLEAS.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://example.org')).toBe(false);
          return Promise.resolve({ kind: 'challenge' as const, status: 403 });
        },
      },
    });
    expect(read.kind).toBe('refused');
  });
});
