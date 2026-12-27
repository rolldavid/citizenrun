import { describe, expect, it } from 'vitest';
import { NO_FETCHER } from '../lib/runner.ts';
import { loadSlugRegistry, saveSlugRegistry } from '../lib/slug.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { emptyRows } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import {
  PRECINCT_RAMP_CHECK,
  SLUG_CLASH_STOP,
  clashesToLeaveOut,
  copyStage1Checks,
  failureCounts,
  integrityCheck,
  manifestCheck,
  personalDataCheck,
  precinctRampCheck,
  updateSlugRegistries,
} from './checks.ts';
import type { CheckResult, OfficeSlugClash } from './checks.ts';
import type { BundleInputs } from './inputs.ts';
import {
  alias,
  district,
  election,
  geometry,
  holder,
  jurisdiction,
  office,
  officeRef,
  payYear,
  person,
  power,
  stageMeta,
  stateInputs,
  track,
} from './testing/rows.ts';

function rowsWith(extra: Partial<AssembledRows>): AssembledRows {
  return { ...emptyRows(), ...extra };
}

function clash(n: number): OfficeSlugClash {
  return {
    slug: `zz-seat-${String(n)}`,
    identity: `census:1|new-seat-${String(n)}|tiger:place:1`,
    heldBy: `census:1|old-seat-${String(n)}|tiger:place:1`,
  };
}

function slugFailure(
  failures: Record<string, number>,
  clashes: readonly OfficeSlugClash[],
): CheckResult {
  return { name: 'slug_unique', passed: false, detail: 'fixture', failures, clashes };
}

/** A small bundle whose keys all resolve. */
function sound(): AssembledRows {
  return rowsWith({
    jurisdictions: [
      jurisdiction('state:ZZ', { kind: 'state' }),
      jurisdiction('census:1', { parent_key: 'state:ZZ' }),
    ],
    districts: [
      district('tiger:state:99'),
      district('county_approx:census:1', {
        jurisdiction_key: 'census:1',
        geometry_quality: 'county_approx',
        geom_hash: 'c'.repeat(64),
      }),
    ],
    district_fallbacks: [
      {
        source_key: 'county_approx:census:1|tiger:state:99',
        district_key: 'county_approx:census:1',
        via_district_key: 'tiger:state:99',
      },
    ],
    offices: [office('zz-a', { where_to_file: 'Fixture Board of Elections, 123 Main Street' })],
    office_pay_years: [payYear('zz-a')],
    office_powers: [power('zz-a', 'budget')],
    elections: [election('zz-a', '2027-11-02')],
    filing_tracks: [track('zz-a|2027-11-02|general|')],
    people: [person('bioguide:Z000001')],
    person_aliases: [alias('bioguide:Z000001', 'Fix Person')],
    officeholders: [holder('zz-a', 'bioguide:Z000001')],
  });
}

function shapes(): Map<string, ReturnType<typeof geometry>> {
  return new Map([
    ['tiger:state:99', geometry('tiger:state:99')],
    [
      'county_approx:census:1',
      geometry('county_approx:census:1', {
        lookup_wkb: null,
        display_wkb: null,
        geom_hash: 'c'.repeat(64),
      }),
    ],
  ]);
}

describe('personalDataCheck', () => {
  it('finds a phone number in an alias and a PO box in a person name', () => {
    const rows = rowsWith({
      people: [
        person('bioguide:Z000001', { name: 'Fixture PO Box 12' }),
        person('bioguide:Z000002'),
      ],
      person_aliases: [alias('bioguide:Z000002', 'Fixture 919-555-0100')],
    });
    const check = personalDataCheck(rows);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('people:bioguide:Z000001');
    expect(check.detail).toContain('person_aliases:bioguide:Z000002|Fixture 919-555-0100');
    expect(check.detail).toMatch(/^matches=2 /);
    expect(check.failures).toEqual({ people: 1, person_aliases: 1 });
  });

  it('scans nested strings, the photo record among them', () => {
    const rows = rowsWith({
      people: [
        person('bioguide:Z000003', {
          photo: {
            asset: `../../assets/photos/${'b'.repeat(64)}.jpg`,
            width: 1,
            height: 1,
            source_url: 'https://example.test/p',
            author: 'fixture@example.test',
            license: 'CC0-1.0',
            license_url: 'https://example.test/l',
            credit_text: 'Fixture',
            modified: false,
            retrieved_at: '2026-11-01T00:00:00.000Z',
          },
        }),
      ],
    });
    expect(personalDataCheck(rows).passed).toBe(false);
  });

  it('reads every file the loader scans whole', () => {
    const pay = { ...payYear('zz-board'), quote: 'Fixture 919-555-0100' };
    expect(personalDataCheck(rowsWith({ office_pay_years: [pay] })).failures).toEqual({
      office_pay_years: 1,
    });
    const committee = {
      source_key: 'fixture-committee',
      state: 'ZZ',
      chamber: 'upper' as const,
      name: 'Fixture Committee, PO Box 12',
      parent_key: null,
      website: null,
      source_url: 'https://example.test/pages/9195550100',
    };
    expect(personalDataCheck(rowsWith({ legislative_committees: [committee] })).passed).toBe(false);
    expect(
      personalDataCheck(
        rowsWith({ legislative_committees: [{ ...committee, name: 'Fixture Committee' }] }),
      ).passed,
    ).toBe(true);
  });

  it('passes where_to_file text with an address', () => {
    const check = personalDataCheck(sound());
    expect(check).toEqual({ name: 'personal_data', passed: true, detail: 'matches=0' });
  });
});

describe('integrityCheck', () => {
  it('passes a bundle whose keys resolve', () => {
    const check = integrityCheck(sound(), shapes());
    expect(check).toMatchObject({ name: 'referential_integrity', passed: true });
    expect(check.failures).toBeUndefined();
  });

  it.each<[string, (rows: AssembledRows) => void]>([
    [
      'jurisdictions.parent_key',
      (r) => {
        r.jurisdictions[1] = jurisdiction('census:1', { parent_key: 'state:XX' });
      },
    ],
    [
      'districts.jurisdiction_key',
      (r) => {
        r.districts[0] = district('tiger:state:99', { jurisdiction_key: 'census:9' });
      },
    ],
    [
      'district_fallbacks.district_key',
      (r) => {
        r.district_fallbacks[0] = {
          source_key: 'x|tiger:state:99',
          district_key: 'x',
          via_district_key: 'tiger:state:99',
        };
      },
    ],
    [
      'district_fallbacks.via_district_key',
      (r) => {
        r.district_fallbacks[0] = {
          source_key: 'county_approx:census:1|y',
          district_key: 'county_approx:census:1',
          via_district_key: 'y',
        };
      },
    ],
    [
      'district_fallbacks.via_not_exact',
      (r) => {
        r.district_fallbacks[0] = {
          source_key: 'a|county_approx:census:1',
          district_key: 'county_approx:census:1',
          via_district_key: 'county_approx:census:1',
        };
      },
    ],
    [
      'offices.jurisdiction_key',
      (r) => {
        r.offices[0] = office('zz-a', { jurisdiction_key: 'census:9' });
      },
    ],
    [
      'offices.district_key',
      (r) => {
        r.offices[0] = office('zz-a', { district_key: 'tiger:county:99999' });
      },
    ],
    [
      'office_pay_years.office_key',
      (r) => {
        r.office_pay_years[0] = payYear('zz-b');
      },
    ],
    [
      'duplicate.office_pay_years',
      (r) => {
        r.office_pay_years.push(payYear('zz-a'));
      },
    ],
    [
      'office_powers.office_key',
      (r) => {
        r.office_powers[0] = power('zz-b', 'budget');
      },
    ],
    [
      'elections.office_key',
      (r) => {
        r.elections[0] = election('zz-b', '2027-11-02');
      },
    ],
    [
      'filing_tracks.election_key',
      (r) => {
        r.filing_tracks[0] = track('zz-b|2027-11-02|general|');
      },
    ],
    [
      'officeholders.office_key',
      (r) => {
        r.officeholders[0] = holder('zz-b', 'bioguide:Z000001');
      },
    ],
    [
      'officeholders.person_key',
      (r) => {
        r.officeholders[0] = holder('zz-a', 'bioguide:Z000009');
      },
    ],
    [
      'person_aliases.person_key',
      (r) => {
        r.person_aliases[0] = alias('bioguide:Z000009', 'Fix');
      },
    ],
    [
      'geometry.missing',
      (r) => {
        r.districts.push(district('tiger:county:99001'));
      },
    ],
    [
      'duplicate.offices',
      (r) => {
        r.offices.push(office('zz-a'));
      },
    ],
  ])('finds a dangling or repeated key: %s', (kind, change) => {
    const rows = sound();
    change(rows);
    const check = integrityCheck(rows, shapes());
    expect(check.passed).toBe(false);
    expect(check.detail).toContain(`${kind}=1`);
  });

  it("finds a district whose geom_hash differs from its geometry row's", () => {
    const geo = shapes();
    geo.set('tiger:state:99', geometry('tiger:state:99', { geom_hash: 'd'.repeat(64) }));
    expect(integrityCheck(sound(), geo).detail).toContain('geometry.geom_hash=1 (tiger:state:99)');
  });

  it('finds an exact district without WKB and an approximate one with it', () => {
    const geo = shapes();
    geo.set('tiger:state:99', geometry('tiger:state:99', { display_wkb: null }));
    geo.set(
      'county_approx:census:1',
      geometry('county_approx:census:1', { geom_hash: 'c'.repeat(64) }),
    );
    expect(integrityCheck(sound(), geo).detail).toContain('geometry.wkb=2');
  });
});

describe('copyStage1Checks', () => {
  function bundleInputs(extra: Partial<BundleInputs>): BundleInputs {
    return {
      states: [],
      missing: [],
      zipCentroids: [],
      zipMeta: null,
      givenNameAliases: [],
      givenNameMeta: null,
      listingWebsites: new Map(),
      boundarySources: [],
      ...extra,
    };
  }

  it('passes when every state passed and fails a check a newer failure names', () => {
    const passing = bundleInputs({ states: [stateInputs()] });
    expect(copyStage1Checks(passing).map((c) => [c.name, c.passed])).toEqual([
      ['listing_header', true],
      ['unit_counts', true],
      ['join_rate', true],
      ['geometry_valid:ZZ', true],
    ]);
    const failing = bundleInputs({
      states: [
        stateInputs({
          base: {
            meta: stageMeta('s01-base', 'ZZ', { finished_at: '2026-11-01T00:00:00.000Z' }),
            failure: {
              runId: 'r2',
              finishedAt: '2026-11-02T00:00:00.000Z',
              failedChecks: ['join_rate', 'geometry_valid:ZZ'],
              error: null,
            },
          },
        }),
      ],
    });
    const checks = copyStage1Checks(failing);
    expect(checks.find((c) => c.name === 'join_rate')).toMatchObject({
      passed: false,
      detail: 'states=1 failing=ZZ',
    });
    expect(checks.find((c) => c.name === 'geometry_valid:ZZ')?.passed).toBe(false);
    expect(checks.find((c) => c.name === 'unit_counts')?.passed).toBe(true);
  });

  it('an older failure does not count', () => {
    const older = bundleInputs({
      states: [
        stateInputs({
          base: {
            meta: stageMeta('s01-base', 'ZZ', { finished_at: '2026-11-03T00:00:00.000Z' }),
            failure: {
              runId: 'r1',
              finishedAt: '2026-11-02T00:00:00.000Z',
              failedChecks: ['join_rate'],
              error: null,
            },
          },
        }),
      ],
    });
    expect(copyStage1Checks(older).every((c) => c.passed)).toBe(true);
  });

  it('a state left out of the bundle does not fail its checks', () => {
    const inputs = bundleInputs({
      states: [stateInputs()],
      missing: [
        {
          state: 'ZY',
          failure: {
            runId: 'r3',
            finishedAt: '2026-11-02T00:00:00.000Z',
            failedChecks: ['join_rate'],
            error: null,
          },
        },
      ],
    });
    const checks = copyStage1Checks(inputs);
    expect(checks.find((c) => c.name === 'join_rate')).toMatchObject({
      passed: true,
      detail: 'states=1 failing=',
    });
    expect(checks.map((c) => c.name)).toEqual([
      'listing_header',
      'unit_counts',
      'join_rate',
      'geometry_valid:ZZ',
    ]);
  });
});

describe('district registrations', () => {
  function registration(district: string, asOf = '2024-11-05') {
    return {
      source_key: `${district}|${asOf}|eavs`,
      district_key: district,
      as_of: asOf,
      registered: 100,
      active: 90,
      basis: 'eavs' as const,
      source_url: 'https://example.test/zz/registration',
      quote: null,
      checked_at: '2026-11-01T00:00:00.000Z',
    };
  }

  it('a registration row of a district in the bundle passes', () => {
    const rows = { ...sound(), district_registrations: [registration('tiger:state:99')] };
    expect(integrityCheck(rows, shapes()).passed).toBe(true);
  });

  it('a registration row whose district is absent fails integrity', () => {
    const rows = { ...sound(), district_registrations: [registration('tiger:county:99001')] };
    const result = integrityCheck(rows, shapes());
    expect(result.passed).toBe(false);
    expect(result.detail).toBe(
      'district_registrations.district_key=1 (tiger:county:99001|2024-11-05|eavs)',
    );
    expect(result.failures).toEqual({ 'district_registrations.district_key': 1 });
  });

  it('a registration key twice fails integrity', () => {
    const rows = {
      ...sound(),
      district_registrations: [registration('tiger:state:99'), registration('tiger:state:99')],
    };
    expect(integrityCheck(rows, shapes()).detail).toContain('duplicate.district_registrations=1');
  });
});

describe('failureCounts', () => {
  it('gives each failed check its count and kinds, and no key or value', () => {
    const rows = rowsWith({
      ...sound(),
      people: [
        person('bioguide:Z000001', { name: 'Fixture PO Box 12' }),
        person('bioguide:Z000001'),
      ],
    });
    const results = [personalDataCheck(rows), integrityCheck(rows, shapes())];
    const counts = failureCounts(
      ['template_valid:ZZ', 'personal_data', 'referential_integrity'],
      [...results, { name: 'slug_unique', passed: true, detail: 'collisions=0' }],
    );
    expect(counts).toEqual([
      { check: 'template_valid:ZZ', count: null, kinds: {} },
      { check: 'personal_data', count: 1, kinds: { people: 1 } },
      { check: 'referential_integrity', count: 1, kinds: { 'duplicate.people': 1 } },
    ]);
    const text = JSON.stringify(counts);
    expect(text).not.toContain('Z000001');
    expect(text).not.toContain('PO Box');
  });

  it('names the first 20 clashing offices with both identities', () => {
    const clashes = Array.from({ length: 21 }, (_, i) => clash(i + 1));
    const [counts] = failureCounts(
      ['slug_unique'],
      [slugFailure({ 'offices.taken': 21 }, clashes)],
    );
    expect(counts).toMatchObject({ count: 21, kinds: { 'offices.taken': 21 } });
    expect(counts?.offices).toHaveLength(20);
    expect(counts?.offices?.[0]).toEqual({
      slug: 'zz seat 1',
      identity: 'census:1|new seat 1|tiger:place:1',
      held_by: 'census:1|old seat 1|tiger:place:1',
    });
  });

  it('a passing check keeps the manifest form', () => {
    expect(manifestCheck({ ...personalDataCheck(sound()), failures: { people: 0 } })).toEqual({
      name: 'personal_data',
      passed: true,
      detail: 'matches=0',
    });
  });
});

describe('precinct_ramp', () => {
  it('precinct_ramp records the counts', () => {
    expect(
      precinctRampCheck({ previous: 40_000, bundle: 98_500, held: ['TX', 'PA', 'NY'] }),
    ).toEqual({
      name: PRECINCT_RAMP_CHECK,
      passed: true,
      detail: 'previous=40000 bundle=98500 held=TX,PA,NY',
    });
    expect(precinctRampCheck({ previous: 0, bundle: 0, held: [] })).toEqual({
      name: 'precinct_ramp',
      passed: true,
      detail: 'previous=0 bundle=0 held=none',
    });
  });
});

describe('updateSlugRegistries', () => {
  it('passes slug_unique and retires the old identity on 1-to-1 office slug transfers', async () => {
    const bucket = createMemoryBucket();
    await saveSlugRegistry(
      bucket,
      'offices',
      new Map([
        [
          'census:160771|second-class-city-council|tiger:place:0201090',
          'ak-akhiok-city-city-council',
        ],
        ['census:204228|placeholder|tiger:place:1375160', 'ga-sylvester-city'],
      ]),
    );
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-12-25T00:00:00.000Z'),
      runId: 'test-slug-transfer',
    });
    const refs = new Map([
      [
        'ak-akhiok-city-city-council',
        officeRef('ak-akhiok-city-city-council', {
          identity: 'census:160771|second-class-city-council-small-a-k|tiger:place:0201090',
          jurisdiction_key: 'census:160771',
          jurisdiction_kind: 'city',
          district_key: 'tiger:place:0201090',
          office_type_id: 'city-council',
        }),
      ],
      [
        'ga-sylvester-city',
        officeRef('ga-sylvester-city', {
          identity: 'census:204228|city-council|tiger:place:1375160',
          jurisdiction_key: 'census:204228',
          jurisdiction_kind: 'city',
          district_key: 'tiger:place:1375160',
          office_type_id: 'city-council',
        }),
      ],
    ]);
    const check = await updateSlugRegistries(ctx, refs, [], false, {
      offices: [
        office('ak-akhiok-city-city-council', {
          jurisdiction_key: 'census:160771',
          district_key: 'tiger:place:0201090',
          office_type_id: 'city-council',
          title: 'Akhiok City City Council',
        }),
        office('ga-sylvester-city', {
          jurisdiction_key: 'census:204228',
          district_key: 'tiger:place:1375160',
          office_type_id: 'city-council',
          title: 'Sylvester City City Council',
        }),
      ],
      jurisdictions: [
        jurisdiction('census:160771', { kind: 'city', name: 'Akhiok City', state: 'AK' }),
        jurisdiction('census:204228', { kind: 'city', name: 'Sylvester City', state: 'GA' }),
      ],
    });
    expect(check).toEqual({ name: 'slug_unique', passed: true, detail: 'collisions=0' });
    const saved = await loadSlugRegistry(bucket, 'offices');
    expect(saved.has('census:160771|second-class-city-council|tiger:place:0201090')).toBe(false);
    expect(saved.get('census:160771|second-class-city-council-small-a-k|tiger:place:0201090')).toBe(
      'ak-akhiok-city-city-council',
    );
    expect(saved.has('census:204228|placeholder|tiger:place:1375160')).toBe(false);
    expect(saved.get('census:204228|city-council|tiger:place:1375160')).toBe('ga-sylvester-city');
  });

  it('rejects a slug reuse that violates the 1-to-1 same-land compatible-type guardrails', async () => {
    const bucket = createMemoryBucket();
    await saveSlugRegistry(
      bucket,
      'offices',
      new Map([['census:1|mayor|tiger:place:1', 'zz-alpha-mayor']]),
    );
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-12-25T00:00:00.000Z'),
      runId: 'test-slug-reject',
    });
    const refs = new Map([
      [
        'zz-alpha-mayor',
        officeRef('zz-alpha-mayor', {
          identity: 'census:1|sheriff|tiger:place:1',
          jurisdiction_key: 'census:1',
          jurisdiction_kind: 'city',
          district_key: 'tiger:place:1',
          office_type_id: 'sheriff',
        }),
      ],
    ]);
    const check = await updateSlugRegistries(ctx, refs, [], false, {
      offices: [
        office('zz-alpha-mayor', {
          jurisdiction_key: 'census:1',
          district_key: 'tiger:place:1',
          office_type_id: 'sheriff',
          title: 'Alpha Sheriff',
        }),
      ],
      jurisdictions: [jurisdiction('census:1', { kind: 'city', name: 'Alpha', state: 'ZZ' })],
    });
    expect(check.passed).toBe(false);
    expect(check.failures).toEqual({ 'offices.taken': 1 });
    const saved = await loadSlugRegistry(bucket, 'offices');
    expect(saved.get('census:1|mayor|tiger:place:1')).toBe('zz-alpha-mayor');
    expect(saved.has('census:1|sheriff|tiger:place:1')).toBe(false);
  });

  const LAND = 'tiger:place:1';
  const OLD = `census:1|council-old|${LAND}`;
  const NEW = `census:1|council-new|${LAND}`;
  const SECOND = `census:1|council-second|${LAND}`;
  const COUNCIL = 'zz-alpha-city-council';

  /** The check over city council offices of one land, with `COUNCIL` registered to `OLD`. */
  async function councils(
    offices: readonly {
      slug: string;
      identity: string;
      slug_from?: string;
      title?: string;
    }[],
    registered: readonly (readonly [string, string])[] = [[OLD, COUNCIL]],
  ) {
    const bucket = createMemoryBucket();
    await saveSlugRegistry(bucket, 'offices', new Map(registered));
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-12-26T00:00:00.000Z'),
      runId: 'test-slug-replay',
    });
    const place = {
      jurisdiction_key: 'census:1',
      district_key: LAND,
      office_type_id: 'city-council',
    };
    const check = await updateSlugRegistries(
      ctx,
      new Map(
        offices.map(({ slug, identity, slug_from }, i) => [
          String(i),
          officeRef(slug, {
            identity,
            ...place,
            jurisdiction_kind: 'city',
            ...(slug_from === undefined ? {} : { slug_from }),
          }),
        ]),
      ),
      [],
      false,
      {
        offices: offices.map(({ slug, title }) =>
          office(slug, { ...place, title: title ?? 'Alpha City Council' }),
        ),
        jurisdictions: [jurisdiction('census:1', { kind: 'city', name: 'Alpha', state: 'ZZ' })],
      },
    );
    return { check, saved: await loadSlugRegistry(bucket, 'offices') };
  }

  it('replays the transfer stage 4 recorded when two new offices fit the old one', async () => {
    const second = { slug: `${COUNCIL}-2`, identity: SECOND };
    const { check, saved } = await councils([
      { slug: COUNCIL, identity: NEW, slug_from: OLD },
      second,
    ]);
    expect(check).toEqual({ name: 'slug_unique', passed: true, detail: 'collisions=0' });
    expect(Object.fromEntries(saved)).toEqual({ [NEW]: COUNCIL, [SECOND]: `${COUNCIL}-2` });

    // An output written before the record: the claim names the one successor.
    const unrecorded = await councils([{ slug: COUNCIL, identity: NEW }, second]);
    expect(unrecorded.check.passed).toBe(true);
    expect(unrecorded.saved).toEqual(saved);
  });

  it('refuses a claim without a record on the slug of another government or of a live office', async () => {
    const other = 'census:2|council-old|tiger:place:2';
    const elsewhere = await councils([{ slug: COUNCIL, identity: NEW }], [[other, COUNCIL]]);
    expect(elsewhere.check).toMatchObject({
      passed: false,
      failures: { 'offices.taken': 1 },
      clashes: [{ slug: COUNCIL, identity: NEW, heldBy: other }],
    });
    const alive = await councils([
      { slug: COUNCIL, identity: NEW },
      { slug: `${COUNCIL}-2`, identity: OLD },
    ]);
    expect(alive.check).toMatchObject({
      failures: { 'offices.taken': 1, 'offices.changed': 1 },
    });
    expect(Object.fromEntries(alive.saved)).toEqual({ [OLD]: COUNCIL });
  });

  it('replays a recorded transfer whose office has another title by now', async () => {
    const { check, saved } = await councils([
      { slug: COUNCIL, identity: NEW, slug_from: OLD, title: 'Alpha Board of Aldermen' },
    ]);
    expect(check.passed).toBe(true);
    expect(Object.fromEntries(saved)).toEqual({ [NEW]: COUNCIL });
  });

  it('refuses a recorded transfer while the old identity is still an office', async () => {
    const { check, saved } = await councils([
      { slug: COUNCIL, identity: NEW, slug_from: OLD },
      { slug: `${COUNCIL}-2`, identity: OLD },
    ]);
    expect(check).toMatchObject({
      passed: false,
      failures: { 'offices.taken': 1, 'offices.changed': 1 },
      clashes: [
        { slug: COUNCIL, identity: NEW, heldBy: OLD },
        { slug: `${COUNCIL}-2`, identity: OLD, heldBy: null },
      ],
    });
    expect(Object.fromEntries(saved)).toEqual({ [OLD]: COUNCIL });
  });

  it('refuses a recorded transfer when two offices claim the slug', async () => {
    const { check, saved } = await councils([
      { slug: COUNCIL, identity: NEW, slug_from: OLD },
      { slug: COUNCIL, identity: SECOND, slug_from: OLD },
    ]);
    expect(check).toMatchObject({ passed: false, failures: { 'offices.taken': 2 } });
    expect(Object.fromEntries(saved)).toEqual({ [OLD]: COUNCIL });
  });

  it('names no person whose slug another holds', async () => {
    const bucket = createMemoryBucket();
    await saveSlugRegistry(bucket, 'people', new Map([['bioguide:Z000009', 'fixture-person']]));
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-12-26T00:00:00.000Z'),
      runId: 'test-slug-people',
    });
    const people = [person('bioguide:Z000001', { slug: 'fixture-person' })];
    const check = await updateSlugRegistries(ctx, new Map(), people, false, { priorOffices: null });
    expect(check).toMatchObject({ passed: false, failures: { 'people.taken': 1 } });
    expect(check.clashes).toBeUndefined();
    expect(JSON.stringify(failureCounts(['slug_unique'], [check]))).not.toContain('fixture');
    expect(clashesToLeaveOut(check)).toEqual([]);
  });

  it('skips loading the published full bundle when no unregistered office claims a held slug', async () => {
    const bucket = createMemoryBucket();
    await saveSlugRegistry(bucket, 'offices', new Map([['office:1', 'wa-seattle-mayor']]));
    let pointerReads = 0;
    const origReadIndexFile = bucket.readIndexFile.bind(bucket);
    bucket.readIndexFile = (key, schema) => {
      if (key.includes('full')) pointerReads += 1;
      return origReadIndexFile(key, schema);
    };
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2026-12-27T00:00:00.000Z'),
      runId: 'test-slug-no-claims',
    });
    const refs = new Map([
      [
        'wa-seattle-mayor',
        officeRef('wa-seattle-mayor', {
          identity: 'office:1',
          jurisdiction_key: 'census:1',
          jurisdiction_kind: 'city',
          district_key: 'tiger:place:5363000',
          office_type_id: 'mayor',
        }),
      ],
    ]);
    const check = await updateSlugRegistries(ctx, refs, [], true);
    expect(check).toMatchObject({ passed: true, detail: 'collisions=0' });
    expect(pointerReads).toBe(0);
  });
});

describe('clashesToLeaveOut', () => {
  it('leaves out fewer than 50 clashing offices, and none beside a clash of people', () => {
    expect(SLUG_CLASH_STOP).toBe(50);
    const clashes = Array.from({ length: 50 }, (_, i) => clash(i + 1));
    const few = clashes.slice(1);
    expect(clashesToLeaveOut(slugFailure({ 'offices.taken': 49 }, few))).toEqual(few);
    expect(clashesToLeaveOut(slugFailure({ 'offices.taken': 50 }, clashes))).toEqual([]);
    expect(clashesToLeaveOut(slugFailure({ 'offices.taken': 49, 'people.taken': 1 }, few))).toEqual(
      [],
    );
    expect(
      clashesToLeaveOut({ name: 'slug_unique', passed: true, detail: 'collisions=0' }),
    ).toEqual([]);
  });
});
