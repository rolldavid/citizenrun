import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { njBoroughSeat, njMayorSeats } from '../../stages/local/nj-mayors.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  deriveNjElecCycles,
  NJ_ELEC_CYCLES_STATE_KEY,
  readStoredNjElecCycles,
} from './nj-elec-cycles.ts';
import type { NjElecCycleRegister } from './nj-elec-cycles.ts';
import {
  boroughFact,
  boroughRows,
  isNjDcaTermCorroborated,
  NJ_AS_OF,
  NJ_DCA,
  NJ_URL,
  readNjMayors,
} from './nj-mayors.ts';
import { directoryRow } from './types.ts';

const today = '2026-12-20';
const stratfordCells = [
  '432',
  'Stratford Borough',
  'Camden',
  'Linda Hall',
  '2023-01-01',
  '2026-12-31',
];

function sampleRegister(): NjElecCycleRegister {
  return deriveNjElecCycles({
    records: [
      { office: 'MAYOR', location: 'STRATFORD BOROUGH', year: 2023, electionType: 'GENERAL' },
      {
        office: 'MAYOR',
        location: 'RED BANK BOROUGH',
        year: 2023,
        electionType: 'MUNICIPAL - MAY',
      },
      { office: 'MAYOR', location: 'DEMAREST BOROUGH', year: 2026, electionType: 'GENERAL' },
      { office: 'MAYOR', location: 'FORT LEE BOROUGH', year: 2023, electionType: 'GENERAL' },
      { office: 'MAYOR', location: 'MADISON BOROUGH', year: 2023, electionType: 'GENERAL' },
      { office: 'MAYOR', location: 'SEASIDE PARK BOROUGH', year: 2023, electionType: 'GENERAL' },
      {
        office: 'MAYOR',
        location: 'WOODLAND PARK (FORMERLY W PATERSON BORO)',
        year: 2023,
        electionType: 'GENERAL',
      },
      {
        office: 'MAYOR',
        location: 'WOODLAND PARK (FORMERLY W PATERSON BORO)',
        year: 2026,
        electionType: 'GENERAL',
      },
    ],
    windowYears: [2023, 2024, 2025, 2026],
    readOn: today,
    checkedAt: today + 'T09:00:00.000Z',
  });
}

function model(options?: {
  cells?: readonly string[];
  day?: string;
  register?: NjElecCycleRegister | null;
  legacyTermEnd?: string;
  asOf?: string;
}) {
  const cells = options?.cells ?? stratfordCells;
  const day = options?.day ?? today;
  const asOf = options?.asOf ?? NJ_AS_OF;
  const fact = boroughFact(cells, day, { asOf, register: options?.register ?? null });
  if (!fact) throw Error('Expected valid borough fact');
  const unit = jurisdiction('census:100432', {
    name: fact.unit,
    kind: 'city',
    state: 'NJ',
    census_active: true,
  });
  const r = officeRef('nj-stratford-borough-mayor', {
    jurisdiction_kind: 'city',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:place:3471220',
    office_type_id: 'mayor',
    seats: 1,
    county_geoid: fact.geoid,
    template_key: 'borough-mayor',
  });
  const o = office(r.slug, {
    title: fact.unit + ' Mayor',
    district_key: r.district_key,
    office_type_id: r.office_type_id,
    jurisdiction_key: unit.source_key,
  });
  const row = directoryHolderOf(
    directoryRow({
      directory: NJ_DCA,
      unit: { name: fact.unit, kind: 'city', state: 'NJ', county: fact.county },
      officeTitle: 'Mayor',
      holder: fact.holder,
      termStart: fact.start,
      termEnd: options?.legacyTermEnd ?? fact.end,
      readOn: day,
      asOf,
      sourceUrl: NJ_URL,
      quote: fact.quote,
    }),
  );
  if (!row) throw Error('Expected directory holder');
  return {
    today: day,
    row,
    units: [unit],
    refs: [r],
    offices: [
      {
        slug: o.slug,
        jurisdictionKey: o.jurisdiction_key,
        officeTypeId: o.office_type_id,
        seats: o.seats,
        label: null,
      },
    ],
    records: new Map([[o.slug, o]]),
    rows: [row],
  };
}

/** Pads a few borough rows to a realistic 564-municipality NJ DCA payload. */
function makeDcaPayload(extra: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [...extra];
  const usedCodes = new Set(extra.map((r) => String(r['dlgs_muni_code'])));
  let next = 101;
  while (rows.length < 564) {
    const code = String(next);
    next += 1;
    if (usedCodes.has(code)) continue;
    const countyIdx = Math.floor(Number(code) / 100);
    if (countyIdx < 1 || countyIdx > 21) {
      next = (countyIdx + 1) * 100 + 1;
      continue;
    }
    usedCodes.add(code);
    rows.push({
      dlgs_muni_code: code,
      muni_name: `Filler ${code} Township`,
      county: 'Atlantic',
      state: rows.length % 50 === 0 ? 'nj' : 'NJ',
      mayor_name: 'Placeholder Name',
      term_start: '2026-01-01T00:00:00.000',
      term_end: '2026-12-31T00:00:00.000',
    });
  }
  return rows;
}

describe('NJ DCA borough roster', () => {
  it('validates each borough row individually and rejects malformed, non-borough, or council-selected rows', () => {
    const register = sampleRegister();
    const m = model({ register });
    expect(njBoroughSeat(m.row, m)).toEqual({
      unit: 'census:100432',
      slug: 'nj-stratford-borough-mayor',
    });
    expect(m.row).toMatchObject({
      term_start: '2023-01-01',
      term_end: '2027-12-31',
      as_of: NJ_AS_OF,
      read_on: today,
    });
    expect(isNjDcaTermCorroborated(m.row.quote)).toBe(true);

    // Invalid individual cells are rejected.
    for (const [i, value] of [
      '301', // county mismatch (Camden is 4xx, not 3xx)
      'Stratford Township', // not a borough
      'Ocean', // county mismatch
      'Acting Example', // placeholder title word
      '2025-01-01', // not a 4-year span with 2026-12-31
      '2026-06-30', // not a Dec 31 end
    ].entries()) {
      expect(boroughFact(stratfordCells.with(i, value), today)).toBeNull();
    }

    // Boroughs whose council selects the mayor (never voter-elected) are excluded.
    expect(
      boroughFact(
        ['412', 'Collingswood Borough', 'Camden', 'James Maley', '2023-01-01', '2026-12-31'],
        today,
      ),
    ).toBeNull();

    // Non-reviewed boroughs with middle-initial spacing or generational suffix pass cleanly.
    const madison = boroughFact(
      ['1417', 'Madison Borough', 'Morris', 'Robert H.Conley', '2024-01-01', '2027-12-31'],
      today,
      { register },
    );
    expect(madison).toMatchObject({
      unit: 'Madison borough',
      holder: { full: 'Robert H. Conley', first: 'Robert', last: 'Conley' },
      end: '2027-12-31',
    });
    const seaside = boroughFact(
      ['1527', 'Seaside Park Borough', 'Ocean', 'John A.Peterson, Jr.', '2024-01-01', '2027-12-31'],
      today,
      { register },
    );
    expect(seaside).toMatchObject({
      unit: 'Seaside Park borough',
      holder: { full: 'John A. Peterson, Jr.', first: 'John', last: 'Peterson', suffix: 'jr' },
      end: '2027-12-31',
    });

    // Office binding checks still reject mismatched counties, templates, seat counts, or tampering.
    for (const override of [
      { units: [...m.units, ...m.units] },
      { refs: m.refs.map((r) => ({ ...r, county_geoid: '34005' })) },
      { refs: m.refs.map((r) => ({ ...r, template_key: 'city-mayor' })) },
      { refs: m.refs.map((r) => ({ ...r, seats: 2 })) },
      { refs: [...m.refs, ...m.refs] },
    ]) {
      expect(njBoroughSeat(m.row, { ...m, ...override })).toBeNull();
    }
    for (const override of [
      { term_end: '2029-12-31' }, // tampered corroborated term_end
      { quote: m.row.quote.replace('Linda', 'Taylor') },
      { as_of: '2026-01-01' }, // before minimum edition day
      { source_url: 'https://example.org/' },
      { first: 'Taylor' },
    ]) {
      expect(njBoroughSeat({ ...m.row, ...override }, m)).toBeNull();
    }
  });

  it('keeps Stratford seated on 2027-01-01 and 2027-03-02 with ELEC, without ELEC, and on legacy DCA rows', () => {
    const register = sampleRegister();

    // 1. Corroborated by ELEC (2023 GENERAL -> 2027-12-31): overrides DCA's wrong 2026-12-31.
    const overrides: unknown[] = [];
    const corroboratedFact = boroughFact(stratfordCells, '2027-01-01', {
      asOf: NJ_AS_OF,
      register,
      onTermOverride: (event) => overrides.push(event),
    });
    expect(corroboratedFact).toMatchObject({
      unit: 'Stratford borough',
      end: '2027-12-31',
      termEndCorroborated: true,
    });
    expect(overrides).toEqual([
      {
        code: '432',
        municipality: 'Stratford Borough',
        county: 'Camden',
        dcaTermEnd: '2026-12-31',
        registerTermEnd: '2027-12-31',
        electionYear: 2023,
        electionType: 'GENERAL',
      },
    ]);

    const withElec = model({ day: '2027-01-01', register });
    expect(njMayorSeats(withElec).size).toBe(1);
    const placedElec = placeDirectoryRows({
      ...withElec,
      checkedAt: '2027-01-01T09:00:00.000Z',
    });
    expect(placedElec.holdings).toHaveLength(1);
    expect(placedElec.holdings[0]).toMatchObject({
      officeKey: 'nj-stratford-borough-mayor',
      name: 'Linda Hall',
      termEnd: '2027-12-31',
    });
    expect(placedElec.holdings[0]?.termEndedOn).toBeUndefined();

    // Still seated well past the 60-day turnover hold window (2027-03-02).
    const placedElecMarch = placeDirectoryRows({
      ...withElec,
      today: '2027-03-02',
      checkedAt: '2027-01-01T09:00:00.000Z',
    });
    expect(placedElecMarch.holdings).toHaveLength(1);
    expect(placedElecMarch.holdings[0]?.termEnd).toBe('2027-12-31');

    // 2. Without ELEC register: term_end is null ("term end not known yet") and seat stays live.
    const withoutElec = model({ day: '2027-01-01', register: null });
    expect(withoutElec.row.term_end).toBeNull();
    const placedNoElec = placeDirectoryRows({
      ...withoutElec,
      checkedAt: '2027-01-01T09:00:00.000Z',
    });
    expect(placedNoElec.holdings).toHaveLength(1);
    expect(placedNoElec.holdings[0]).toMatchObject({
      officeKey: 'nj-stratford-borough-mayor',
      name: 'Linda Hall',
      termEnd: null,
    });
    expect(placedNoElec.holdings[0]?.termEndedOn).toBeUndefined();

    // 3. Legacy stored 6-part DCA row carrying DCA's printed 2026-12-31 must NEVER be ended on Jan 1 or March 2.
    const legacy = model({ day: '2026-12-20', register: null, legacyTermEnd: '2026-12-31' });
    for (const evalDay of ['2027-01-01', '2027-03-02']) {
      const placedLegacy = placeDirectoryRows({
        ...legacy,
        today: evalDay,
        checkedAt: '2026-12-20T09:00:00.000Z',
      });
      expect(placedLegacy.holdings, evalDay).toHaveLength(1);
      expect(placedLegacy.holdings[0], evalDay).toMatchObject({
        officeKey: 'nj-stratford-borough-mayor',
        name: 'Linda Hall',
        termEnd: null,
      });
      expect(placedLegacy.holdings[0]?.termEndedOn, evalDay).toBeUndefined();
    }
  });

  it('overrides Red Bank to June 2027, keeps corroborated 2027 boroughs, and handles 2026-elected boroughs', () => {
    const register = sampleRegister();
    const payload = makeDcaPayload([
      {
        dlgs_muni_code: '432',
        muni_name: 'Stratford Borough',
        county: 'Camden',
        state: 'NJ',
        mayor_name: 'Linda Hall',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
      {
        dlgs_muni_code: '1340',
        muni_name: 'Red Bank Borough',
        county: 'Monmouth',
        state: 'NJ',
        mayor_name: 'William Portman',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
      {
        dlgs_muni_code: '209',
        muni_name: 'Demarest Borough',
        county: 'Bergen',
        state: 'NJ',
        mayor_name: 'Brian Bernstein',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
      {
        dlgs_muni_code: '219',
        muni_name: 'Fort Lee Borough',
        county: 'Bergen',
        state: 'NJ',
        mayor_name: 'Mark Sokolich',
        term_start: '2024-01-01T00:00:00.000',
        term_end: '2027-12-31T00:00:00.000',
      },
      {
        dlgs_muni_code: '1616',
        muni_name: 'Woodland Park Borough',
        county: 'Passaic',
        state: 'NJ',
        mayor_name: 'Tracy Kallert',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
      {
        // One malformed borough row must not reject the other valid boroughs.
        dlgs_muni_code: '201',
        muni_name: 'Allendale Borough',
        county: 'Bergen',
        state: 'NJ',
        mayor_name: 'Vacant',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
    ]);

    const dec26 = boroughRows(payload, '2026-12-26', { asOf: NJ_AS_OF, register });
    expect(dec26?.map((r) => [r.unit.name, r.termEnd])).toEqual([
      ['Stratford borough', '2027-12-31'],
      ['Red Bank borough', '2027-06-30'],
      ['Demarest borough', '2026-12-31'],
      ['Fort Lee borough', '2027-12-31'],
      ['Woodland Park borough', null],
    ]);

    // On 2027-01-01, Stratford, Red Bank, Fort Lee, and held Woodland Park stay live while
    // Demarest (corroborated Nov 2026 election in pre-election July file) waits for a new file.
    const jan1 = boroughRows(payload, '2027-01-01', { asOf: NJ_AS_OF, register });
    expect(jan1?.map((r) => [r.unit.name, r.termEnd])).toEqual([
      ['Stratford borough', '2027-12-31'],
      ['Red Bank borough', '2027-06-30'],
      ['Fort Lee borough', '2027-12-31'],
      ['Woodland Park borough', null],
    ]);

    // A stored Dec 31 corroborated row for Demarest enters the 60-day turnover hold on 2027-01-01.
    const demarest = model({
      cells: ['209', 'Demarest Borough', 'Bergen', 'Brian Bernstein', '2023-01-01', '2026-12-31'],
      day: '2026-12-26',
      register,
    });
    const placedDemarestJan1 = placeDirectoryRows({
      ...demarest,
      today: '2027-01-01',
      checkedAt: '2026-12-26T09:00:00.000Z',
    });
    expect(placedDemarestJan1.holdings).toHaveLength(1);
    expect(placedDemarestJan1.holdings[0]?.termEndedOn).toBe('2026-12-31');

    // Empty / truncated payload is still refused.
    expect(boroughRows([], today)).toBeNull();
  });

  it('streams public columns in memory, accepts updated metadata stamps, persists ELEC cycles, and survives ELEC outages', async () => {
    const bucket = createMemoryBucket();
    const calls: string[] = [];
    const payload = makeDcaPayload([
      {
        dlgs_muni_code: '432',
        muni_name: 'Stratford Borough',
        county: 'Camden',
        state: 'NJ',
        mayor_name: 'Linda Hall',
        term_start: '2023-01-01T00:00:00.000',
        term_end: '2026-12-31T00:00:00.000',
      },
      {
        dlgs_muni_code: '219',
        muni_name: 'Fort Lee Borough',
        county: 'Bergen',
        state: 'NJ',
        mayor_name: 'Mark Sokolich',
        term_start: '2024-01-01T00:00:00.000',
        term_end: '2027-12-31T00:00:00.000',
      },
    ]);
    const csvHeader =
      'FIRST_NAME,MIDDLE_INITIAL,LAST_NAME,SUFFIX,NON_IND_NAME,OFFICE,PARTY,LOCATION,ELECTIONYEAR,ELECTIONTYPE\n';
    const csvByYear: Record<string, string> = {
      '2023':
        csvHeader +
        'LINDA,,HALL,,,MAYOR,DEMOCRAT,STRATFORD BOROUGH,2023,GENERAL\n' +
        'MARK,,SOKOLICH,,,MAYOR,DEMOCRAT,FORT LEE BOROUGH,2023,GENERAL\n' +
        'JANE,,CLERK,,,COUNTY CLERK,DEMOCRAT,BURLINGTON COUNTY,2023,GENERAL\n',
      '2024': csvHeader + 'SAM,,VELER,,,MAYOR,DEMOCRAT,SALEM CITY,2024,GENERAL\n',
      '2025': csvHeader + 'PAT,,SHERIFF,,,COUNTY SHERIFF,REPUBLICAN,OCEAN COUNTY,2025,GENERAL\n',
      '2026': csvHeader + 'BRIAN,,BERNSTEIN,,,MAYOR,DEMOCRAT,DEMAREST BOROUGH,2026,GENERAL\n',
    };
    let elecDown = false;
    let updatedIso = '2026-12-28T16:06:25.000Z';

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        calls.push(req.url);
        let text: string;
        if (req.url.includes('/api/views/')) {
          text = JSON.stringify({
            id: 'gkt3-i954',
            attribution: 'NJ Department of Community Affairs',
            rowsUpdatedAt: Math.floor(Date.parse(updatedIso) / 1000),
          });
        } else if (req.url.includes('/resource/gkt3-i954.json')) {
          text = JSON.stringify(payload);
        } else if (req.url.includes('/api/VWEntity/DownloadDataCSV')) {
          if (elecDown) return { kind: 'error', status: null, reason: 'network' };
          const bodyStr = new TextDecoder().decode(req.body);
          const yr = /ElectionYears=(\d{4})/.exec(bodyStr)?.[1] ?? '2023';
          text = JSON.stringify(
            `https://njelecefilestorage1.blob.core.windows.net/cache/${yr}.csv`,
          );
        } else if (req.url.includes('njelecefilestorage1.blob.core.windows.net')) {
          const yr = /\/(\d{4})\.csv/.exec(req.url)?.[1] ?? '2023';
          text = csvByYear[yr] ?? csvHeader;
        } else {
          return { kind: 'error', status: null, reason: 'unexpected_payload' };
        }
        const bytes = Buffer.from(text, 'utf8');
        const result = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: bytes.length,
          aborted: result === 'abort',
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T11:00:00.000Z') });
    const res = await readNjMayors(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') throw Error('Expected ok');
    expect(res.rows.map((r) => [r.unit.name, r.termEnd, r.asOf])).toEqual([
      ['Stratford borough', '2027-12-31', '2026-12-28'],
      ['Fort Lee borough', '2027-12-31', '2026-12-28'],
    ]);
    expect(calls.find((u) => u.includes('/resource/gkt3-i954.json'))).toContain(
      'mayor_name,term_start,term_end,form',
    );
    expect(calls.find((u) => u.includes('/resource/gkt3-i954.json'))).not.toMatch(
      /phone|email|address|fax|zip/iu,
    );

    // ELEC cycle register was stored zero-PII in bucket.
    const stored = await readStoredNjElecCycles(ctx);
    expect(stored?.window_years).toEqual([2023, 2024, 2025, 2026]);
    const rawStored = await bucket.getBytes(NJ_ELEC_CYCLES_STATE_KEY);
    expect(rawStored).not.toBeNull();
    const rawStoredText = rawStored ? Buffer.from(rawStored).toString('utf8') : '';
    expect(rawStoredText).not.toContain('SOKOLICH');
    expect(rawStoredText).not.toContain('HALL');

    // If ELEC is unavailable and no cached register exists, readNjMayors still succeeds and keeps
    // mayors with termEnd: null rather than emptying Stratford on DCA's printed date alone.
    const emptyBucket = createMemoryBucket();
    elecDown = true;
    const ctxOffline = fixtureContext({
      bucket: emptyBucket,
      fetcher,
      now: new Date('2027-01-01T11:00:00.000Z'),
    });
    const resOffline = await readNjMayors(ctxOffline);
    expect(resOffline.kind).toBe('ok');
    if (resOffline.kind !== 'ok') throw Error('Expected ok without ELEC');
    expect(resOffline.rows.map((r) => [r.unit.name, r.termEnd])).toEqual([
      ['Stratford borough', null],
      ['Fort Lee borough', null],
    ]);

    // Future edition stamp is still rejected as format error.
    updatedIso = '2027-02-01T16:06:25.000Z';
    expect((await readNjMayors(ctxOffline)).kind).toBe('format');
  });
});
