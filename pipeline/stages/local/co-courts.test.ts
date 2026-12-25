import { describe, it, expect } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  CO_COURTS,
  coCourtRows,
  coPages,
  coIndex,
  readCoCourts,
} from '../../sources/state-local-rosters/co-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { coSeats } from './co-courts.ts';

const day = '2026-12-21',
  now = new Date(day + 'T12:00:00Z'),
  key = CO_COURTS.key;
const district = {
  id: 'court-judicial-district-1',
  name: 'First Judicial District',
  counties: ['08047', '08059'],
};
const county = { id: 'court-county-08047', name: 'Gilpin County', counties: ['08047'] };
function model(
  area: typeof district,
  template: string,
  title: string,
  seats: number,
  years: number,
) {
  const o = office(template, {
    title,
    office_type_id: 'trial-judge',
    district_key: 'county_union:CO:' + area.id,
    jurisdiction_key: 'state:CO',
    seats,
    term_years: years,
    partisan: false,
  });
  const ref = officeRef(o.slug, {
    template_key: template,
    schedule: 'co_court_retention',
    track_set: 'co_court_retention',
    office_type_id: o.office_type_id,
    district_key: o.district_key,
    jurisdiction_key: o.jurisdiction_key,
    seats,
    template_seats: seats,
    term_years: years,
    partisan: false,
  });
  return { o, ref };
}
const d = model(
  district,
  'district-court-judge-1',
  'Judge of the District Court, First Judicial District',
  2,
  6,
);
const c = model(
  county,
  'county-court-judge-gilpin',
  'Judge of the County Court, Gilpin County',
  1,
  4,
);

function card(county: string, title: string, name: string) {
  return (
    '<article class="node--type-contact"><h3><span class="field--name-title">' +
    name +
    '</span></h3><div class="field--name-field-contact-title">' +
    title +
    '</div><div class="field--name-field-district"><div class="field__item">1st Judicial District</div></div><div class="field--name-field-county"><div class="field__item">' +
    county +
    ' County</div></div><div>ignored@example.org</div></article>'
  );
}
function sample(county = 'Gilpin') {
  return (
    '<main><h2>' +
    county +
    ' County Judges and Staff</h2>' +
    card(county, 'District Court Chief Judge', 'Morgan Example') +
    (county === 'Gilpin'
      ? card(county, 'County Court Judge', 'Alex Test')
      : card(county, 'District Court Judge, Water Judge', 'Taylor Sample')) +
    card(county, 'Magistrate', 'Sam Unrelated') +
    '</main>'
  );
}
function parse(name = 'Gilpin', html = sample(name), today = day) {
  const p = coPages.find((q) => q.county === name);
  if (!p) throw Error('fixture');
  return (
    coCourtRows(html, p, today)
      ?.map(directoryHolderOf)
      .filter((v) => !!v) ?? []
  );
}
function fixture(rows = [...parse(), ...parse('Jefferson')], today = day) {
  const at = today + 'T12:00:00.000Z';
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    now: new Date(at),
    read: { state: 'CO', source: 'directories' as const, read_at: at, read_on: today, payload },
    blocked: new Set<string>(),
    areas: [district, county],
    refs: [d.ref, c.ref],
    records: new Map([
      [c.o.slug, c.o],
      [d.o.slug, d.o],
    ]),
  };
}

describe('Colorado county and district judge directories', () => {
  it('verifies all 64 public trial court paths and stops a refused run at its index', async () => {
    const menu =
      '<main>' + coPages.map((p) => '<a href="' + p.base + '">Court</a>').join('') + '</main>';
    expect(new Set(coPages.map((p) => p.url)).size).toBe(64);
    expect(coIndex(menu)).toBe(true);
    expect(coIndex(menu.replace('gilpin-county', 'other-county'))).toBe(false);
    const { ctx } = harness({}, now);
    const read = await readCoCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        stream(req) {
          expect(req.url).toBe(CO_COURTS.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test')).toBe(false);
          return Promise.resolve({ kind: 'challenge' as const, status: 403 });
        },
      },
    });
    expect(read.kind).toBe('refused');
  });
  it('matches the reviewed Clear Creek heading while requiring the full county field', () => {
    const source = coPages.find((p) => p.county === 'Clear Creek');
    expect(source?.url).toBe(
      'https://www.coloradojudicial.gov/courts/trial-courts/clear-creek-county/clear-creek-judges-and-staff',
    );
    const html = sample('Clear Creek')
      .replace('Clear Creek County Judges and Staff', 'Clear Creek Judges and Staff')
      .replaceAll('1st Judicial District', '5th Judicial District');
    expect(parse('Clear Creek', html)).toHaveLength(2);
    expect(
      parse('Clear Creek', html.replaceAll('Clear Creek County</div>', 'Other County</div>')),
    ).toEqual([]);
  });
  it('keeps only court facts on complete pages with explicit titles, district and county', () => {
    const rows = parse();
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/@|Unrelated|Magistrate/);
    expect(parse('Gilpin', sample('Jefferson'))).toEqual([]);
    expect(parse('Gilpin', sample().slice(0, -7))).toEqual([]);
    for (const bad of [
      'Judge',
      'Acting District Court Judge',
      'District Court Judge Elect',
      'District Court Magistrate',
      'District Court Judge, retired',
    ])
      expect(
        parse('Gilpin', sample().replace('District Court Chief Judge', bad)).map((v) => v.name),
      ).toEqual(['Alex Test']);
    for (const bad of ['Morgan Vacant', 'Morgan Elect', 'ignored@example.org'])
      expect(parse('Gilpin', sample().replace('Morgan Example', bad))).toHaveLength(1);
    expect(
      parse('Gilpin', sample().replace('1st Judicial District', '2nd Judicial District')),
    ).toHaveLength(1);
    expect(
      parse('Gilpin', sample().replace('Gilpin County</div>', 'Jefferson County</div>')),
    ).toHaveLength(1);
    expect(
      parse('Gilpin', sample().replace('Morgan Example', 'Morgan "Mo" Example, V')).map(
        (r) => r.name,
      ),
    ).toEqual(['Morgan "Mo" Example, V', 'Alex Test']);
  });
  it('merges repeated district judges only once with original source and no inferred dates', () => {
    const input = fixture(),
      holdings = coSeats(input);
    expect(holdings).toHaveLength(3);
    expect(
      holdings.every((h) => h.proof.checked_at === now.toISOString() && !h.since && !h.termEnd),
    ).toBe(true);
    const args = {
      people: [],
      officeholders: [],
      derived: [],
      holdings,
      seats: new Map([
        [d.o.slug, 2],
        [c.o.slug, 1],
      ]),
    };
    const once = mergeRosterHolders(args);
    expect(once.officeholders).toHaveLength(3);
    expect(
      mergeRosterHolders({ ...args, people: once.people, officeholders: once.officeholders })
        .counts['roster_new'],
    ).toBe(0);
  });
  it('isolates conflicting names, missing counties, excess seats and tampered stored evidence', () => {
    const both = fixture(),
      rows = both.read.payload.rows;
    const rest = parse('Jefferson');
    for (const bad of [
      parse(),
      [...parse(), ...rest, ...rest],
      [
        ...parse(),
        ...parse('Jefferson', sample('Jefferson').replace('Morgan Example', 'Morgan Q. Example')),
      ],
      [
        ...parse(),
        ...parse('Jefferson', sample('Jefferson').replace('Morgan Example', 'Jordan Other')),
      ],
      ...['source_url', 'seat', 'quote', 'office_title'].map((k) =>
        rows.map((r) =>
          r.name === 'Taylor Sample'
            ? { ...r, [k]: k === 'source_url' ? 'https://other.example/' : 'different' }
            : r,
        ),
      ),
    ])
      expect(coSeats(fixture(bad)).map((v) => v.officeKey)).toEqual([c.o.slug]);
    expect(
      coSeats({ ...both, areas: [county, { ...district, counties: ['08047'] }] }),
    ).toHaveLength(1);
    expect(coSeats({ ...both, refs: [d.ref, d.ref] })).toEqual([]);
    expect(coSeats({ ...both, refs: [{ ...c.ref, template_seats: 2 }] })).toEqual([]);
    expect(
      coSeats({ ...both, records: new Map([[d.o.slug, { ...d.o, title: 'Judge of Probate' }]]) }),
    ).toEqual([]);
  });
  it('respects pending holders, vacancies, failed or stale reads and January turnover', () => {
    const input = fixture();
    expect(coSeats({ ...input, blocked: new Set([c.o.slug, d.o.slug]) })).toEqual([]);
    // Past day 7 before January 12 turnover stays preserved; failed read with retained_checks carries forward.
    expect(coSeats({ ...input, now: new Date('2026-12-29T00:00:00Z') }).length).toBeGreaterThan(0);
    expect(
      coSeats({
        ...input,
        read: { ...input.read, payload: { ...input.read.payload, outcomes: { [key]: 'failed' } } },
      }),
    ).toEqual([]);
    const carried = coSeats({
      ...input,
      now: new Date('2026-12-29T12:00:00Z'),
      read: {
        ...input.read,
        read_at: '2026-12-29T06:00:00Z',
        payload: {
          ...input.read.payload,
          outcomes: { [key]: 'fetch_error' },
          attempted_at: { [key]: '2026-12-29T06:00:00Z' },
          retained_checks: { [key]: input.read.read_at },
        },
      },
    });
    expect(carried.length).toBeGreaterThan(0);
    expect(
      carried.every((h) => h.carried === true && h.proof.checked_at === input.read.read_at),
    ).toBe(true);
    const then = '2027-01-10';
    const prior = fixture(parse('Gilpin', sample(), then), then);
    expect(coSeats(prior)).toHaveLength(1);
    expect(coSeats({ ...prior, now: new Date('2027-01-13T00:00:00Z') })).toEqual([]);
  });
});
