import { Readable } from 'node:stream';
import { BResultSchema, nameKey, type BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  KY_COURTS,
  KY_COURTS_MIN_ENTRIES,
  kyCourtRows,
  kyDistrictHoldStatus,
  kyMasterListRows,
  kyPages,
  kyPosition,
  readKyCourts,
  type KyPage,
} from '../../sources/state-local-rosters/ky-courts.ts';
import { directoryHolderOf, mergeRosterHolders } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { kyCourtSeats } from './ky-courts.ts';

const day = '2026-12-21',
  at = day + 'T14:00:00.000Z',
  now = new Date(at);
const { key } = KY_COURTS;

function resultRow(officeKey: string, extra: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${officeKey}:${extra.election_date ?? '2026-11-03'}:${extra.kind ?? 'general'}`,
    office_key: officeKey,
    election_key: null,
    election_date: '2026-11-03',
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    contested: true,
    candidates: [],
    certified: true,
    source_url: 'https://elect.ky.gov/results/2020-2029/Pages/2026.aspx',
    checked_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  });
}

function page(code: string) {
  const p = kyPages.find((p) => p.fips === code);
  if (!p) throw new Error('Missing fixture county');
  return p;
}
const one = page('21001'),
  two = page('21045');

function card(full: string, position: string, body: string, title = 'Judge') {
  return (
    '<div class="card"><div class="media"><div class="media-body"><h3>' +
    full +
    '</h3>' +
    (body ? '<h4>' + title + '<span class="court-name">' + body + '</span></h4>' : '') +
    '<p>' +
    position +
    '</p></div></div></div>'
  );
}
const judge = card(
  'Robin Example',
  '29th Judicial Circuit<br> Division 1',
  'Circuit Court',
  'Chief Circuit Judge',
);
const family = card('Alex Sample', '29th Judicial Circuit<br> Division 2', 'Family Court');
const district = card('Sky Fiction', '29th Judicial District', 'District Court');
const clerk = card('Jamie Fixture', 'Circuit Court Clerk', '');

function html(p: KyPage, items = judge + family + district + clerk) {
  return (
    '<h1>' + p.label + '</h1><div class="card-row">' + items + '</div><p>unrelated@example.org</p>'
  );
}

type MasterEntrySpec = {
  readonly first?: string;
  readonly middle?: string;
  readonly last?: string;
  readonly suffix?: string;
  readonly modified?: string;
  readonly circuit?: number;
  readonly circuitDiv?: number;
  readonly circuitTitle?: string;
  readonly family?: number;
  readonly familyDiv?: number;
  readonly familyTitle?: string;
  readonly district?: number;
  readonly districtDiv?: number;
  readonly districtTitle?: string;
  readonly clerk?: boolean;
  readonly supremeDistrict?: number;
  readonly appealsDistrict?: number;
  readonly counties?: readonly string[];
  readonly street?: string;
  readonly phone?: string;
};

function masterEntryXml(spec: MasterEntrySpec): string {
  const inlineCounties =
    spec.counties && spec.counties.length > 0
      ? '<link rel="http://schemas.microsoft.com/ado/2007/08/dataservices/related/Counties_x0020_Served" title="Counties_x0020_Served" href="Items(1)/Counties_x0020_Served"><m:inline><feed>' +
        spec.counties
          .map(
            (c) =>
              `<entry><content type="application/xml"><m:properties><d:Title>${c}</d:Title></m:properties></content></entry>`,
          )
          .join('') +
        '</feed></m:inline></link>'
      : '';
  const prop = (name: string, val: string | number | undefined) =>
    val === undefined ? '' : `<d:${name}>${String(val)}</d:${name}>`;
  return (
    '<entry>' +
    inlineCounties +
    '<content type="application/xml"><m:properties>' +
    prop('FirstName', spec.first) +
    prop('MiddleName', spec.middle) +
    prop('Last_x0020_Name', spec.last) +
    prop('Suffix', spec.suffix) +
    prop('Modified', spec.modified ?? '2025-01-30T18:07:03Z') +
    prop('Circuit_x0020_Court_x0020_Circui', spec.circuit) +
    prop('Circuit_x0020_Court_x0020_Divisi', spec.circuitDiv) +
    prop('Circuit_x0020_Court_x0020_Job_x0', spec.circuitTitle) +
    prop('Family_x0020_Court_x0020_Circuit', spec.family) +
    prop('Family_x0020_Court_x0020_Divisio', spec.familyDiv) +
    prop('Family_x0020_Court_x0020_Title', spec.familyTitle) +
    prop('District_x0020_Court_x0020_Distr', spec.district) +
    prop('District_x0020_Court_x0020_Divis', spec.districtDiv) +
    prop('District_x0020_Court_x0020_Title', spec.districtTitle) +
    prop('Circuit_x0020_Court_x0020_Clerk_', spec.clerk ? 'Circuit Court Clerk' : undefined) +
    prop('District', spec.supremeDistrict) +
    prop('Appellate_x0020_District', spec.appealsDistrict) +
    prop('Street', spec.street) +
    prop('Phone', spec.phone) +
    '</m:properties></content></entry>'
  );
}

function masterFeedXml(entries: readonly MasterEntrySpec[]): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<feed xmlns="http://www.w3.org/2005/Atom" ' +
    'xmlns:d="http://schemas.microsoft.com/ado/2007/08/dataservices" ' +
    'xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">' +
    entries.map(masterEntryXml).join('') +
    '</feed>'
  );
}

const unit = jurisdiction('census:980001', {
  kind: 'county',
  state: 'KY',
  census_active: true,
  name: one.county,
});
const areas = ['Circuit', 'District'].map((t) => ({
  id: 'court-' + t.toLowerCase() + '-29',
  name: 'Twenty-ninth Judicial ' + t,
  counties: [one.fips, two.fips],
}));
const positions = ['circuit', 'district', 'clerk'].map((t, i) => {
  const c = t === 'clerk',
    seats = i === 0 ? 2 : 1;
  const a = areas[i];
  const o = office('ky-test-' + t, {
    office_type_id: c ? 'county-row-other' : 'trial-judge',
    jurisdiction_key: c ? unit.source_key : 'state:KY',
    district_key: a ? 'county_union:KY:' + a.id : 'tiger:county:' + one.fips,
    partisan: c,
    seats,
    body_size: seats,
    term_years: c ? 6 : i === 0 ? 8 : 4,
    title: a
      ? (i === 0 ? 'Circuit' : 'District') + ' Judge, ' + a.name
      : one.county + ' Circuit Court Clerk',
  });
  const r = officeRef(o.slug, {
    office_type_id: o.office_type_id,
    jurisdiction_kind: c ? 'county' : 'state',
    jurisdiction_key: o.jurisdiction_key,
    template_key: c ? 'circuit-court-clerk' : t + '-judge-' + t + '-29',
    district_key: o.district_key,
    county_geoid: c ? one.fips : null,
    seats,
    template_seats: seats,
    body_size: seats,
    term_years: o.term_years,
    partisan: c,
    track_set: c ? 'ky_county_partisan' : 'ky_court_judicial',
    schedule: c ? 'ky_county_partisan' : 'ky_court_' + t,
  });
  return { o, r };
});
const refs = positions.map((p) => p.r),
  records = new Map(positions.map(({ o }) => [o.slug, o]));

function legacyFixture(b = judge + family + district) {
  const source = [
    ...(kyCourtRows(html(one), one, day) ?? []),
    ...(kyCourtRows(html(two, b), two, day) ?? []),
  ];
  const rows = source.map(directoryHolderOf).filter((r) => r !== null);
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    read: { state: 'KY', source: 'directories' as const, read_at: at, read_on: day, payload },
    now,
    areas,
    units: [unit],
    refs,
    records,
    blocked: new Set<string>(),
  };
}

describe('Kentucky Court of Justice Judges Master List', () => {
  it('reads the single SharePoint Atom XML feed in one GET, drops contact fields, and alarms under 390 entries', async () => {
    const { ctx } = harness({}, now);
    // Build a realistic 400-entry feed matching the live master list: 57*3 circuit/family +
    // 59*2 district + 20 clerks (309 valid rows) + 21 appellate + 70 vacant = 400 entries.
    const specs: MasterEntrySpec[] = [];
    for (let i = 1; i <= 57; i += 1) {
      specs.push({
        first: 'Robin',
        last: `Circuit${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        circuit: i,
        circuitDiv: 1,
        circuitTitle: 'Chief Circuit Judge',
        street: '100 Main St',
        phone: '502-555-0100',
      });
      specs.push({
        first: 'Alex',
        last: `Family${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        family: i,
        familyDiv: 2,
        familyTitle: 'Judge',
      });
      specs.push({
        first: 'Casey',
        last: `Second${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        circuit: i,
        circuitDiv: 3,
        circuitTitle: 'Judge',
      });
    }
    for (let i = 1; i <= 59; i += 1) {
      specs.push({
        first: 'Sky',
        last: `District${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        district: i,
        districtDiv: 1,
        districtTitle: 'Chief Regional District Judge',
      });
      specs.push({
        first: 'Morgan',
        last: `DistTwo${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`,
        district: i,
        districtDiv: 2,
        districtTitle: 'Vice-Chief Regional District Judge',
      });
    }
    const sampleClerks = [
      'Adair',
      'Allen',
      'Anderson',
      'Ballard',
      'Barren',
      'Bath',
      'Bell',
      'Boone',
      'Bourbon',
      'Boyd',
      'Boyle',
      'Bracken',
      'Breathitt',
      'Bullitt',
      'Butler',
      'Caldwell',
      'Calloway',
      'Fayette',
      'Jefferson',
      'LaRue',
    ];
    for (const c of sampleClerks) {
      specs.push({
        first: 'Jamie',
        last: `${c}Clerk`,
        clerk: true,
        counties: [c],
      });
    }
    // Pad remaining entries to >= 390 with appellate + vacant rows.
    for (let i = 1; i <= 7; i += 1) {
      specs.push({
        first: 'Justice',
        last: `App${String.fromCharCode(64 + i)}`,
        supremeDistrict: i,
      });
    }
    for (let i = 1; i <= 14; i += 1) {
      specs.push({ first: 'Judge', last: `Coa${String.fromCharCode(64 + i)}`, appealsDistrict: i });
    }
    for (let i = 1; i <= 70; i += 1) {
      specs.push({
        first: 'Vacant',
        last: '',
        district: 30,
        districtDiv: 15,
        districtTitle: 'Judge',
      });
    }
    expect(specs.length).toBeGreaterThanOrEqual(KY_COURTS_MIN_ENTRIES);

    const xml = masterFeedXml(specs);
    const calls: string[] = [];
    const okResult = await readKyCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          calls.push(req.url);
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://other.test/')).toBe(false);
          const bytes = Buffer.from(xml);
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/atom+xml',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(calls).toEqual([KY_COURTS.url]);
    expect(okResult.kind).toBe('ok');
    if (okResult.kind !== 'ok') throw new Error('expected ok');
    expect(okResult.rows).toHaveLength(57 * 3 + 59 * 2 + sampleClerks.length);
    expect(JSON.stringify(okResult.rows)).not.toMatch(/100 Main St|502-555-0100|Vacant/);

    // Under 390 entries returns format so roster retention keeps the last good list.
    const shortXml = masterFeedXml(specs.slice(0, 389));
    const shortResult = await readKyCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          const bytes = Buffer.from(shortXml);
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/atom+xml',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(shortResult.kind).toBe('format');

    // Challenge returns refused without caching.
    const challenged = await readKyCourts({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        stream() {
          return Promise.resolve({ kind: 'challenge' as const, status: 403 });
        },
      },
    });
    expect(challenged.kind).toBe('refused');
  });

  it('places Fayette (22nd), Jefferson (30th) dual Circuit+Family benches, Circuit 15 blank+Div 2, vacancies, quoted nicknames, and consolidated clerks', () => {
    const lexUnit = jurisdiction('census:165831', {
      kind: 'city',
      state: 'KY',
      census_active: true,
      name: 'Lexington-Fayette urban county',
    });
    const louUnit = jurisdiction('census:165866', {
      kind: 'city',
      state: 'KY',
      census_active: true,
      name: 'Louisville/Jefferson County metro government',
    });
    const testAreas = [
      {
        id: 'court-circuit-15',
        name: 'Fifteenth Judicial Circuit',
        counties: ['21041', '21081', '21187'],
      },
      { id: 'court-circuit-22', name: 'Twenty-second Judicial Circuit', counties: ['21067'] },
      { id: 'court-circuit-30', name: 'Thirtieth Judicial Circuit', counties: ['21111'] },
      { id: 'court-circuit-31', name: 'Thirty-first Judicial Circuit', counties: ['21071'] },
      { id: 'court-district-30', name: 'Thirtieth Judicial District', counties: ['21111'] },
    ];
    const makeJudgePair = (
      kind: 'circuit' | 'district',
      num: number,
      name: string,
      seats: number,
    ) => {
      const id = `court-${kind}-${String(num)}`;
      const slug = `ky-${kind}-${String(num)}`;
      const o = office(slug, {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:KY',
        district_key: `county_union:KY:${id}`,
        partisan: false,
        seats,
        body_size: seats,
        term_years: kind === 'circuit' ? 8 : 4,
        title: `${kind === 'circuit' ? 'Circuit' : 'District'} Judge, ${name}`,
      });
      const r = officeRef(slug, {
        office_type_id: 'trial-judge',
        jurisdiction_kind: 'state',
        jurisdiction_key: 'state:KY',
        template_key: `${kind}-judge-${kind}-${String(num)}`,
        district_key: o.district_key,
        county_geoid: null,
        seats,
        template_seats: seats,
        body_size: seats,
        term_years: o.term_years,
        partisan: false,
        track_set: 'ky_court_judicial',
        schedule: `ky_court_${kind}`,
      });
      return { o, r };
    };
    const makeConsolidatedClerk = (
      slug: string,
      templateKey: string,
      title: string,
      u: typeof lexUnit,
      districtKey: string,
    ) => {
      const o = office(slug, {
        office_type_id: 'county-row-other',
        jurisdiction_key: u.source_key,
        district_key: districtKey,
        partisan: true,
        seats: 1,
        body_size: 1,
        term_years: 6,
        title,
      });
      const r = officeRef(slug, {
        office_type_id: 'county-row-other',
        jurisdiction_kind: 'city',
        jurisdiction_key: u.source_key,
        template_key: templateKey,
        district_key: districtKey,
        county_geoid: null,
        seats: 1,
        template_seats: 1,
        body_size: 1,
        term_years: 6,
        partisan: true,
        track_set: 'ky_county_partisan',
        schedule: 'ky_county_partisan',
      });
      return { o, r };
    };

    const pairs = [
      makeJudgePair('circuit', 15, 'Fifteenth Judicial Circuit', 2),
      makeJudgePair('circuit', 22, 'Twenty-second Judicial Circuit', 3),
      makeJudgePair('circuit', 30, 'Thirtieth Judicial Circuit', 4),
      makeJudgePair('circuit', 31, 'Thirty-first Judicial Circuit', 2),
      makeJudgePair('district', 30, 'Thirtieth Judicial District', 3),
      makeConsolidatedClerk(
        'ky-fayette-clerk',
        'fayette-circuit-court-clerk',
        'Fayette County Circuit Court Clerk',
        lexUnit,
        'tiger:place:2146027',
      ),
      makeConsolidatedClerk(
        'ky-jefferson-clerk',
        'jefferson-circuit-court-clerk',
        'Jefferson County Circuit Court Clerk',
        louUnit,
        'tiger:place:2148006',
      ),
    ];

    const feedEntries: MasterEntrySpec[] = [
      // Circuit 15: blank division Circuit Judge + Division 2 Family Judge (with quoted nickname)
      {
        first: 'Jordan',
        middle: '"Jay"',
        last: 'Carroll',
        circuit: 15,
        circuitTitle: 'Chief Circuit Judge',
      },
      {
        first: 'Taylor',
        middle: 'A. "Tay"',
        last: 'Grant',
        suffix: 'V',
        family: 15,
        familyDiv: 2,
        familyTitle: 'Judge',
      },
      // Circuit 22 (Fayette): 2 named + 1 Vacant out of 3 seats -> places the 2 named judges!
      {
        first: 'Morgan',
        middle: 'Lee "Mo"',
        last: 'Fayette Jr.',
        circuit: 22,
        circuitDiv: 1,
        circuitTitle: 'Judge',
      },
      { first: 'Quinn', last: 'Lexington', family: 22, familyDiv: 2, familyTitle: 'Chief Judge' },
      { first: 'Vacant', last: '', circuit: 22, circuitDiv: 3, circuitTitle: 'Judge' },
      // Circuit 30 (Jefferson): Circuit Div 1 & 2 AND Family Div 1 & 2 -> 4 distinct seats!
      {
        first: 'Avery',
        last: 'JeffOne',
        circuit: 30,
        circuitDiv: 1,
        circuitTitle: 'Chief Circuit Judge',
      },
      { first: 'Blake', last: 'JeffTwo', circuit: 30, circuitDiv: 2, circuitTitle: 'Judge' },
      { first: 'Casey', last: 'FamOne', family: 30, familyDiv: 1, familyTitle: 'Judge' },
      { first: 'Drew', last: 'FamTwo', family: 30, familyDiv: 2, familyTitle: 'Judge' },
      // Circuit 31 (Floyd): 2 statutory seats numbered Circuit Div 1 + Family Div 3!
      {
        first: 'Kendall',
        last: 'FloydOne',
        circuit: 31,
        circuitDiv: 1,
        circuitTitle: 'Chief Circuit Judge',
      },
      { first: 'Logan', last: 'FloydThree', family: 31, familyDiv: 3, familyTitle: 'Judge' },
      // District 30 (Jefferson): 2 named + 1 Vacant out of 3 seats -> places 2 named judges!
      { first: 'Ellis', last: 'DistOne', district: 30, districtDiv: 1, districtTitle: 'Judge' },
      {
        first: 'Finley',
        last: 'DistTwo',
        district: 30,
        districtDiv: 2,
        districtTitle: 'Vice-Chief Regional District Judge',
      },
      { first: 'Vacant', last: '', district: 30, districtDiv: 3, districtTitle: 'Judge' },
      // Consolidated clerks — note Fayette clerk intentionally shares a name with a judge to prove
      // clerk and judge name-key namespaces do not falsely collide!
      { first: 'Quinn', last: 'Lexington', clerk: true, counties: ['Fayette'] },
      { first: 'Harper', last: 'Louisville', clerk: true, counties: ['Jefferson'] },
    ];

    const parsed = kyMasterListRows(masterFeedXml(feedEntries), '2027-01-05');
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(14);
    const holderRows = (parsed?.rows ?? [])
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: holderRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: '2027-01-05T14:00:00.000Z' },
    });

    const holdings = kyCourtSeats({
      read: {
        state: 'KY',
        source: 'directories',
        read_at: '2027-01-05T14:00:00.000Z',
        read_on: '2027-01-05',
        payload,
      },
      now: new Date('2027-01-05T14:00:00.000Z'),
      areas: testAreas,
      units: [lexUnit, louUnit],
      refs: pairs.map((p) => p.r),
      records: new Map(pairs.map((p) => [p.o.slug, p.o])),
      blocked: new Set(),
    });

    expect(holdings).toHaveLength(14);
    expect(holdings.filter((h) => h.officeKey === 'ky-circuit-15')).toHaveLength(2);
    expect(holdings.filter((h) => h.officeKey === 'ky-circuit-22')).toHaveLength(2);
    expect(holdings.filter((h) => h.officeKey === 'ky-circuit-30')).toHaveLength(4);
    expect(holdings.filter((h) => h.officeKey === 'ky-circuit-31')).toHaveLength(2);
    expect(holdings.filter((h) => h.officeKey === 'ky-district-30')).toHaveLength(2);
    expect(holdings.find((h) => h.officeKey === 'ky-fayette-clerk')?.name).toBe('Quinn Lexington');
    expect(holdings.find((h) => h.officeKey === 'ky-jefferson-clerk')?.name).toBe(
      'Harper Louisville',
    );
  });

  it('trusts master-list district judges on 5 January 2027 when Modified >= 2027-01-04 or matching certified Nov winner, excludes defeated incumbents, and holds unconfirmed rows', () => {
    const checkDay = '2027-01-05';
    const checkAt = '2027-01-05T15:00:00.000Z';
    const multiAreas = [
      {
        id: 'court-district-29',
        name: 'Twenty-ninth Judicial District',
        counties: [one.fips, two.fips],
      },
      { id: 'court-district-30', name: 'Thirtieth Judicial District', counties: ['21111'] },
      { id: 'court-district-31', name: 'Thirty-first Judicial District', counties: ['21071'] },
    ];
    const makeDist = (num: number, name: string, seats: number) => {
      const id = `court-district-${String(num)}`;
      const slug = `ky-dist-${String(num)}`;
      const o = office(slug, {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:KY',
        district_key: `county_union:KY:${id}`,
        partisan: false,
        seats,
        body_size: seats,
        term_years: 4,
        title: `District Judge, ${name}`,
      });
      const r = officeRef(slug, {
        office_type_id: 'trial-judge',
        jurisdiction_kind: 'state',
        jurisdiction_key: 'state:KY',
        template_key: `district-judge-district-${String(num)}`,
        district_key: o.district_key,
        county_geoid: null,
        seats,
        template_seats: seats,
        body_size: seats,
        term_years: 4,
        partisan: false,
        track_set: 'ky_court_judicial',
        schedule: 'ky_court_district',
      });
      return { o, r };
    };
    const d29 = makeDist(29, 'Twenty-ninth Judicial District', 1);
    const d30 = makeDist(30, 'Thirtieth Judicial District', 2);
    const d31 = makeDist(31, 'Thirty-first Judicial District', 1);

    const parsed = kyMasterListRows(
      masterFeedXml([
        // D29: row edited AFTER Jan 4 -> trusted as current!
        {
          first: 'Morgan',
          last: 'NewlySeated',
          district: 29,
          districtTitle: 'Judge',
          modified: '2027-01-05T13:00:00Z',
        },
        // D30 div 1: unedited row (2025), matches certified Nov winner -> trusted as current!
        {
          first: 'Sky',
          last: 'Reelected',
          district: 30,
          districtDiv: 1,
          districtTitle: 'Judge',
          modified: '2025-01-30T18:00:00Z',
        },
        // D30 div 2: unedited row (2025), explicitly LOST in certified Nov results -> excluded!
        {
          first: 'Pat',
          last: 'Defeated',
          district: 30,
          districtDiv: 2,
          districtTitle: 'Judge',
          modified: '2025-01-30T18:00:00Z',
        },
        // D31: unedited row (2025), no certified Nov result on file -> held with termEndedOn: 2027-01-03!
        {
          first: 'Sam',
          last: 'Unconfirmed',
          district: 31,
          districtTitle: 'Judge',
          modified: '2025-01-30T18:00:00Z',
        },
      ]),
      checkDay,
    );
    const holderRows = (parsed?.rows ?? [])
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: holderRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: checkAt },
    });

    const holdings = kyCourtSeats({
      read: { state: 'KY', source: 'directories', read_at: checkAt, read_on: checkDay, payload },
      now: new Date(checkAt),
      areas: multiAreas,
      units: [],
      refs: [d29.r, d30.r, d31.r],
      records: new Map([
        [d29.o.slug, d29.o],
        [d30.o.slug, d30.o],
        [d31.o.slug, d31.o],
      ]),
      blocked: new Set(),
      results: [
        resultRow('ky-dist-30', {
          candidates: [
            { name: 'Sky Reelected', party: null, votes: 12000, winner: true },
            { name: 'Riley Winner', party: null, votes: 11500, winner: true },
            { name: 'Pat Defeated', party: null, votes: 8000, winner: false },
          ],
        }),
      ],
    });

    expect(holdings.map((h) => [h.officeKey, h.name, h.termEndedOn ?? null])).toEqual([
      ['ky-dist-29', 'Morgan NewlySeated', null],
      ['ky-dist-30', 'Sky Reelected', null],
      ['ky-dist-31', 'Sam Unconfirmed', '2027-01-03'],
    ]);
  });

  it('requires current, complete legacy cards and distinct court types', () => {
    const text = html(one);
    expect(kyCourtRows(text, one, day)).toHaveLength(4);
    expect(JSON.stringify(kyCourtRows(text, one, day))).not.toContain('@');
    expect(kyCourtRows(text, two, day)).toBeNull();
    expect(kyCourtRows(text.replace('</div><p>unrelated', '<p>unrelated'), one, day)).toBeNull();
    // District judges stay readable across the January 4, 2027 handover for the new 4-year term
    // (2027-2031) alongside 8-year circuit judges and 6-year circuit clerks, stopping on 2031-01-06.
    expect(kyCourtRows(text, one, '2027-01-01')).toHaveLength(4);
    expect(kyCourtRows(text, one, '2027-01-04')?.map((r) => r.officeTitle)).toEqual([
      'Chief Circuit Judge',
      'Judge',
      'Judge',
      'Circuit Court Clerk',
    ]);
    expect(kyCourtRows(text, one, '2031-01-06')).toBeNull();
    for (const name of [
      'Vacant',
      'Robin Judge-Elect',
      'Acting Robin',
      'Retired Robin',
      'unsafe@example.org',
    ])
      expect(kyCourtRows(text.replace('Robin Example', name), one, day)).toHaveLength(2);
    expect(kyCourtRows(text.replace('Family Court', 'District Court'), one, day)).toHaveLength(2);
    expect(kyPosition('22th Judicial District')).toBeNull();
    expect(
      kyCourtRows(text.replace('Robin Example', 'Robin Example, V'), one, day)?.find(
        (r) => r.holder?.suffix === 'v',
      )?.holder?.full,
    ).toBe('Robin Example, V');
  });

  it('counts the two county reports once per division and separates the clerk', () => {
    const input = legacyFixture(),
      holdings = kyCourtSeats(input);
    expect(holdings.map((h) => h.officeKey).sort()).toEqual([
      'ky-test-circuit',
      'ky-test-circuit',
      'ky-test-clerk',
      'ky-test-district',
    ]);
    expect(
      holdings.every((h) => h.since === null && h.termEnd === null && h.proof.checked_at === at),
    ).toBe(true);
    const args = {
      people: [],
      officeholders: [],
      holdings,
      seats: new Map(refs.map((r) => [r.slug, r.seats])),
      derived: [],
      vacancies: [],
    };
    const first = mergeRosterHolders(args);
    expect(first.officeholders).toHaveLength(4);
    expect(
      mergeRosterHolders({ ...args, people: first.people, officeholders: first.officeholders })
        .counts['roster_new'],
    ).toBe(0);
  });

  it('holds the entire affected group on partial, ambiguous, conflicting or mismatched legacy inputs', () => {
    for (const block of [
      judge,
      family,
      judge + judge,
      judge + family + family,
      judge + family.replace('Alex Sample', 'Other Example'),
      judge + family.replace('Division 2', 'Division 1'),
      judge + family.replace('Division 2', 'Division 3'),
      judge + family.replace('29th', '30th'),
    ])
      expect(
        kyCourtSeats(legacyFixture(block + district))
          .map((h) => h.officeKey)
          .sort(),
      ).toEqual(['ky-test-clerk', 'ky-test-district']);
    const input = legacyFixture();
    expect(kyCourtSeats({ ...input, units: [], areas: [] })).toEqual([]);
    expect(
      kyCourtSeats({ ...input, refs: refs.map((r) => ({ ...r, template_seats: 9 })) }),
    ).toEqual([]);
    expect(kyCourtSeats({ ...input, blocked: new Set(records.keys()) })).toEqual([]);
    const read = input.read;
    expect(kyCourtSeats({ ...input, now: new Date('2026-12-20') })).toEqual([]);
    expect(kyCourtSeats({ ...input, now: new Date('2026-12-29') }).length).toBeGreaterThan(0);
    const heldOnJan4 = kyCourtSeats({ ...input, now: new Date('2027-01-04T18:00:00.000Z') });
    expect(heldOnJan4.map((h) => h.officeKey).sort()).toEqual([
      'ky-test-circuit',
      'ky-test-circuit',
      'ky-test-clerk',
      'ky-test-district',
    ]);
    const heldDistrict = heldOnJan4.find((h) => h.officeKey === 'ky-test-district');
    expect(heldDistrict?.termEndedOn).toBe('2027-01-03');
    expect(heldDistrict?.termEndedProof).toEqual(heldDistrict?.proof);
    expect(
      heldOnJan4
        .filter((h) => h.officeKey !== 'ky-test-district')
        .every((h) => h.termEndedOn === undefined),
    ).toBe(true);
    // Still held on day 60 (2027-03-04), expired on day 61 (2027-03-05).
    expect(
      kyCourtSeats({ ...input, now: new Date('2027-03-04T18:00:00.000Z') }).map((h) => h.officeKey),
    ).toContain('ky-test-district');
    expect(
      kyCourtSeats({ ...input, now: new Date('2027-03-05T18:00:00.000Z') })
        .map((h) => h.officeKey)
        .sort(),
    ).toEqual(['ky-test-circuit', 'ky-test-circuit', 'ky-test-clerk']);
    for (const payload of [
      { ...read.payload, retained_checks: { [key]: at } },
      {
        ...read.payload,
        rows: read.payload.rows.map((r) => ({ ...r, quote: r.quote + ' changed' })),
      },
      { ...read.payload, rows: read.payload.rows.map((r) => ({ ...r, term_end: '2027' })) },
    ])
      expect(kyCourtSeats({ ...input, read: { ...read, payload } })).toEqual([]);
  });

  it('keeps the January 3 district hold on Jan 4 and Jan 15 reads until Modified >= Jan 4, printed name changes, or matches certified Nov winner', () => {
    expect(kyDistrictHoldStatus('2027-01-04', '2027-01-04')).toEqual({
      status: 'held',
      termEndedOn: '2027-01-03',
    });
    expect(kyDistrictHoldStatus('2027-01-05', '2027-01-05', { modifiedOn: '2025-01-30' })).toEqual({
      status: 'held',
      termEndedOn: '2027-01-03',
    });
    expect(kyDistrictHoldStatus('2027-01-05', '2027-01-05', { modifiedOn: '2027-01-04' })).toEqual({
      status: 'current',
    });
    expect(
      kyDistrictHoldStatus('2027-01-04', '2027-01-04', { matchesCertifiedWinner: true }),
    ).toEqual({ status: 'current' });
    expect(kyDistrictHoldStatus('2027-01-15', '2027-01-15', { nameChanged: true })).toEqual({
      status: 'current',
    });

    const buildRead = (checkDay: string, districtCard = district) => {
      const checkAt = checkDay + 'T14:00:00.000Z';
      const source = [
        ...(kyCourtRows(html(one, judge + family + districtCard + clerk), one, checkDay) ?? []),
        ...(kyCourtRows(html(two, judge + family + districtCard), two, checkDay) ?? []),
      ];
      const rows = source.map(directoryHolderOf).filter((r) => r !== null);
      const payload = StoredDirectoriesSchema.parse({
        rows,
        outcomes: { [key]: 'ok' },
        attempted_at: { [key]: checkAt },
      });
      return {
        read: {
          state: 'KY',
          source: 'directories' as const,
          read_at: checkAt,
          read_on: checkDay,
          payload,
        },
        now: new Date(checkAt),
        areas,
        units: [unit],
        refs,
        records,
        blocked: new Set<string>(),
      };
    };

    const jan1Holdings = kyCourtSeats(buildRead('2027-01-01'));
    expect(jan1Holdings).toHaveLength(4);
    expect(jan1Holdings.every((h) => h.termEndedOn === undefined)).toBe(true);

    const priorBaseline = new Map<string, string>([
      ['29th Judicial District', nameKey('Sky', 'Fiction') ?? ''],
    ]);
    for (const checkDay of ['2027-01-04', '2027-01-15'] as const) {
      const unconfirmed = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
      });
      expect(unconfirmed).toHaveLength(4);
      const dist = unconfirmed.find((h) => h.officeKey === 'ky-test-district');
      expect(dist?.termEndedOn).toBe('2027-01-03');
      expect(
        unconfirmed
          .filter((h) => h.officeKey !== 'ky-test-district')
          .every((h) => h.termEndedOn === undefined),
      ).toBe(true);

      const beatenHoldings = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
        results: [
          resultRow('ky-test-district', {
            election_date: '2026-11-03',
            kind: 'general',
            certified: true,
            candidates: [
              { name: 'Morgan Challenger', party: null, votes: 8200, winner: true },
              { name: 'Sky Fiction', party: null, votes: 7100, winner: false },
            ],
          }),
        ],
      });
      expect(beatenHoldings.find((h) => h.officeKey === 'ky-test-district')?.termEndedOn).toBe(
        '2027-01-03',
      );

      const reelectedHoldings = kyCourtSeats({
        ...buildRead(checkDay),
        priorDistrictNames: priorBaseline,
        results: [
          resultRow('ky-test-district', {
            election_date: '2026-11-03',
            kind: 'general',
            certified: true,
            candidates: [
              { name: 'Sky Fiction', party: null, votes: 9500, winner: true },
              { name: 'Morgan Challenger', party: null, votes: 6100, winner: false },
            ],
          }),
        ],
      });
      expect(
        reelectedHoldings.find((h) => h.officeKey === 'ky-test-district')?.termEndedOn,
      ).toBeUndefined();

      const updatedCard = card('Morgan Challenger', '29th Judicial District', 'District Court');
      const changedHoldings = kyCourtSeats({
        ...buildRead(checkDay, updatedCard),
        priorDistrictNames: priorBaseline,
      });
      const changedDist = changedHoldings.find((h) => h.officeKey === 'ky-test-district');
      expect(changedDist?.name).toBe('Morgan Challenger');
      expect(changedDist?.termEndedOn).toBeUndefined();
    }
  });
});
