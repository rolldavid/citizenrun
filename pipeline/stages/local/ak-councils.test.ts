import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  AK_COUNCILS,
  akCouncilRows,
  readAkCouncils,
} from '../../sources/state-local-rosters/ak-councils.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { akCouncilSeats } from './ak-councils.ts';

const day = '2026-12-21',
  at = day + 'T16:00:00.000Z',
  now = new Date(at);
const { key } = AK_COUNCILS;
const names = [
  'Alex Example',
  'Bailey Sample',
  'Casey Tester',
  'Devin Fixture',
  'Eli Practice',
  'Jules Test',
  'River Example',
];
function features(city = 'Example', n = 7) {
  return names.slice(0, n).map((name, i) => ({
    attributes: {
      CommunityName: city,
      EntityName: 'City of ' + city,
      OfficialPosition: 'City Council',
      OfficialName: name,
      TermEnds: 2027 + (i % 3),
      AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
      Unrelated: 'omit@example.org',
    },
  }));
}
function fixture(n = 7) {
  const unit = jurisdiction('census:990123', {
    name: 'Example city',
    state: 'AK',
    kind: 'city',
    census_active: true,
    census_id: '990123',
  });
  const board = office('ak-example-council', {
    title: 'Example city City Council',
    office_type_id: 'city-council',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:place:0200001',
    seats: n,
    body_size: n,
    term_years: 3,
    partisan: null,
  });
  const ref = officeRef(board.slug, {
    template_key: n === 6 ? 'first-class-city-council' : 'second-class-city-council-a-k',
    office_type_id: board.office_type_id,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'city',
    district_key: board.district_key,
    seats: n,
    body_size: n,
    template_seats: n,
    partisan: null,
    term_years: 3,
    schedule: 'ak_muni_regular',
    track_set: 'ak_muni_local',
  });
  const rows =
    akCouncilRows({ features: features('Example', n) }, day)?.map(directoryHolderOf) ?? [];
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [key]: 'ok' },
    attempted_at: { [key]: at },
  });
  return {
    ref,
    unit,
    board,
    read: { state: 'AK', source: 'directories' as const, read_on: day, read_at: at, payload },
    now,
    units: [unit],
    records: new Map([[board.slug, board]]),
    refs: [ref],
    blocked: new Set<string>(),
  };
}

describe('Alaska city council directory', () => {
  it('reads selected office attributes transiently and fails on a partial transfer', async () => {
    const { ctx } = harness({}, now);
    const answer = await readAkCouncils({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://elsewhere.test/')).toBe(false);
          expect(req.url.startsWith(AK_COUNCILS.url + '/query?')).toBe(true);
          const params = new URL(req.url).searchParams;
          expect(params.get('returnGeometry')).toBe('false');
          expect(params.get('outFields')).toBe(
            'CommunityName,EntityName,OfficialPosition,TermEnds,AsOfDate,OfficialName',
          );
          const bytes = Buffer.from(JSON.stringify({ features: features() }));
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/json',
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
    expect(answer.kind).toBe('ok');
    expect(JSON.stringify(answer)).not.toMatch(/@|Unrelated/);
    for (const patch of [{ exceededTransferLimit: true }, { error: { code: 500 } }])
      expect(akCouncilRows({ features: features(), ...patch }, day)).toBeNull();
  });
  it('excludes vacancies, expired historical rows, unsafe names, and duplicate identities while keeping valid running rows', () => {
    const rows = features();
    // Single vacant or expired or unsafe row is excluded without dropping the rest of the council.
    for (const change of [
      { OfficialName: 'Board Vacant' },
      { OfficialName: 'Acting Jamie Test' },
      { OfficialName: 'omit@example.org' },
      { TermEnds: 2026 },
      { TermEnds: 2025 },
      { TermEnds: null },
      { TermEnds: 2035 },
      { AsOfDate: Date.parse('2024-06-01T00:00:00Z') },
    ]) {
      const kept = akCouncilRows(
        {
          features: rows.map((r, i) =>
            i === 1 ? { attributes: { ...r.attributes, ...change } } : r,
          ),
        },
        day,
      );
      expect(kept).toHaveLength(6);
      expect(kept?.some((r) => r.holder?.full === 'Bailey Sample')).toBe(false);
    }

    // Mismatched City of X vs CommunityName fails closed on the payload.
    expect(
      akCouncilRows(
        {
          features: rows.map((r, i) =>
            i === 1 ? { attributes: { ...r.attributes, CommunityName: 'Other' } } : r,
          ),
        },
        day,
      ),
    ).toBeNull();

    // Duplicate active person identity drops both colliding rows cleanly.
    const dup = akCouncilRows(
      {
        features: rows.map((r, i) =>
          i === 1 ? { attributes: { ...r.attributes, OfficialName: 'Alex Example' } } : r,
        ),
      },
      day,
    );
    expect(dup).toHaveLength(5);
    expect(dup?.some((r) => r.holder?.full === 'Alex Example')).toBe(false);
    expect(akCouncilRows({ features: [...rows, ...rows] }, day)).toEqual([]);

    // Non-December-9 recent AsOfDate and non-2-2-2 stagger / partial councils are retained when TermEnds is running.
    const septAsOf = Date.parse('2026-11-15T09:00:00Z');
    const partial = akCouncilRows(
      {
        features: rows.slice(0, 5).map((r) => ({
          attributes: { ...r.attributes, TermEnds: 2028, AsOfDate: septAsOf },
        })),
      },
      day,
    );
    expect(partial).toHaveLength(5);
    expect(partial?.[0]?.asOf).toBe('2026-11-15');
    expect(partial?.[0]?.termEnd).toBe('2028');
  });

  it('retains and places partial councils, borough assemblies, and mayors while rejecting expired or over-capacity rows', () => {
    const boroughUnit = jurisdiction('census:990200', {
      name: 'Example Borough',
      state: 'AK',
      kind: 'county',
      census_active: true,
      census_id: '990200',
    });
    const assemblyOffice = office('ak-example-borough-assembly', {
      title: 'Example Borough Assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: boroughUnit.source_key,
      district_key: 'tiger:county:02001',
      seats: 7,
      body_size: 7,
      term_years: 3,
      partisan: null,
    });
    const assemblyRef = officeRef(assemblyOffice.slug, {
      template_key: 'borough-assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: boroughUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: assemblyOffice.district_key,
      seats: 7,
      body_size: 7,
      template_seats: 7,
      partisan: null,
      term_years: 3,
      schedule: 'ak_muni_regular',
      track_set: 'ak_muni_local',
    });
    const mayorOffice = office('ak-example-borough-mayor', {
      title: 'Example Borough Mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: boroughUnit.source_key,
      district_key: 'tiger:county:02001',
      seats: 1,
      body_size: null,
      term_years: 3,
      partisan: null,
    });
    const mayorRef = officeRef(mayorOffice.slug, {
      template_key: 'borough-mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: boroughUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: mayorOffice.district_key,
      seats: 1,
      body_size: null,
      template_seats: 1,
      partisan: null,
      term_years: 3,
      schedule: 'ak_muni_regular',
      track_set: 'ak_muni_local',
    });

    const parsed = akCouncilRows(
      {
        features: [
          {
            attributes: {
              CommunityName: 'Example',
              EntityName: 'Example Borough',
              OfficialPosition: 'Borough Assembly',
              OfficialName: 'Alex Example',
              TermEnds: 2028,
              AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
            },
          },
          {
            attributes: {
              CommunityName: 'Example',
              EntityName: 'Example Borough',
              OfficialPosition: 'Borough Assembly',
              OfficialName: 'Bailey Sample',
              TermEnds: 2029,
              AsOfDate: Date.parse('2026-11-20T09:00:00Z'),
            },
          },
          {
            attributes: {
              CommunityName: 'Example',
              EntityName: 'Example Borough',
              OfficialPosition: 'Borough Assembly',
              OfficialName: 'Expired Member',
              TermEnds: 2026,
              AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
            },
          },
          {
            attributes: {
              CommunityName: 'Example',
              EntityName: 'Example Borough',
              OfficialPosition: 'Mayor',
              OfficialName: 'Casey Tester',
              TermEnds: 2028,
              AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
            },
          },
        ],
      },
      day,
    );
    expect(parsed).toHaveLength(3);
    const storedRows = (parsed ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const holdings = akCouncilSeats({
      read: { state: 'AK', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units: [boroughUnit],
      refs: [assemblyRef, mayorRef],
      records: new Map([
        [assemblyOffice.slug, assemblyOffice],
        [mayorOffice.slug, mayorOffice],
      ]),
      blocked: new Set(),
    });
    expect(holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ak-example-borough-assembly', 'Alex Example'],
      ['ak-example-borough-assembly', 'Bailey Sample'],
      ['ak-example-borough-mayor', 'Casey Tester'],
    ]);
  });
  for (const n of [6, 7])
    it(
      'requires independently modeled capacity ' + String(n) + ' and preserves original evidence',
      () => {
        const input = fixture(n),
          holdings = akCouncilSeats(input);
        expect(holdings).toHaveLength(n);
        expect(
          holdings.every(
            (h) =>
              h.since === null &&
              h.termEnd === null &&
              h.proof.checked_at === at &&
              h.proof.quote?.includes('2026-12-09') &&
              h.proof.confidence === 'medium',
          ),
        ).toBe(true);
        expect(
          placeDirectoryRows({
            rows: input.read.payload.rows,
            units: input.units,
            offices: [],
            checkedAt: at,
            today: day,
          }).holdings,
        ).toEqual([]);
        const args = {
          people: [],
          officeholders: [],
          holdings,
          seats: new Map([[input.board.slug, n]]),
          derived: [],
          vacancies: [],
        };
        const first = mergeRosterHolders(args);
        expect(first.officeholders).toHaveLength(n);
        expect(
          mergeRosterHolders({ ...args, people: first.people, officeholders: first.officeholders })
            .counts['roster_new'],
        ).toBe(0);
        expect(akCouncilSeats({ ...input, blocked: new Set([input.board.slug]) })).toEqual([]);
      },
    );
  it('never splits a council across wards, another city, a corrupt receipt or a stale check', () => {
    const input = fixture(),
      { unit, ref, read } = input;
    for (const patch of [
      { seats: 6 },
      { district_key: 'ward:1' },
      { office_type_id: 'mayor' },
      { schedule: 'other' },
    ])
      expect(akCouncilSeats({ ...input, refs: [{ ...ref, ...patch }] })).toEqual([]);
    expect(akCouncilSeats({ ...input, refs: [ref, ref] })).toEqual([]);
    expect(
      akCouncilSeats({ ...input, units: [unit, { ...unit, source_key: 'census:990124' }] }),
    ).toEqual([]);
    expect(akCouncilSeats({ ...input, units: [{ ...unit, census_active: false }] })).toEqual([]);
    expect(akCouncilSeats({ ...input, now: new Date('2026-12-20') })).toEqual([]);
    // Past day 7 within the active term period stays preserved with original check timestamp.
    expect(akCouncilSeats({ ...input, now: new Date('2026-12-29') })).toHaveLength(7);
    for (const patch of [
      { quote: 'Changed' },
      { name: 'Other Person' },
      { term_end: '2026' },
      { source_url: 'https://elsewhere.test/' },
      { as_of: '2026-12-20' },
    ]) {
      const rows = read.payload.rows.map((r, i) => (i === 0 ? { ...r, ...patch } : r));
      expect(
        akCouncilSeats({ ...input, read: { ...read, payload: { ...read.payload, rows } } }),
      ).toEqual([]);
    }
  });
  it('keeps reading after March 2027 and lets each term year end its own row', () => {
    expect(akCouncilRows({ features: features() }, '2026-12-08')).toBeNull();
    expect(akCouncilRows({ features: features() }, '2027-03-09')).toHaveLength(7);
    const autumn = akCouncilRows({ features: features() }, '2027-10-15');
    expect(autumn?.map((r) => r.termEnd)).toEqual(['2028', '2029', '2028', '2029']);
    expect(akCouncilSeats({ ...fixture(), now: new Date('2027-03-09') })).toHaveLength(7);
    // An older read kept past October 2027 no longer seats the terms that ended.
    expect(
      akCouncilSeats({ ...fixture(), now: new Date('2027-10-15') }).map((h) => h.name),
    ).toEqual(['Bailey Sample', 'Casey Tester', 'Eli Practice', 'Jules Test']);
  });
  it('places a city whose list writes its name in another case', () => {
    const rows = (
      akCouncilRows(
        {
          features: features('McGrath').map((f) => ({
            attributes: { ...f.attributes, EntityName: 'City of Mcgrath' },
          })),
        },
        day,
      ) ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(rows).toHaveLength(7);
    const base = fixture(),
      unit = { ...base.unit, name: 'McGrath city' };
    const holdings = akCouncilSeats({
      ...base,
      units: [unit],
      read: { ...base.read, payload: { ...base.read.payload, rows } },
    });
    expect(holdings).toHaveLength(7);
    expect(holdings[0]?.proof.quote).toContain('City of Mcgrath');
  });
  it('holds back only the city of a bad row and logs it without a name of a person', () => {
    const base = fixture();
    const otherUnit = {
      ...base.unit,
      name: 'Sample city',
      source_key: 'census:990124',
      census_id: '990124',
    };
    const otherBoard = {
      ...base.board,
      slug: 'ak-sample-council',
      source_key: 'ak-sample-council',
      title: 'Sample city City Council',
      jurisdiction_key: otherUnit.source_key,
      district_key: 'tiger:place:0200002',
    };
    const otherRef = {
      ...base.ref,
      slug: otherBoard.slug,
      jurisdiction_key: otherUnit.source_key,
      district_key: otherBoard.district_key,
    };
    const others = ['Harper Second', 'Indigo Second', 'Jordan Second'];
    const good = base.read.payload.rows;
    const sample = (
      akCouncilRows(
        {
          features: features('Sample', 3).map((f, i) => ({
            attributes: { ...f.attributes, OfficialName: others[i] ?? '' },
          })),
        },
        day,
      ) ?? []
    )
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const seats = (rows: typeof good) => {
      const { log, lines } = captureLogger();
      const holdings = akCouncilSeats({
        ...base,
        units: [base.unit, otherUnit],
        refs: [base.ref, otherRef],
        records: new Map([
          [base.board.slug, base.board],
          [otherBoard.slug, otherBoard],
        ]),
        read: { ...base.read, payload: { ...base.read.payload, rows } },
        log,
      });
      return { holdings, lines };
    };
    const whole = seats([...good, ...sample]);
    expect(whole.holdings).toHaveLength(10);
    expect(whole.lines).toEqual([]);

    // A receipt that no longer matches, a row without a name and an unknown office title.
    for (const patch of [{ quote: 'Changed' }, { name: null }, { office_title: 'Clerk' }]) {
      const { holdings, lines } = seats([
        ...good,
        ...sample.map((r, i) => (i === 0 ? { ...r, ...patch } : r)),
      ]);
      expect(holdings).toHaveLength(7);
      expect(new Set(holdings.map((h) => h.officeKey))).toEqual(new Set([base.board.slug]));
      expect(lines.map((l) => l.parsed)).toMatchObject([
        {
          level: 'warn',
          event: 'local.ak_councils_held',
          state: 'AK',
          rows: 3,
          offices: ['Sample city City Council'],
        },
      ]);
      expect(lines[0]?.raw).not.toMatch(/Harper|Indigo|Jordan|Second/);
    }

    // One person on two councils: neither city is seated on that evidence.
    const twice = seats([...good, ...sample, ...sample.map((r) => ({ ...r, unit_name: 'Third' }))]);
    expect(twice.holdings).toHaveLength(7);
    expect(twice.lines[0]?.parsed).toMatchObject({
      rows: 6,
      offices: ['Sample city City Council'],
    });
  });
  it('retains comma-suffix members and dotted/apostrophe cities while failing closed on collisions', () => {
    const suffixed = features("St. Mary's", 7).map((f, i) =>
      i === 0 ? { attributes: { ...f.attributes, OfficialName: 'Alex Example, Jr.' } } : f,
    );
    const parsed = akCouncilRows({ features: suffixed }, day);
    expect(parsed).toHaveLength(7);
    expect(parsed?.[0]?.holder).toMatchObject({ full: 'Alex Example, Jr.', suffix: 'jr' });
    for (const bad of ['Example, Alex', 'Alex Example, Esq.']) {
      const invalid = suffixed.map((f, i) =>
        i === 0 ? { attributes: { ...f.attributes, OfficialName: bad } } : f,
      );
      const result = akCouncilRows({ features: invalid }, day);
      expect(result).toHaveLength(6);
      expect(result?.some((r) => r.holder?.full === bad)).toBe(false);
    }
    const base = fixture(7);
    const saintUnit = { ...base.unit, name: 'Saint Marys city' };
    const saintBoard = { ...base.board, title: 'Saint Marys city City Council' };
    const rows = (parsed ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const saintInput = {
      ...base,
      units: [saintUnit],
      records: new Map([[saintBoard.slug, saintBoard]]),
      read: { ...base.read, payload: { ...base.read.payload, rows } },
    };
    expect(akCouncilSeats(saintInput)).toHaveLength(7);
    expect(
      akCouncilSeats({
        ...saintInput,
        units: [saintUnit, { ...saintUnit, source_key: 'census:990125', name: "St. Mary's city" }],
      }),
    ).toEqual([]);
  });
});
