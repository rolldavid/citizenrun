import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  AK_COUNCILS,
  akCouncilRows,
  akDirectoryRows,
  readAkCouncils,
} from '../../sources/state-local-rosters/ak-councils.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
  type ListedHolderRow,
} from '../s09-local.ts';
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
  it('reads selected office attributes transiently from layers 0, 7, and 8 and fails on a partial transfer', async () => {
    const { ctx } = harness({}, now);
    const seenUrls: string[] = [];
    const boroughMayorFeatures = [
      {
        attributes: {
          CommunityName: 'Example Borough',
          EntityName: 'Example Borough',
          OfficialPosition: 'Mayor',
          OfficialName: 'Morgan Harbor',
          TermEnds: 2029,
          AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
          Unrelated: 'omit@example.org',
        },
      },
    ];
    const cityMayorFeatures = [
      ...boroughMayorFeatures,
      {
        attributes: {
          CommunityName: 'Example',
          EntityName: 'City of Example',
          OfficialPosition: 'Mayor',
          OfficialName: 'Alex Example',
          TermEnds: 2028,
          AsOfDate: Date.parse('2026-12-09T09:00:00Z'),
          Unrelated: 'omit@example.org',
        },
      },
    ];
    const answer = await readAkCouncils({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://elsewhere.test/')).toBe(false);
          seenUrls.push(req.url.split('/query?')[0] ?? '');
          const params = new URL(req.url).searchParams;
          expect(params.get('returnGeometry')).toBe('false');
          expect(params.get('outFields')).toBe(
            'CommunityName,EntityName,OfficialPosition,TermEnds,AsOfDate,OfficialName',
          );
          const payload = req.url.startsWith(AK_COUNCILS.boroughMayorsUrl + '/query?')
            ? { features: boroughMayorFeatures }
            : req.url.startsWith(AK_COUNCILS.cityMayorsUrl + '/query?')
              ? { features: cityMayorFeatures }
              : { features: features() };
          const bytes = Buffer.from(JSON.stringify(payload));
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
    expect(seenUrls).toEqual([
      AK_COUNCILS.url,
      AK_COUNCILS.boroughMayorsUrl,
      AK_COUNCILS.cityMayorsUrl,
    ]);
    expect(answer.kind).toBe('ok');
    if (answer.kind === 'ok') {
      expect(answer.counts.documents).toBe(3);
      // Layer 7 borough mayor deduplicates against Layer 8; Layer 8 city mayor kept alongside Layer 0 council.
      expect(answer.rows).toHaveLength(9);
      expect(
        answer.rows.find((r) => r.unit.name === 'Example Borough' && r.officeTitle === 'Mayor')
          ?.sourceUrl,
      ).toBe(AK_COUNCILS.boroughMayorsUrl);
      expect(
        answer.rows.find((r) => r.unit.name === 'Example' && r.officeTitle === 'Mayor')?.sourceUrl,
      ).toBe(AK_COUNCILS.cityMayorsUrl);
    }
    expect(JSON.stringify(answer)).not.toMatch(/@|Unrelated/);
    for (const patch of [{ exceededTransferLimit: true }, { error: { code: 500 } }]) {
      expect(akCouncilRows({ features: features(), ...patch }, day)).toBeNull();
      expect(
        akDirectoryRows(
          {
            councils: { features: features() },
            boroughMayors: { features: boroughMayorFeatures, ...patch },
          },
          day,
        ),
      ).toBeNull();
    }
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
              h.termEnd !== null &&
              /^202[7-9]$/u.test(h.termEnd) &&
              h.termEndProof !== null &&
              h.termEndProof.source_url === h.proof.source_url &&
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

  it('places home-rule and Ketchikan schedules, unified boroughs, inverted borough names, and Anchorage listed members', () => {
    const asOfMs = Date.parse('2026-12-09T09:00:00Z');
    const fairbanksUnit = jurisdiction('census:100216', {
      name: 'Fairbanks city',
      state: 'AK',
      kind: 'city',
      census_active: true,
      census_id: '100216',
    });
    const ketchikanUnit = jurisdiction('census:160765', {
      name: 'Ketchikan city',
      state: 'AK',
      kind: 'city',
      census_active: true,
      census_id: '160765',
    });
    const sitkaUnit = jurisdiction('census:160787', {
      name: 'Sitka city and borough',
      state: 'AK',
      kind: 'city',
      census_active: true,
      census_id: '160787',
    });
    const wrangellUnit = jurisdiction('census:239781', {
      name: 'Wrangell city and borough',
      state: 'AK',
      kind: 'city',
      census_active: true,
      census_id: '239781',
    });
    const anchorageUnit = jurisdiction('census:194463', {
      name: 'Anchorage municipality',
      state: 'AK',
      kind: 'city',
      census_active: true,
      census_id: '194463',
    });
    const skagwayUnit = jurisdiction('census:219910', {
      name: 'Skagway Municipality',
      state: 'AK',
      kind: 'county',
      census_active: true,
      census_id: '219910',
    });
    const yakutatUnit = jurisdiction('census:213917', {
      name: 'Yakutat City and Borough',
      state: 'AK',
      kind: 'county',
      census_active: true,
      census_id: '213917',
    });

    const fairbanksCouncil = office('ak-fairbanks-council', {
      title: 'Fairbanks city City Council',
      office_type_id: 'city-council',
      jurisdiction_key: fairbanksUnit.source_key,
      district_key: 'tiger:place:0224230',
      seats: 6,
      body_size: 6,
      term_years: 3,
      partisan: false,
    });
    const fairbanksCouncilRef = officeRef(fairbanksCouncil.slug, {
      template_key: 'fairbanks-city-council',
      office_type_id: 'city-council',
      jurisdiction_key: fairbanksUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: fairbanksCouncil.district_key,
      seats: 6,
      body_size: 6,
      template_seats: 6,
      partisan: false,
      term_years: 3,
      schedule: 'ak_muni_charter',
      track_set: 'ak_muni_local',
    });
    const fairbanksMayor = office('ak-fairbanks-mayor', {
      title: 'Fairbanks city Mayor',
      office_type_id: 'mayor',
      jurisdiction_key: fairbanksUnit.source_key,
      district_key: 'tiger:place:0224230',
      seats: 1,
      body_size: 1,
      term_years: 3,
      partisan: false,
    });
    const fairbanksMayorRef = officeRef(fairbanksMayor.slug, {
      template_key: 'fairbanks-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: fairbanksUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: fairbanksMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: false,
      term_years: 3,
      schedule: 'ak_muni_charter',
      track_set: 'ak_muni_local',
    });

    const ketchikanCouncil = office('ak-ketchikan-council', {
      title: 'Ketchikan city City Council',
      office_type_id: 'city-council',
      jurisdiction_key: ketchikanUnit.source_key,
      district_key: 'tiger:place:0238970',
      seats: 7,
      body_size: 7,
      term_years: 3,
      partisan: null,
    });
    const ketchikanCouncilRef = officeRef(ketchikanCouncil.slug, {
      template_key: 'ketchikan-city-council',
      office_type_id: 'city-council',
      jurisdiction_key: ketchikanUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: ketchikanCouncil.district_key,
      seats: 7,
      body_size: 7,
      template_seats: 7,
      partisan: null,
      term_years: 3,
      schedule: 'ak_muni_ketchikan',
      track_set: 'ak_muni_local',
    });
    const ketchikanMayor = office('ak-ketchikan-mayor', {
      title: 'Ketchikan city Mayor',
      office_type_id: 'mayor',
      jurisdiction_key: ketchikanUnit.source_key,
      district_key: 'tiger:place:0238970',
      seats: 1,
      body_size: 1,
      term_years: 3,
      partisan: null,
    });
    const ketchikanMayorRef = officeRef(ketchikanMayor.slug, {
      template_key: 'ketchikan-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: ketchikanUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: ketchikanMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: null,
      term_years: 3,
      schedule: 'ak_muni_ketchikan',
      track_set: 'ak_muni_local',
    });

    const sitkaAssembly = office('ak-sitka-assembly', {
      title: 'Sitka city and borough Assembly',
      office_type_id: 'city-council',
      jurisdiction_key: sitkaUnit.source_key,
      district_key: 'tiger:place:0270540',
      seats: 6,
      body_size: 6,
      term_years: 3,
      partisan: false,
    });
    const sitkaAssemblyRef = officeRef(sitkaAssembly.slug, {
      template_key: 'sitka-assembly',
      office_type_id: 'city-council',
      jurisdiction_key: sitkaUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: sitkaAssembly.district_key,
      seats: 6,
      body_size: 6,
      template_seats: 6,
      partisan: false,
      term_years: 3,
      schedule: 'ak_muni_charter',
      track_set: 'ak_muni_local',
    });
    const sitkaMayor = office('ak-sitka-mayor', {
      title: 'Sitka city and borough Mayor',
      office_type_id: 'mayor',
      jurisdiction_key: sitkaUnit.source_key,
      district_key: 'tiger:place:0270540',
      seats: 1,
      body_size: 1,
      term_years: 2,
      partisan: false,
    });
    const sitkaMayorRef = officeRef(sitkaMayor.slug, {
      template_key: 'sitka-mayor',
      office_type_id: 'mayor',
      jurisdiction_key: sitkaUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: sitkaMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: false,
      term_years: 2,
      schedule: 'ak_muni_charter',
      track_set: 'ak_muni_local',
    });

    const wrangellAssembly = office('ak-wrangell-assembly', {
      title: 'Wrangell city and borough Governing Body',
      office_type_id: 'city-council',
      jurisdiction_key: wrangellUnit.source_key,
      district_key: 'tiger:place:0286380',
      seats: 6,
      body_size: 6,
      term_years: 3,
      partisan: null,
    });
    const wrangellAssemblyRef = officeRef(wrangellAssembly.slug, {
      template_key: 'city-governing-body',
      office_type_id: 'city-council',
      jurisdiction_key: wrangellUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: wrangellAssembly.district_key,
      seats: 6,
      body_size: 6,
      template_seats: 6,
      partisan: null,
      term_years: 3,
      schedule: 'ak_muni_charter',
      track_set: 'ak_muni_local',
    });

    const anchorageDistrictOffices = [1, 2, 3, 4, 5, 6].map((d) => {
      const o = office(`ak-anchorage-assembly-d${String(d)}`, {
        title: `Anchorage Assembly Member, District ${String(d)}`,
        office_type_id: 'county-commission',
        jurisdiction_key: anchorageUnit.source_key,
        district_key: `ak:anchorage:district-${String(d)}`,
        seats: 2,
        body_size: 12,
        term_years: 3,
        partisan: null,
      });
      const r = officeRef(o.slug, {
        template_key: 'anchorage-assembly',
        office_type_id: 'county-commission',
        jurisdiction_key: anchorageUnit.source_key,
        jurisdiction_kind: 'city',
        district_key: o.district_key,
        seats: 2,
        body_size: 12,
        template_seats: 2,
        partisan: null,
        term_years: 3,
        schedule: 'ak_county_anchorage',
        track_set: 'ak_county_anchorage',
      });
      return { o, r };
    });
    const anchorageMayor = office('ak-anchorage-mayor', {
      title: 'Mayor of Anchorage',
      office_type_id: 'county-executive',
      jurisdiction_key: anchorageUnit.source_key,
      district_key: 'tiger:place:0203000',
      seats: 1,
      body_size: 1,
      term_years: 3,
      partisan: null,
    });
    const anchorageMayorRef = officeRef(anchorageMayor.slug, {
      template_key: 'anchorage-mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: anchorageUnit.source_key,
      jurisdiction_kind: 'city',
      district_key: anchorageMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: null,
      term_years: 3,
      stagger_group: 'A',
      schedule: 'ak_county_anchorage',
      track_set: 'ak_county_anchorage',
    });

    const skagwayAssembly = office('ak-skagway-assembly', {
      title: 'Skagway Municipality Assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: skagwayUnit.source_key,
      district_key: 'tiger:county:02230',
      seats: 6,
      body_size: 6,
      term_years: 3,
      partisan: null,
    });
    const skagwayAssemblyRef = officeRef(skagwayAssembly.slug, {
      template_key: 'borough-assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: skagwayUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: skagwayAssembly.district_key,
      seats: 6,
      body_size: 6,
      template_seats: 6,
      partisan: null,
      term_years: 3,
      schedule: 'ak_county_regular',
      track_set: 'ak_county_regular',
    });
    const skagwayMayor = office('ak-skagway-mayor', {
      title: 'Skagway Municipality Mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: skagwayUnit.source_key,
      district_key: 'tiger:county:02230',
      seats: 1,
      body_size: 1,
      term_years: 3,
      partisan: null,
    });
    const skagwayMayorRef = officeRef(skagwayMayor.slug, {
      template_key: 'borough-mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: skagwayUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: skagwayMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: null,
      term_years: 3,
      schedule: 'ak_county_regular',
      track_set: 'ak_county_regular',
    });

    const yakutatAssembly = office('ak-yakutat-assembly', {
      title: 'Yakutat City and Borough Assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: yakutatUnit.source_key,
      district_key: 'tiger:county:02282',
      seats: 6,
      body_size: 6,
      term_years: 3,
      partisan: null,
    });
    const yakutatAssemblyRef = officeRef(yakutatAssembly.slug, {
      template_key: 'borough-assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: yakutatUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: yakutatAssembly.district_key,
      seats: 6,
      body_size: 6,
      template_seats: 6,
      partisan: null,
      term_years: 3,
      schedule: 'ak_county_regular',
      track_set: 'ak_county_regular',
    });

    const councilFeatures = [
      // Fairbanks (ak_muni_charter) with trailing space in one name
      {
        attributes: {
          CommunityName: 'Fairbanks',
          EntityName: 'City of Fairbanks',
          OfficialPosition: 'City Council',
          OfficialName: 'Avery North ',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      // Ketchikan (ak_muni_ketchikan) with parenthesized nickname
      {
        attributes: {
          CommunityName: 'Ketchikan',
          EntityName: 'City of Ketchikan',
          OfficialPosition: 'City Council',
          OfficialName: 'Richard (Dick) Coose',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      // Sitka (unified city unit, Borough Assembly -> city-council)
      {
        attributes: {
          CommunityName: 'Sitka',
          EntityName: 'City and Borough of Sitka',
          OfficialPosition: 'Borough Assembly',
          OfficialName: 'Quinn Sitka',
          TermEnds: 2029,
          AsOfDate: asOfMs,
        },
      },
      // Wrangell (unified city unit, Borough Assembly -> city-council)
      {
        attributes: {
          CommunityName: 'Wrangell',
          EntityName: 'City and Borough of Wrangell',
          OfficialPosition: 'Borough Assembly',
          OfficialName: 'Rowan Wrangell',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      // Anchorage (unified city unit, DCRA labels Assembly as "City Council", 6 by_district offices)
      ...['Anchorage One', 'Anchorage Two', 'Anchorage Three'].map((name) => ({
        attributes: {
          CommunityName: 'Anchorage',
          EntityName: 'Municipality of Anchorage',
          OfficialPosition: 'City Council',
          OfficialName: name,
          TermEnds: 2029,
          AsOfDate: asOfMs,
        },
      })),
      // Skagway (lowercase "municipality of Skagway" in Layer 0 -> Skagway Municipality county unit)
      {
        attributes: {
          CommunityName: 'Skagway',
          EntityName: 'municipality of Skagway',
          OfficialPosition: 'Borough Assembly',
          OfficialName: 'Taylor Skagway',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      // Yakutat (inverted county unit)
      {
        attributes: {
          CommunityName: 'Yakutat',
          EntityName: 'City and Borough of Yakutat',
          OfficialPosition: 'Borough Assembly',
          OfficialName: 'Jordan Yakutat',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
    ];
    const boroughMayorFeatures = [
      {
        attributes: {
          CommunityName: 'Anchorage',
          EntityName: 'Municipality of Anchorage',
          OfficialPosition: 'Mayor',
          OfficialName: 'Suzanne LaFrance',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Sitka',
          EntityName: 'City and Borough of Sitka',
          OfficialPosition: 'Mayor',
          OfficialName: 'Kevin Mosher',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Skagway',
          EntityName: 'Municipality of Skagway',
          OfficialPosition: 'Mayor',
          OfficialName: 'Orion Hanson',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
    ];
    const cityMayorFeatures = [
      ...boroughMayorFeatures,
      {
        attributes: {
          CommunityName: 'Fairbanks',
          EntityName: 'City of Fairbanks',
          OfficialPosition: 'Mayor',
          OfficialName: "Mindy O'Neall",
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Ketchikan',
          EntityName: 'City of Ketchikan',
          OfficialPosition: 'Mayor',
          OfficialName: 'Robert (Bob) Sivertsen',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
    ];

    const parsed = akDirectoryRows(
      {
        councils: { features: councilFeatures },
        boroughMayors: { features: boroughMayorFeatures },
        cityMayors: { features: cityMayorFeatures },
      },
      day,
    );
    expect(parsed).not.toBeNull();
    const storedRows = (parsed ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const allOffices = [
      fairbanksCouncil,
      fairbanksMayor,
      ketchikanCouncil,
      ketchikanMayor,
      sitkaAssembly,
      sitkaMayor,
      wrangellAssembly,
      ...anchorageDistrictOffices.map((x) => x.o),
      anchorageMayor,
      skagwayAssembly,
      skagwayMayor,
      yakutatAssembly,
    ];
    const allRefs = [
      fairbanksCouncilRef,
      fairbanksMayorRef,
      ketchikanCouncilRef,
      ketchikanMayorRef,
      sitkaAssemblyRef,
      sitkaMayorRef,
      wrangellAssemblyRef,
      ...anchorageDistrictOffices.map((x) => x.r),
      anchorageMayorRef,
      skagwayAssemblyRef,
      skagwayMayorRef,
      yakutatAssemblyRef,
    ];
    const listed: ListedHolderRow[] = [];
    const holdings = akCouncilSeats({
      read: { state: 'AK', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units: [
        fairbanksUnit,
        ketchikanUnit,
        sitkaUnit,
        wrangellUnit,
        anchorageUnit,
        skagwayUnit,
        yakutatUnit,
      ],
      refs: allRefs,
      records: new Map(allOffices.map((o) => [o.slug, o])),
      blocked: new Set(),
      listed,
    });

    expect(
      holdings
        .map((h): readonly [string, string, string | null] => [h.officeKey, h.name, h.termEnd])
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ['ak-anchorage-mayor', 'Suzanne LaFrance', '2027'],
      ['ak-fairbanks-council', 'Avery North', '2028'],
      ['ak-fairbanks-mayor', "Mindy O'Neall", '2028'],
      ['ak-ketchikan-council', 'Richard (Dick) Coose', '2027'],
      ['ak-ketchikan-mayor', 'Robert (Bob) Sivertsen', '2027'],
      ['ak-sitka-assembly', 'Quinn Sitka', '2029'],
      ['ak-sitka-mayor', 'Kevin Mosher', '2028'],
      ['ak-skagway-assembly', 'Taylor Skagway', '2028'],
      ['ak-skagway-mayor', 'Orion Hanson', '2027'],
      ['ak-wrangell-assembly', 'Rowan Wrangell', '2028'],
      ['ak-yakutat-assembly', 'Jordan Yakutat', '2027'],
    ]);
    // Anchorage Assembly members are never guessed onto a district; they land in listed with no district.
    expect(listed).toEqual([
      {
        source: 'directory',
        unit_key: anchorageUnit.source_key,
        office_key: null,
        name: 'Anchorage One',
        seat_label: null,
        reason: 'seat_unknown',
        source_url: AK_COUNCILS.url,
      },
      {
        source: 'directory',
        unit_key: anchorageUnit.source_key,
        office_key: null,
        name: 'Anchorage Two',
        seat_label: null,
        reason: 'seat_unknown',
        source_url: AK_COUNCILS.url,
      },
      {
        source: 'directory',
        unit_key: anchorageUnit.source_key,
        office_key: null,
        name: 'Anchorage Three',
        seat_label: null,
        reason: 'seat_unknown',
        source_url: AK_COUNCILS.url,
      },
    ]);
  });

  it('places second-class city mayors onto the city council with role Mayor under AS 29.20.230(b)', () => {
    const asOfMs = Date.parse('2026-12-09T09:00:00Z');
    const makeCity = (id: string, name: string, placeCode: string) => {
      const unit = jurisdiction(`census:${id}`, {
        name: `${name} city`,
        state: 'AK',
        kind: 'city',
        census_active: true,
        census_id: id,
      });
      const slug = `ak-${name.toLowerCase().replace(/\s+/g, '-')}-council`;
      const board = office(slug, {
        title: `${name} city City Council`,
        office_type_id: 'city-council',
        jurisdiction_key: unit.source_key,
        district_key: `tiger:place:02${placeCode}`,
        seats: 7,
        body_size: 7,
        term_years: 3,
        partisan: null,
      });
      const ref = officeRef(slug, {
        template_key: 'second-class-city-council-a-k',
        office_type_id: 'city-council',
        jurisdiction_key: unit.source_key,
        jurisdiction_kind: 'city',
        district_key: board.district_key,
        seats: 7,
        body_size: 7,
        template_seats: 7,
        partisan: null,
        term_years: 3,
        schedule: 'ak_muni_regular',
        track_set: 'ak_muni_local',
      });
      return { unit, board, ref };
    };
    // 1) Angoon: mayor already listed on Layer 0 council -> keeps single seat with role Mayor.
    const angoon = makeCity('990301', 'Angoon', '03440');
    // 2) Hooper Bay: mayor not in Layer 0 council rows, free seat available -> added with role Mayor.
    const hooper = makeCity('990302', 'Hooper Bay', '33470');
    // 3) Quinhagak: no running Layer 0 council rows, only Layer 8 mayor -> added with role Mayor.
    const quinhagak = makeCity('990303', 'Quinhagak', '64600');
    // 4) Adak: council already full (7/7), Layer 8 mayor spelled differently -> never exceeds 7 seats.
    const adak = makeCity('990304', 'Adak', '00065');

    const councilFeatures = [
      {
        attributes: {
          CommunityName: 'Angoon',
          EntityName: 'City of Angoon',
          OfficialPosition: 'City Council',
          OfficialName: 'Peter Duncan',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Angoon',
          EntityName: 'City of Angoon',
          OfficialPosition: 'Mayor',
          OfficialName: 'Peter Duncan',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Angoon',
          EntityName: 'City of Angoon',
          OfficialPosition: 'City Council',
          OfficialName: 'Sam Angoon',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Hooper Bay',
          EntityName: 'City of Hooper Bay',
          OfficialPosition: 'City Council',
          OfficialName: 'Dana Hooper',
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Quinhagak',
          EntityName: 'City of Quinhagak',
          OfficialPosition: 'City Council',
          OfficialName: 'Expired Member',
          TermEnds: 2026,
          AsOfDate: asOfMs,
        },
      },
      ...[
        'One Adak',
        'Two Adak',
        'Three Adak',
        'Four Adak',
        'Five Adak',
        'Six Adak',
        'Cody Brons',
      ].map((name) => ({
        attributes: {
          CommunityName: 'Adak',
          EntityName: 'City of Adak',
          OfficialPosition: 'City Council',
          OfficialName: name,
          TermEnds: 2028,
          AsOfDate: asOfMs,
        },
      })),
    ];
    const cityMayorFeatures = [
      {
        attributes: {
          CommunityName: 'Angoon',
          EntityName: 'City of Angoon',
          OfficialPosition: 'Mayor',
          OfficialName: 'Peter Duncan',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Hooper Bay',
          EntityName: 'City of Hooper Bay',
          OfficialPosition: 'Mayor',
          OfficialName: 'Jonathan Smith',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Quinhagak',
          EntityName: 'City of Quinhagak',
          OfficialPosition: 'Mayor',
          OfficialName: 'Jerilyn Kelly',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
      {
        attributes: {
          CommunityName: 'Adak',
          EntityName: 'City of Adak',
          OfficialPosition: 'Mayor',
          OfficialName: 'Codi Brons',
          TermEnds: 2027,
          AsOfDate: asOfMs,
        },
      },
    ];

    const parsed = akDirectoryRows(
      { councils: { features: councilFeatures }, cityMayors: { features: cityMayorFeatures } },
      day,
    );
    expect(parsed).not.toBeNull();
    const storedRows = (parsed ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const cities = [angoon, hooper, quinhagak, adak];
    const holdings = akCouncilSeats({
      read: { state: 'AK', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units: cities.map((c) => c.unit),
      refs: cities.map((c) => c.ref),
      records: new Map(cities.map((c) => [c.board.slug, c.board])),
      blocked: new Set(),
    });

    // Angoon: 2 council seats, Peter Duncan tagged role 'Mayor' without duplicating.
    expect(
      holdings
        .filter((h) => h.officeKey === angoon.board.slug)
        .map((h) => [h.name, h.role ?? null, h.termEnd]),
    ).toEqual([
      ['Peter Duncan', 'Mayor', '2028'],
      ['Sam Angoon', null, '2028'],
    ]);
    // Hooper Bay: mayor added to free council seat with role 'Mayor'.
    expect(
      holdings
        .filter((h) => h.officeKey === hooper.board.slug)
        .map((h) => [h.name, h.role ?? null, h.termEnd]),
    ).toEqual([
      ['Dana Hooper', null, '2028'],
      ['Jonathan Smith', 'Mayor', '2027'],
    ]);
    // Quinhagak: Layer 8 mayor fills 1 free seat with role 'Mayor' even with 0 running Layer 0 rows.
    expect(
      holdings
        .filter((h) => h.officeKey === quinhagak.board.slug)
        .map((h) => [h.name, h.role ?? null, h.termEnd]),
    ).toEqual([['Jerilyn Kelly', 'Mayor', '2027']]);
    // Adak: already full (7/7), keeps all 7 council members and does not add an 8th seat.
    expect(holdings.filter((h) => h.officeKey === adak.board.slug)).toHaveLength(7);
  });

  it('seats an elected borough mayor even when Layer 0 still carries an over-capacity assembly row for the same person', () => {
    const asOfMs = Date.parse('2026-12-09T09:00:00Z');
    const denaliUnit = jurisdiction('census:122699', {
      name: 'Denali Borough',
      state: 'AK',
      kind: 'county',
      census_active: true,
      census_id: '122699',
    });
    const denaliAssembly = office('ak-denali-assembly', {
      title: 'Denali Borough Assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: denaliUnit.source_key,
      district_key: 'tiger:county:02068',
      seats: 7,
      body_size: 7,
      term_years: 3,
      partisan: null,
    });
    const denaliAssemblyRef = officeRef(denaliAssembly.slug, {
      template_key: 'borough-assembly',
      office_type_id: 'county-commission',
      jurisdiction_key: denaliUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: denaliAssembly.district_key,
      seats: 7,
      body_size: 7,
      template_seats: 7,
      partisan: null,
      term_years: 3,
      schedule: 'ak_county_regular',
      track_set: 'ak_county_regular',
    });
    const denaliMayor = office('ak-denali-mayor', {
      title: 'Denali Borough Mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: denaliUnit.source_key,
      district_key: 'tiger:county:02068',
      seats: 1,
      body_size: 1,
      term_years: 3,
      partisan: null,
    });
    const denaliMayorRef = officeRef(denaliMayor.slug, {
      template_key: 'borough-mayor',
      office_type_id: 'county-executive',
      jurisdiction_key: denaliUnit.source_key,
      jurisdiction_kind: 'county',
      district_key: denaliMayor.district_key,
      seats: 1,
      body_size: 1,
      template_seats: 1,
      partisan: null,
      term_years: 3,
      schedule: 'ak_county_regular',
      track_set: 'ak_county_regular',
    });

    const parsed = akDirectoryRows(
      {
        councils: {
          features: [
            'Chris Noel',
            'Denali Two',
            'Denali Three',
            'Denali Four',
            'Denali Five',
            'Denali Six',
            'Denali Seven',
            'Denali Eight',
          ].map((name) => ({
            attributes: {
              CommunityName: 'Denali Borough',
              EntityName: 'Denali Borough',
              OfficialPosition: 'Borough Assembly',
              OfficialName: name,
              TermEnds: 2029,
              AsOfDate: asOfMs,
            },
          })),
        },
        boroughMayors: {
          features: [
            {
              attributes: {
                CommunityName: 'Denali Borough',
                EntityName: 'Denali Borough',
                OfficialPosition: 'Mayor',
                OfficialName: 'Chris Noel',
                TermEnds: 2029,
                AsOfDate: asOfMs,
              },
            },
          ],
        },
      },
      day,
    );
    const storedRows = (parsed ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const payload = StoredDirectoriesSchema.parse({
      rows: storedRows,
      outcomes: { [key]: 'ok' },
      attempted_at: { [key]: at },
    });
    const holdings = akCouncilSeats({
      read: { state: 'AK', source: 'directories', read_on: day, read_at: at, payload },
      now,
      units: [denaliUnit],
      refs: [denaliAssemblyRef, denaliMayorRef],
      records: new Map([
        [denaliAssembly.slug, denaliAssembly],
        [denaliMayor.slug, denaliMayor],
      ]),
      blocked: new Set(),
    });
    // 8 assembly rows > 7 seats skipped safely; Mayor Chris Noel still seats cleanly.
    expect(holdings.map((h) => [h.officeKey, h.name, h.termEnd])).toEqual([
      ['ak-denali-mayor', 'Chris Noel', '2029'],
    ]);
  });

  it('keeps a person who sits on both a borough assembly/mayor and a city council/mayor inside that borough, while holding unrelated multi-place collisions', () => {
    const asOfMs = Date.parse('2026-12-09T09:00:00Z');
    const parsed = akDirectoryRows(
      {
        councils: {
          features: [
            // Lawful dual office: Sand Point city council + Aleutians East Borough assembly (city inside borough).
            {
              attributes: {
                CommunityName: 'Sand Point',
                EntityName: 'City of Sand Point',
                OfficialPosition: 'City Council',
                OfficialName: 'Jordan Harbor',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
            {
              attributes: {
                CommunityName: 'Aleutians East Borough',
                EntityName: 'Aleutians East Borough',
                OfficialPosition: 'Borough Assembly',
                OfficialName: 'Jordan Harbor',
                TermEnds: 2029,
                AsOfDate: asOfMs,
              },
            },
            // Lawful three-row dual office: Saxman mayor + council + Ketchikan Gateway Borough assembly.
            {
              attributes: {
                CommunityName: 'Saxman',
                EntityName: 'City of Saxman',
                OfficialPosition: 'City Council',
                OfficialName: 'Taylor Cove',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
            {
              attributes: {
                CommunityName: 'Ketchikan Gateway Borough',
                EntityName: 'Ketchikan Gateway Borough',
                OfficialPosition: 'Borough Assembly',
                OfficialName: 'Taylor Cove',
                TermEnds: 2029,
                AsOfDate: asOfMs,
              },
            },
            // Ambiguous: same name in two different cities (must still be dropped from both).
            {
              attributes: {
                CommunityName: 'Palmer',
                EntityName: 'City of Palmer',
                OfficialPosition: 'City Council',
                OfficialName: 'Morgan Drift',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
            {
              attributes: {
                CommunityName: 'Wasilla',
                EntityName: 'City of Wasilla',
                OfficialPosition: 'City Council',
                OfficialName: 'Morgan Drift',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
            // Ambiguous: city and non-enclosing borough (Homer is in Kenai Peninsula, not Kodiak Island).
            {
              attributes: {
                CommunityName: 'Homer',
                EntityName: 'City of Homer',
                OfficialPosition: 'City Council',
                OfficialName: 'Casey Ridge',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
            {
              attributes: {
                CommunityName: 'Kodiak Island Borough',
                EntityName: 'Kodiak Island Borough',
                OfficialPosition: 'Borough Assembly',
                OfficialName: 'Casey Ridge',
                TermEnds: 2029,
                AsOfDate: asOfMs,
              },
            },
          ],
        },
        cityMayors: {
          features: [
            {
              attributes: {
                CommunityName: 'Saxman',
                EntityName: 'City of Saxman',
                OfficialPosition: 'Mayor',
                OfficialName: 'Taylor Cove',
                TermEnds: 2028,
                AsOfDate: asOfMs,
              },
            },
          ],
        },
      },
      day,
    );
    expect(
      (parsed ?? [])
        .map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full])
        .sort(
          (a, b) =>
            String(a[3]).localeCompare(String(b[3])) || String(a[0]).localeCompare(String(b[0])),
        ),
    ).toEqual([
      ['Aleutians East Borough', 'county', 'Borough Assembly', 'Jordan Harbor'],
      ['Sand Point', 'city', 'City Council', 'Jordan Harbor'],
      ['Ketchikan Gateway Borough', 'county', 'Borough Assembly', 'Taylor Cove'],
      ['Saxman', 'city', 'City Council', 'Taylor Cove'],
      ['Saxman', 'city', 'Mayor', 'Taylor Cove'],
    ]);
  });
});
