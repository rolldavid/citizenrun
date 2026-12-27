import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  readWvCourts,
  wvIndex,
  wvCourtRows,
  wvPages,
  WV_COURTS,
} from '../../sources/state-local-rosters/wv-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { wvSeats } from './wv-courts.ts';

const today = '2026-12-21',
  at = today + 'T12:00:00.000Z',
  now = new Date(at);
const key = WV_COURTS.key;
const group = {
  id: 'court-circuit-1',
  name: 'First Judicial Circuit',
  counties: ['54009'],
};
const unit = jurisdiction('census:990109', {
  kind: 'county',
  state: 'WV',
  name: 'Brooke County',
  census_active: true,
});
const circuit = office('wv-example-circuit', {
  office_type_id: 'trial-judge',
  title: 'Judge of the Circuit Court, First Judicial Circuit',
  jurisdiction_key: 'state:WV',
  district_key: 'county_union:WV:court-circuit-1',
  seats: 2,
  term_years: 8,
  partisan: false,
});
const bench = office('wv-example-county', {
  office_type_id: 'trial-judge',
  title: 'Brooke County Magistrate',
  jurisdiction_key: unit.source_key,
  district_key: 'tiger:county:54009',
  seats: 2,
  term_years: 4,
  partisan: false,
});
const ref = officeRef(circuit.slug, {
  template_key: 'circuit-judge-1',
  office_type_id: 'trial-judge',
  schedule: 'wv_court_circuit',
  track_set: 'wv_court_nonpartisan',
  district_key: circuit.district_key,
  jurisdiction_key: circuit.jurisdiction_key,
  seats: 2,
  template_seats: 2,
  term_years: 8,
  partisan: false,
});
const mag = officeRef(bench.slug, {
  ...ref,
  slug: bench.slug,
  template_key: 'magistrate-brooke',
  schedule: 'wv_court_magistrate',
  district_key: bench.district_key,
  jurisdiction_key: bench.jurisdiction_key,
  jurisdiction_kind: 'county',
  county_geoid: '54009',
  term_years: 4,
});
const card = (heading: string, names: string[]) =>
  '<div class="accordion-item"><h2>' +
  heading +
  '</h2>' +
  names.map((n) => '<p><strong>' + n + '</strong><br/>ignore@example.org</p>').join('') +
  '</div>';
const sample = (county = 'Brooke') =>
  '<main><div><h3>' +
  county +
  ' COUNTY</h3><p><strong>First Judicial Circuit</strong></p><p><strong>First Family Court Circuit</strong></p></div>' +
  card('Circuit Court', ['Judge Casey Sample', 'Judge Sky Example', 'Jordan Other, Clerk']) +
  card('Family Court', ['Judge Taylor Fixture']) +
  card('Magistrate Court', [
    'Magistrate Avery Example',
    'Magistrate Reese Test',
    'Alex Other, Clerk',
  ]) +
  card('Probation', ['Judge Outside Court']) +
  '</main>';
function parse(html = sample(), county = 'Brooke') {
  const page = wvPages.find((p) => p.county === county);
  if (!page) throw Error('fixture');
  return (
    wvCourtRows(html, page, today)
      ?.map(directoryHolderOf)
      .filter((x) => !!x) ?? []
  );
}
function fixture(rows = parse()) {
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  const read = {
    source: 'directories' as const,
    state: 'WV',
    read_at: at,
    read_on: today,
    payload,
  };
  return {
    now,
    read,
    blocked: new Set<string>(),
    areas: [group],
    units: [unit],
    refs: [ref, mag],
    records: new Map([
      [circuit.slug, circuit],
      [bench.slug, bench],
    ]),
  };
}
describe('West Virginia judiciary county directory', () => {
  it('requires the official map to link all 55 pages and stops on refusal', async () => {
    const menu =
      '<main>' + wvPages.map((p) => '<a href="' + p.url + '">County</a>').join('') + '</main>';
    expect(wvIndex(menu)).toBe(true);
    expect(wvIndex(menu.replace('brooke_county', 'other_county'))).toBe(false);
    const { ctx } = harness({}, now);
    const result = await readWvCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        stream(req) {
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test')).toBe(false);
          return Promise.resolve({ kind: 'challenge' as const, status: 403 });
        },
      },
    });
    expect(result.kind).toBe('refused');
  });
  it('reads explicit office headings only, dropping an odd or invalid row instead of the whole court', () => {
    const rows = parse();
    expect(rows).toHaveLength(5);
    expect(JSON.stringify(rows)).not.toMatch(/@|Clerk|Outside|Probation/);
    expect(parse(sample('Hancock'))).toHaveLength(0);
    const changed = [
      'Judge Acting Example',
      'Judge Sample Vacancy',
      'Judge Sky Example',
      'Judge Alex Deputy, Clerk',
      'Judge test@example.org',
    ];
    for (const label of changed) {
      const parsed = parse(sample().replace('Judge Casey Sample', label)).filter(
        (r) => r.body_name === 'Circuit Court',
      );
      expect(parsed.map((r) => r.name)).toEqual(['Sky Example']);
      expect(JSON.stringify(parsed)).not.toContain('@');
    }
    expect(
      parse(sample().replace('Judge Casey Sample', 'Judge Casey Sample, V')).find(
        (r) => r.body_name === 'Circuit Court' && r.suffix === 'v',
      )?.name,
    ).toBe('Casey Sample, V');
    expect(
      parse(sample().replace('Judge Casey Sample', 'Judge Casey Sample,III')).find(
        (r) => r.body_name === 'Circuit Court' && r.suffix === 'iii',
      )?.name,
    ).toBe('Casey Sample, III');
    expect(
      parse(sample().replace('Judge Casey Sample', 'Judge Casey "Cal" Sample')).find(
        (r) => r.body_name === 'Circuit Court' && r.name === 'Casey "Cal" Sample',
      )?.name,
    ).toBe('Casey "Cal" Sample');
  });
  it('keeps Wood County magistrates when the accordion repeats or contains one odd name', () => {
    const woodPage = wvPages.find((p) => p.county === 'Wood');
    if (!woodPage) throw Error('missing Wood page');
    const woodUnit = jurisdiction('census:990154', {
      kind: 'county',
      state: 'WV',
      name: 'Wood County',
      census_active: true,
    });
    const woodBench = office('wv-wood-magistrate', {
      office_type_id: 'trial-judge',
      title: 'Wood County Magistrate',
      jurisdiction_key: woodUnit.source_key,
      district_key: 'tiger:county:' + woodPage.fips,
      seats: 5,
      term_years: 4,
      partisan: false,
    });
    const woodMagRef = officeRef(woodBench.slug, {
      ...mag,
      slug: woodBench.slug,
      template_key: 'magistrate-wood',
      district_key: woodBench.district_key,
      jurisdiction_key: woodBench.jurisdiction_key,
      county_geoid: woodPage.fips,
      seats: 5,
      template_seats: 5,
    });
    const magBlock = card('Magistrate Court', [
      'Magistrate Avery Example',
      'Magistrate Jordan "Jo" Sample',
      'Magistrate Reese Test, Jr.',
      'Magistrate VACANT',
      'Magistrate Odd 123 Entry',
      'Magistrate Morgan Fixture',
      'Alex Other, Clerk',
    ]);
    const woodHtml = '<main><div><h3>WOOD COUNTY</h3></div>' + magBlock + magBlock + '</main>';
    const rows = parse(woodHtml, 'Wood');
    expect(rows.map((r) => r.name)).toEqual([
      'Avery Example',
      'Jordan "Jo" Sample',
      'Reese Test, Jr.',
      'Morgan Fixture',
    ]);
    const woodInput = {
      ...fixture(rows),
      areas: [],
      units: [woodUnit],
      refs: [woodMagRef],
      records: new Map([[woodBench.slug, woodBench]]),
    };
    const seated = wvSeats(woodInput);
    expect(seated.map((h) => h.name)).toEqual([
      'Avery Example',
      'Jordan "Jo" Sample',
      'Reese Test, Jr.',
      'Morgan Fixture',
    ]);
    // Conflicting duplicate court accordions still fail closed.
    const conflictingWood =
      '<main><div><h3>WOOD COUNTY</h3></div>' +
      magBlock +
      card('Magistrate Court', ['Magistrate Different Person']) +
      '</main>';
    expect(parse(conflictingWood, 'Wood')).toEqual([]);
  });
  it('requires the district number, circuit membership and exact county office', () => {
    const input = fixture();
    const h = wvSeats(input);
    expect(h).toHaveLength(4);
    expect(
      h.every((x) => x.proof.checked_at === at && x.termEnd === null && x.since === null),
    ).toBe(true);
    expect(wvSeats({ ...input, areas: [{ ...group, counties: ['54069'] }] })).toHaveLength(2);
    expect(
      wvSeats({ ...input, areas: [{ ...group, name: 'Fifth Judicial Circuit' }] }),
    ).toHaveLength(2);
    expect(wvSeats({ ...input, refs: [{ ...mag, county_geoid: '54069' }] })).toEqual([]);
    expect(wvSeats({ ...input, refs: [ref, ref] })).toEqual([]);
    expect(wvSeats({ ...input, blocked: new Set([bench.slug, circuit.slug]) })).toEqual([]);
    // Past day 7 stays preserved within the active period; failed read without retained_checks fails closed.
    expect(wvSeats({ ...input, now: new Date('2026-12-29T00:00:00.000Z') })).toHaveLength(4);
    expect(
      wvSeats({
        ...input,
        read: { ...input.read, payload: { ...input.read.payload, outcomes: { [key]: 'failed' } } },
      }),
    ).toEqual([]);
  });
  it('does not combine conflicting or partial circuit lists, even when each member can be named', () => {
    const duplicate = parse(sample('Ohio'), 'Ohio');
    const rows = parse();
    const both = (batch: typeof rows) => ({
      ...fixture(batch),
      areas: [{ ...group, counties: ['54009', '54069'] }],
    });
    const h = wvSeats(both([...rows, ...duplicate]));
    expect(h).toHaveLength(4);
    const base = {
      people: [],
      officeholders: [],
      derived: [],
      holdings: h,
      seats: new Map([
        [bench.slug, 2],
        [circuit.slug, 2],
      ]),
    };
    const once = mergeRosterHolders(base);
    expect(once.officeholders).toHaveLength(4);
    expect(
      mergeRosterHolders({ ...base, people: once.people, officeholders: once.officeholders })
        .counts['roster_new'],
    ).toBe(0);
    const different = parse(sample('Ohio').replace('Casey Sample', 'Casey B. Sample'), 'Ohio');
    for (const bad of [
      rows,
      [...rows, ...different],
      [...rows, ...duplicate.slice(0, 1)],
      rows.slice(1),
      rows.map((r) => (r.name === 'Casey Sample' ? { ...r, quote: 'unrelated' } : r)),
    ])
      expect(wvSeats(both(bad)).map((h) => h.officeKey)).toEqual([bench.slug, bench.slug]);
  });
});
