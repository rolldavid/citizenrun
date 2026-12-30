import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { rulesFor } from '@citizenrun/rules';
import {
  BElectionSchema,
  BElectorContestSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
  looksPersonal,
} from '@citizenrun/shared';
import type { BGeometry } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { assemble } from '../bundle/assemble.ts';
import { stageMeta, stateInputs } from '../bundle/testing/rows.ts';
import { deriveHolders } from './derive/holders.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { EXECUTIVE_URL } from '../sources/congress-executive.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { PRESIDENCY_PAY, PRESIDENT_ELIGIBILITY, PRESIDENT_TERM } from './presidency.ts';
import { ZZ_KNOWN_REFS } from '../__fixtures__/s04/zz-known-refs.ts';
import { groundedOutput } from '../__fixtures__/s04/zz-template-output.ts';
import { exactGeometry, zzListingMap, zzStage1 } from '../__fixtures__/s04/zz-units.ts';
import { readDelimited } from '../lib/csv.ts';
import type { Position } from '../lib/wkb.ts';
import { CLERK_MEMBERS_URL, parseClerkMemberRoster } from '../records/committees-congress.ts';
import {
  CO_LEGISLATURE_TERM_LIMIT_CITATION,
  CO_SENATE_TERM_LIMITS_URL,
  parseColoradoTermLimitsTable,
} from '../sources/co-term-limits.ts';
import { summarizeOpenStatesPullSignals } from '../sources/openstates-pulls.ts';
import {
  OPENSTATES_DATASET,
  OPENSTATES_HEADER,
  parseOpenStatesCsv,
} from '../sources/openstates.ts';
import { CONGRESS_REQUIRED } from '../sources/congress.ts';
import type { Legislator } from '../sources/congress.ts';
import { LEGISLATORS_YAML_URL } from '../sources/congress-terms.ts';
import type { CongressMember, CongressTerm } from '../sources/congress-terms.ts';
import { OPENSTATES_SETTINGS_URL } from '../sources/openstates-executive.ts';
import { parseOpenStatesSettingsVacancies } from '../sources/openstates-legislature.ts';
import type { LegislatorRoles } from '../sources/openstates-legislature.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { ZZ_RULES } from '../templates/__fixtures__/zz-rules.ts';
import type { ChamberEntry, StateTemplate } from '../templates/schema.ts';
import { expandState } from './expand/expand-state.ts';
import { unitsFor } from './expand/units.ts';
import { registrySlugAssigner } from './s04-expand.ts';
import {
  CONGRESS_PAY,
  CONGRESS_PAY_AS_OF,
  CONGRESS_TERM_START,
  HOUSE_ELIGIBILITY,
} from './federal.ts';
import {
  buildKnownBodies,
  floterialGeometry,
  makeS02Known,
  withGeometryHashes,
} from './s02-known.ts';
import type { HolderFile, KnownOutput } from './s02-known.ts';
import {
  FIXTURE_NOW,
  GROUNDED,
  KNOWN_FIXTURES,
  UNGROUNDED,
  coloradoDistricts,
  district,
  federalMarks,
  fixtureLegislator,
  knownInput,
  savedText,
  zzDistricts,
  zzTemplateOutput,
} from './s02-known.fixtures.ts';
import { contestsInWindow, nextElecting } from './shared/contests.ts';
import { decodeMultiPolygonHex, fallbackRow, unionRow } from './shared/geometry-rows.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';

async function coloradoInput() {
  const parsed = await parseOpenStatesCsv(await savedText('co-current.csv'));
  if (!parsed.ok) {
    throw new Error('the saved Colorado file does not parse');
  }
  const { all, sldu, sldl } = await coloradoDistricts();
  return {
    input: await knownInput({
      state: 'CO',
      stateFips: '08',
      stateName: 'Colorado',
      districts: all,
      openStates: parsed.rows,
    }),
    rows: parsed.rows,
    sldu,
    sldl,
  };
}

function senator(bioguide: string, senateClass: 1 | 2 | 3): Legislator {
  return {
    bioguide,
    type: 'sen',
    state: 'ZZ',
    district: null,
    senateClass,
    party: 'Democrat',
    firstName: 'Fixture',
    middleName: null,
    lastName: `Senator ${bioguide}`,
    suffix: null,
    fullName: `Fixture Senator ${bioguide}`,
    nickname: null,
    wikipediaTitle: null,
    url: null,
  };
}

/** Every string anywhere in the output rows. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

function rowsOf(out: KnownOutput): unknown[] {
  return [
    ...out.offices,
    ...out.officePowers,
    ...out.people,
    ...out.officeholders,
    ...out.officeRefs,
    ...out.personSources,
  ];
}

function officeOn(out: KnownOutput, districtKey: string, typeId?: string) {
  return out.offices.filter(
    (o) => o.district_key === districtKey && (typeId === undefined || o.office_type_id === typeId),
  );
}

const GEOMETRY_FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'geometry');

/** The made-up SLDL squares 99001 and 99002 as stage 1 geometry rows. */
async function sldlSquares(): Promise<ReadonlyMap<string, BGeometry>> {
  const json = JSON.parse(
    await readFile(join(GEOMETRY_FIXTURES, 'zz-sldl-squares.geojson'), 'utf8'),
  ) as { features: { properties: { GEOID: string }; geometry: { coordinates: Position[][] } }[] }; // the fixture's shape
  return new Map(
    json.features.map((feature) => {
      const key = `tiger:sldl:${feature.properties.GEOID}`;
      return [key, exactGeometry(key, [feature.geometry.coordinates])];
    }),
  );
}

const FIXTURE_PROOF = {
  source_url: 'https://example.test/zz/code',
  quote: 'Fixture text: a fixture count.',
  citation: 'ZZ Fixture Code 40',
};

/** The ZZ template with one chamber changed, every cited value grounded. */
async function zzWithChamber(
  type: ChamberEntry['office_type'],
  change: (chamber: ChamberEntry) => ChamberEntry,
): Promise<ReturnType<typeof groundedOutput>> {
  const template: StateTemplate = structuredClone((await zzTemplateOutput()).template);
  template.legislature = template.legislature.map((chamber) =>
    chamber.office_type === type ? change(chamber) : chamber,
  );
  return groundedOutput(template);
}

/** ZZ's House with one seat per district, titled without a position, and `extra` set. */
function singleHouse(extra: Partial<ChamberEntry>) {
  return (house: ChamberEntry): ChamberEntry => ({
    ...house,
    title: 'State Representative, District {label}',
    seats_per_district: null,
    ...extra,
  });
}

describe('buildKnownBodies', () => {
  it('without a template each district gets one office with the dataset count', async () => {
    const { input, rows, sldu, sldl } = await coloradoInput();
    const out = buildKnownBodies(input);
    expect(out.offices).toHaveLength(sldu.length + sldl.length);
    expect(out.offices).toHaveLength(100);
    const mapped = new Map<string, number>();
    for (const row of rows) {
      const layer = row.currentChamber === 'lower' ? 'sldl' : 'sldu';
      const key = `tiger:${layer}:08${row.currentDistrict.padStart(3, '0')}`;
      mapped.set(key, (mapped.get(key) ?? 0) + 1);
    }
    for (const d of [...sldu, ...sldl]) {
      const [office] = officeOn(out, d.source_key);
      expect(office).toMatchObject({
        title: d.name,
        seats: Math.max(1, mapped.get(d.source_key) ?? 0),
        partisan: null,
        term_years: null,
        term_limit_terms: null,
        pay_annual_cents: null,
        seats_up_next: null,
        field_meta: {},
      });
      const ref = out.officeRefs.find((r) => r.slug === office?.slug);
      expect(ref).toMatchObject({ schedule: null, track_set: null, stagger: [] });
      const powers = out.officePowers.filter((p) => p.office_key === office?.slug);
      expect(powers.map((p) => [p.power_id, p.relevance, p.confidence, p.quote])).toEqual([
        ['state-health-law', 2, 'low', null],
        ['state-legislation', 3, 'low', null],
      ]);
    }
    expect(out.counts.legislators).toBe(100);
    expect(out.counts.legislator_unmapped).toBe(0);
    expect(out.officeholders).toHaveLength(100);
    expect(out.people).toHaveLength(100);
    expect(out.officeRefs).toHaveLength(100);
    expect(out.personSources).toHaveLength(100);
  });

  it('TIGER districts coded ZZZ get no office', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: [
          ...zzDistricts(),
          district('ZZ', 'tiger:sldu:99ZZZ', 'State Senate Districts not defined'),
        ],
        openStates: [fixtureLegislator('zzz', 'lower', 'ZZZ')],
      }),
    );
    expect(out.offices.some((o) => o.district_key.endsWith('ZZZ'))).toBe(false);
    expect(out.offices.filter((o) => o.office_type_id === 'state-senate')).toHaveLength(4);
    expect(out.offices.filter((o) => o.office_type_id === 'state-house')).toHaveLength(2);
    expect(out.counts.legislator_unmapped).toBe(1);
  });

  it('with the ZZ template a positions chamber gets one office per position and no holder', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: await zzTemplateOutput(),
        rules: ZZ_RULES,
        openStates: [fixtureLegislator('h1', 'lower', '1'), fixtureLegislator('h2', 'lower', '1')],
      }),
    );
    const offices = officeOn(out, 'tiger:sldl:99001');
    expect(offices.map((o) => [o.title, o.seats])).toEqual([
      ['State Representative, District 1, Position 1', 1],
      ['State Representative, District 1, Position 2', 1],
    ]);
    expect(offices[0]).toMatchObject({ partisan: true, term_years: 2, seats_up_next: 1 });
    expect(offices[0]?.field_meta['term_years']).toMatchObject({
      confidence: 'medium',
      rule_citation: 'ZZ Fixture Code 19',
    });
    const refs = out.officeRefs.filter((r) => r.district_key === 'tiger:sldl:99001');
    expect(refs.map((r) => r.identity)).toEqual([
      'state:ZZ|state-house:position-1|tiger:sldl:99001',
      'state:ZZ|state-house:position-2|tiger:sldl:99001',
    ]);
    expect(refs[0]).toMatchObject({
      template_seats: 2,
      schedule: 'zz_state_general',
      track_set: 'zz_partisan',
      stagger: [{ group: 'A', seats: 1, every: 2, first: 2026 }],
      stagger_group: 'A',
    });
    expect(out.counts.holder_position_unknown).toBe(2);
    expect(out.officeholders.filter((h) => h.person_key.startsWith('openstates:'))).toEqual([]);
    expect(out.people.map((p) => p.source_key)).toEqual([
      'openstates:ocd-person/h1',
      'openstates:ocd-person/h2',
    ]);
  });

  it('seats up next comes from the rules window', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: await zzTemplateOutput(),
        rules: ZZ_RULES,
        openStates: [fixtureLegislator('s1', 'upper', '1'), fixtureLegislator('s2', 'upper', '2')],
      }),
    );
    const [first] = officeOn(out, 'tiger:sldu:99001');
    const [second] = officeOn(out, 'tiger:sldu:99002');
    expect(first).toMatchObject({ title: 'State Senator, District 1', seats_up_next: null });
    expect(second).toMatchObject({ title: 'State Senator, District 2', seats_up_next: 1 });
    expect(out.officeRefs.find((r) => r.slug === first?.slug)?.stagger).toEqual([
      { group: 'A', seats: 1, every: 4, first: 2026 },
    ]);
    const holderOf = (slug: string | undefined) =>
      out.officeholders.find((h) => h.office_key === slug);
    expect(holderOf(first?.slug)?.seat_up_next).toBeNull();
    expect(holderOf(second?.slug)?.seat_up_next).toBe(true);
    expect(out.counts.district_group_unmatched).toBe(0);
  });

  it('without rules a legislative seat up next is null and a federal one is from the generals', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: await zzTemplateOutput(),
        rules: null,
        openStates: [fixtureLegislator('s2', 'upper', '2')],
        legislators: [senator('Z000003', 3)],
      }),
    );
    const federal = new Set(['us-house', 'us-senate']);
    const legislative = out.offices.filter((o) => !federal.has(o.office_type_id));
    expect(legislative.length).toBeGreaterThan(0);
    expect(legislative.every((o) => o.seats_up_next === null)).toBe(true);
    expect(out.offices.filter((o) => federal.has(o.office_type_id)).length).toBe(3);
    expect(
      out.offices.filter((o) => federal.has(o.office_type_id)).every((o) => o.seats_up_next === 1),
    ).toBe(true);
    expect(out.officeholders.length).toBe(2);
    expect(
      out.officeholders.map((h) => [h.person_key.split(':')[0], h.seat_up_next]).sort(),
    ).toEqual([
      ['bioguide', true],
      ['openstates', null],
    ]);
  });

  it('each Senate class keeps only its own years', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: await zzTemplateOutput(),
        rules: ZZ_RULES,
        legislators: [senator('Z000001', 1), senator('Z000003', 3)],
      }),
    );
    const senate = out.offices.filter((o) => o.office_type_id === 'us-senate');
    expect(senate.map((o) => [o.slug, o.seats_up_next, o.partisan])).toEqual([
      ['zz-fixture-state-u-s-senator-class-1', null, true],
      ['zz-fixture-state-u-s-senator-class-3', 1, true],
    ]);
    const ref = out.officeRefs.find((r) => r.slug === 'zz-fixture-state-u-s-senator-class-3');
    expect(ref).toMatchObject({
      district_key: 'tiger:state:99',
      stagger: [{ group: 'A', seats: 1, every: 6, first: 2028 }],
      stagger_group: 'A',
      population: 5000,
    });
    if (ref === undefined) return;
    const next = nextElecting(contestsInWindow(ref, 'ZZ', ZZ_RULES, '2026-11-16'), '2026-11-16');
    expect(next).toMatchObject({ date: '2028-11-07', kind: 'general', seatsUp: 1 });
    const class1 = out.officeRefs.find((r) => r.slug === 'zz-fixture-state-u-s-senator-class-1');
    expect(class1?.stagger).toEqual([{ group: 'A', seats: 1, every: 6, first: 2024 }]);
    expect(out.officeholders.map((h) => [h.office_key, h.person_key, h.seat_up_next])).toEqual([
      ['zz-fixture-state-u-s-senator-class-1', 'bioguide:Z000001', null],
      ['zz-fixture-state-u-s-senator-class-3', 'bioguide:Z000003', true],
    ]);
  });

  it('federal terms carry their citation', async () => {
    const grounded = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        federalMarks: federalMarks({ house: GROUNDED }),
        legislators: [senator('Z000001', 1)],
      }),
    );
    const [house] = grounded.offices.filter((o) => o.office_type_id === 'us-house');
    expect(house?.field_meta['term_years']).toEqual({
      source_url: 'https://www.archives.gov/founding-docs/constitution-transcript',
      quote:
        'The House of Representatives shall be composed of Members chosen every second Year by the People of the several States',
      confidence: 'medium',
      checked_at: GROUNDED.checked_at,
      rule_citation: 'U.S. Constitution, Article I, Section 2',
    });
    const [senate] = grounded.offices.filter((o) => o.office_type_id === 'us-senate');
    expect(senate?.field_meta['term_years']).toMatchObject({
      confidence: 'low',
      checked_at: '2026-11-16T15:00:00.000Z',
      rule_citation: 'U.S. Constitution, Amendment XVII',
    });
    const ungrounded = buildKnownBodies(await knownInput({ districts: zzDistricts() }));
    const [low] = ungrounded.offices.filter((o) => o.office_type_id === 'us-house');
    expect(low?.field_meta['term_years']).toMatchObject({
      confidence: 'low',
      rule_citation: 'U.S. Constitution, Article I, Section 2',
    });
    expect(grounded.offices.filter((o) => o.office_type_id === 'us-house')).toHaveLength(2);
  });

  it('an unmapped legislator stays a person with no office link', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('mh', 'lower', '7th Hampden')],
      }),
    );
    expect(out.people.map((p) => p.source_key)).toEqual(['openstates:ocd-person/mh']);
    expect(out.officeholders).toEqual([]);
    expect(out.counts.legislator_unmapped).toBe(1);
    expect(out.personSources).toHaveLength(1);
  });

  it('a template pay entry sets the pay columns with its proof', async () => {
    const template = await zzTemplateOutput();
    const [senate, house] = template.template.legislature;
    if (senate === undefined || house === undefined) return;
    const withPay = {
      ...template,
      template: {
        ...template.template,
        legislature: [
          {
            ...senate,
            pay: {
              kind: 'salary' as const,
              amount_cents: 300_000,
              period: 'month' as const,
              source_url: 'https://example.test/zz/code',
              quote: 'Fixture text: a senator is paid monthly.',
              citation: 'ZZ Fixture Code 30',
            },
          },
          house,
        ],
      },
    };
    const out = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template: withPay, rules: ZZ_RULES }),
    );
    const [office] = officeOn(out, 'tiger:sldu:99001');
    expect(office).toMatchObject({
      pay_kind: 'salary',
      pay_amount_cents: 300_000,
      pay_period: 'month',
      pay_annual_cents: 3_600_000,
    });
    expect(office?.field_meta['pay_annual_cents']).toMatchObject({
      confidence: 'low',
      rule_citation: 'ZZ Fixture Code 30',
    });
    expect(out.officeRefs.find((r) => r.slug === office?.slug)?.pay_annual_cents).toBe(3_600_000);
  });

  it('more holders than seats are all kept and counted', async () => {
    const template = await zzTemplateOutput();
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [fixtureLegislator('a', 'upper', '3'), fixtureLegislator('b', 'upper', '3')],
      }),
    );
    const [office] = officeOn(out, 'tiger:sldu:99003');
    expect(office?.seats).toBe(1);
    expect(out.officeholders.filter((h) => h.office_key === office?.slug)).toHaveLength(2);
    expect(out.counts.holders_exceed_seats).toBe(1);
    expect(out.officeholders.every((h) => !h.field_meta['person'])).toBe(true);
  });

  it('withholds proof for a duplicated source ID even if one claim is mappable', async () => {
    const input = await knownInput({
      districts: zzDistricts(),
      openStates: [fixtureLegislator('a', 'upper', '1'), fixtureLegislator('a', 'upper', '2')],
    });
    const out = buildKnownBodies(input);
    expect(out.officeholders).toHaveLength(1);
    expect(out.officeholders[0]?.field_meta['person']).toBeUndefined();
  });

  it('a together chamber gets one office with the cited seat count and every holder', async () => {
    const template = await zzTemplateOutput();
    const [senate, house] = template.template.legislature;
    if (senate === undefined || house?.seats_per_district == null) return;
    const together = {
      ...template,
      template: {
        ...template.template,
        legislature: [
          senate,
          {
            ...house,
            title: 'State Representative, District {label}',
            seats_per_district: { ...house.seats_per_district, arrangement: 'together' as const },
          },
        ],
      },
    };
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: together,
        rules: ZZ_RULES,
        openStates: [fixtureLegislator('h1', 'lower', '2'), fixtureLegislator('h2', 'lower', '2')],
      }),
    );
    const offices = officeOn(out, 'tiger:sldl:99002');
    expect(offices.map((o) => [o.title, o.seats, o.seats_up_next])).toEqual([
      ['State Representative, District 2', 2, 2],
    ]);
    expect(out.officeholders.filter((h) => h.office_key === offices[0]?.slug)).toHaveLength(2);
    expect(out.counts.holder_position_unknown).toBe(0);
    expect(out.officeRefs.find((r) => r.slug === offices[0]?.slug)).toMatchObject({
      identity: 'state:ZZ|state-house|tiger:sldl:99002',
      template_seats: 2,
      stagger: [{ group: 'A', seats: 2, every: 2, first: 2026 }],
    });
  });

  it('a lettered label matches only an explicit district list', async () => {
    const template = await zzTemplateOutput();
    const [senate, house] = template.template.legislature;
    if (senate === undefined || house === undefined) return;
    const listed = {
      ...template,
      template: {
        ...template.template,
        legislature: [
          {
            ...senate,
            district_groups: [
              { group: 'A' as const, districts: 'odd' as const, every: 4, first: 2026 },
              { group: 'B' as const, districts: ['2B'], every: 4, first: 2028 },
            ],
          },
          house,
        ],
      },
    };
    const out = buildKnownBodies(
      await knownInput({
        districts: [
          district('ZZ', 'tiger:sldu:9902A', 'State Senate District 2A'),
          district('ZZ', 'tiger:sldu:9902B', 'State Senate District 2B'),
          district('ZZ', 'tiger:sldu:99003', 'State Senate District 3'),
        ],
        template: listed,
        rules: ZZ_RULES,
      }),
    );
    const groupOf = (key: string) =>
      out.officeRefs.find((r) => r.district_key === key)?.stagger_group ?? null;
    expect(groupOf('tiger:sldu:9902A')).toBeNull();
    expect(groupOf('tiger:sldu:9902B')).toBe('B');
    expect(groupOf('tiger:sldu:99003')).toBe('A');
    expect(out.counts.district_group_unmatched).toBe(1);
    expect(out.officeRefs.find((r) => r.district_key === 'tiger:sldu:9902A')?.stagger).toEqual([]);
  });

  it('template powers replace the national defaults', async () => {
    const template = await zzTemplateOutput();
    const [senate, house] = template.template.legislature;
    if (senate === undefined || house === undefined) return;
    const withPowers = {
      ...template,
      grounded: {
        ...template.grounded,
        'legislature.0.powers.0': template.grounded['legislature.0.term_years'] ?? UNGROUNDED,
      },
      template: {
        ...template.template,
        legislature: [
          {
            ...senate,
            powers: [
              {
                power: 'state-legislation',
                relevance: 3,
                source_url: 'https://example.test/zz/code',
                quote: 'Fixture text: the senate passes the laws of the state.',
                citation: 'ZZ Fixture Code 31',
              },
            ],
          },
          house,
        ],
      },
    };
    const out = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template: withPowers, rules: ZZ_RULES }),
    );
    const [office] = officeOn(out, 'tiger:sldu:99001');
    expect(out.officePowers.filter((p) => p.office_key === office?.slug)).toEqual([
      {
        source_key: `${office?.slug ?? ''}|state-legislation`,
        office_key: office?.slug,
        power_id: 'state-legislation',
        relevance: 3,
        quote: 'Fixture text: the senate passes the laws of the state.',
        source_url: 'https://example.test/zz/code',
        confidence: 'medium',
        checked_at: GROUNDED.checked_at,
      },
    ]);
  });

  it('a registered identity keeps its slug', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        assignSlugs: (requests) =>
          new Map(
            requests.map((r) => [
              r.identity,
              r.identity === 'state:ZZ|state-senate|tiger:sldu:99001' ? 'zz-earlier-slug' : r.base,
            ]),
          ),
      }),
    );
    expect(officeOn(out, 'tiger:sldu:99001')[0]?.slug).toBe('zz-earlier-slug');
    expect(out.officeRefs.some((r) => r.slug === 'zz-earlier-slug')).toBe(true);
  });

  it('no output row holds an address, phone or email', async () => {
    const { input } = await coloradoInput();
    const out = buildKnownBodies(input);
    const found = rowsOf(out).flatMap(strings).filter(looksPersonal);
    expect(found).toEqual([]);
  });

  it('the image URL appears nowhere in the output', async () => {
    const { input } = await coloradoInput();
    const text = await savedText('co-current.csv');
    const images: string[] = [];
    let imageAt = -1;
    for await (const { line, record } of readDelimited(Readable.from([Buffer.from(text)]), {
      delimiter: ',',
      header: true,
      encoding: 'utf8',
    })) {
      if (line === 1) {
        imageAt = record.indexOf('image');
        continue;
      }
      const image = record[imageAt] ?? '';
      if (image !== '') images.push(image);
    }
    expect(images.length).toBeGreaterThan(50);
    const all = JSON.stringify(rowsOf(buildKnownBodies(input)));
    for (const image of images) {
      expect(all.includes(image)).toBe(false);
    }
    expect(all.includes('active_storage')).toBe(false);
  });

  it('seats_by_district gives a sub-district one seat', async () => {
    const template = await zzWithChamber('state-house', (house) => ({
      ...house,
      title: 'State Representative, District {label}',
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'together',
        position_label_pattern: null,
      },
      seats_by_district: [{ districts: ['1A'], count: { value: 1, ...FIXTURE_PROOF } }],
    }));
    const out = buildKnownBodies(
      await knownInput({
        districts: [
          district('ZZ', 'tiger:sldl:99001', 'State House District 1'),
          district('ZZ', 'tiger:sldl:9901A', 'State House District 1A'),
          district('ZZ', 'tiger:sldl:99002', 'State House District 2'),
        ],
        template,
        rules: ZZ_RULES,
      }),
    );
    const seats = (key: string) => officeOn(out, key).map((o) => [o.title, o.seats]);
    expect(seats('tiger:sldl:99001')).toEqual([['State Representative, District 1', 2]]);
    expect(seats('tiger:sldl:99002')).toEqual([['State Representative, District 2', 2]]);
    expect(seats('tiger:sldl:9901A')).toEqual([['State Representative, District 1A', 1]]);
    const ref = out.officeRefs.find((r) => r.district_key === 'tiger:sldl:9901A');
    expect(ref).toMatchObject({
      seats: 1,
      template_seats: 1,
      stagger: [{ group: 'A', seats: 1, every: 2, first: 2026 }],
    });
  });

  it('seats_up makes one of two seats up', async () => {
    const today = '2026-01-15';
    const template = await zzWithChamber('state-senate', (senate) => ({
      ...senate,
      // No term: the contests' term filter keeps a group only when it elects no more often
      // than its term, and this group elects one of two seats every two years.
      term_years: null,
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'together',
        position_label_pattern: null,
      },
      district_groups: [{ group: 'A', districts: 'all', every: 2, first: 2026, seats_up: 1 }],
    }));
    const known = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template, rules: ZZ_RULES, today }),
    );
    const senate = known.offices.filter((o) => o.office_type_id === 'state-senate');
    expect(senate).toHaveLength(4);
    expect(senate.map((o) => [o.seats, o.seats_up_next])).toEqual([
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
    ]);
    const refs = known.officeRefs.filter((r) => r.office_type_id === 'state-senate');
    expect(refs[0]?.stagger).toEqual([{ group: 'A', seats: 1, every: 2, first: 2026 }]);

    // Stage 4 makes the elections of stage 2's offices.
    const stage1 = zzStage1();
    const expanded = await expandState({
      template,
      units: unitsFor(
        'ZZ',
        stage1.jurisdictions,
        stage1.districts,
        stage1.fallbacks,
        zzListingMap(stage1.listing),
      ),
      rules: ZZ_RULES,
      today,
      now: new Date('2026-01-15T12:00:00.000Z'),
      state: 'ZZ',
      stateFips: '99',
      stateName: 'Fixture State',
      districts: stage1.districts,
      geometry: new Map(stage1.geometry.map((row) => [row.source_key, row])),
      knownRefs: [...ZZ_KNOWN_REFS.filter((r) => r.office_type_id !== 'state-senate'), ...refs],
      relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
      newestRetrievedOn: null,
      assignSlugs: registrySlugAssigner(new Map()),
      geometryFns: { fallbackRow, unionRow },
    });
    for (const ref of refs) {
      expect(expanded.elections.map((e) => e.source_key)).toContain(
        `${ref.slug}|2026-11-03|general|`,
      );
      const general = contestsInWindow(ref, 'ZZ', ZZ_RULES, today).find(
        (c) => c.date === '2026-11-03' && c.kind === 'general',
      );
      expect(general?.seatsUp).toBe(1);
    }
  });

  it('a floterial district dissolves its components', async () => {
    const template = await zzWithChamber(
      'state-house',
      singleHouse({
        floterial_districts: [
          { label: 'F1', components: ['1', '2'], count: { value: 2, ...FIXTURE_PROOF } },
        ],
      }),
    );
    const out = buildKnownBodies(
      await knownInput({
        districts: [
          district('ZZ', 'tiger:state:99', 'Fixture State'),
          district('ZZ', 'tiger:sldl:99001', 'State House District 1', 100),
          district('ZZ', 'tiger:sldl:99002', 'State House District 2', 50),
        ],
        template,
        rules: ZZ_RULES,
      }),
    );
    expect(out.floterialError).toBeNull();
    expect(out.unions).toEqual([
      { key: 'sldl_union:ZZ:f1', componentKeys: ['tiger:sldl:99001', 'tiger:sldl:99002'] },
    ]);
    const shapes = await floterialGeometry(out.unions, await sldlSquares(), '99');
    const districts = withGeometryHashes(out.districts, shapes);
    expect(districts).toHaveLength(1);
    expect(districts[0]).toMatchObject({
      source_key: 'sldl_union:ZZ:f1',
      jurisdiction_key: 'state:ZZ',
      name: 'State Representative, District F1',
      level: 'state',
      geometry_quality: 'exact',
      population: 150,
      population_18: null,
      geom_hash: shapes[0]?.geom_hash,
    });
    // One shape covering both squares: -80 to -79 by 35 to 35.5.
    const lookup = decodeMultiPolygonHex(shapes[0]?.lookup_wkb ?? '');
    expect(lookup).toHaveLength(1);
    const ring = lookup[0]?.[0] ?? [];
    expect([
      Math.min(...ring.map((p) => p[0])),
      Math.min(...ring.map((p) => p[1])),
      Math.max(...ring.map((p) => p[0])),
      Math.max(...ring.map((p) => p[1])),
    ]).toEqual([-80, 35, -79, 35.5]);
    const floterial = officeOn(out, 'sldl_union:ZZ:f1');
    expect(floterial.map((o) => [o.office_type_id, o.seats, o.title])).toEqual([
      ['state-house', 2, 'State Representative, District F1'],
    ]);
    expect(floterial[0]?.field_meta['seats']).toMatchObject({
      rule_citation: 'ZZ Fixture Code 40',
    });
    // Each component keeps its own office and count.
    expect(officeOn(out, 'tiger:sldl:99001').map((o) => o.seats)).toEqual([1]);
    expect(officeOn(out, 'tiger:sldl:99002').map((o) => o.seats)).toEqual([1]);
    expect(out.officeRefs.find((r) => r.district_key === 'sldl_union:ZZ:f1')).toMatchObject({
      identity: 'state:ZZ|state-house|sldl_union:ZZ:f1',
      template_seats: 2,
      population: 150,
      stagger: [{ group: 'A', seats: 2, every: 2, first: 2026 }],
    });
  });

  it('a floterial component with no stage 1 geometry throws naming it', async () => {
    await expect(
      floterialGeometry(
        [{ key: 'sldl_union:ZZ:f1', componentKeys: ['tiger:sldl:99001', 'tiger:sldl:99009'] }],
        await sldlSquares(),
        '99',
      ),
    ).rejects.toThrow('tiger:sldl:99009');
  });

  it('a floterial component that is no SLDL label fails the state', async () => {
    const template = await zzWithChamber(
      'state-house',
      singleHouse({
        floterial_districts: [
          { label: 'F1', components: ['1', '9'], count: { value: 1, ...FIXTURE_PROOF } },
        ],
      }),
    );
    const out = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template, rules: ZZ_RULES }),
    );
    expect(out.floterialError).toBe('floterial_component_unknown:9');
    expect(out.districts).toEqual([]);
    expect(out.unions).toEqual([]);
    expect(out.offices.filter((o) => o.district_key.startsWith('sldl_union:'))).toEqual([]);
  });

  it('a floterial label that is an SLDL label fails the state', async () => {
    const template = await zzWithChamber(
      'state-house',
      singleHouse({
        floterial_districts: [
          { label: '2', components: ['1', '2'], count: { value: 1, ...FIXTURE_PROOF } },
        ],
      }),
    );
    const out = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template, rules: ZZ_RULES }),
    );
    expect(out.floterialError).toBe('floterial_label_taken:2');
    expect(out.districts).toEqual([]);
    expect(out.unions).toEqual([]);
    expect(out.offices.filter((o) => o.district_key.startsWith('sldl_union:'))).toEqual([]);
  });

  it('without floterial districts the output has no district rows', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template: await zzTemplateOutput(),
        rules: ZZ_RULES,
      }),
    );
    expect([out.districts, out.unions, out.floterialError]).toEqual([[], [], null]);
  });

  it('the same input gives the same output', async () => {
    const { input } = await coloradoInput();
    expect(buildKnownBodies(input)).toEqual(buildKnownBodies(input));
    const zz = await knownInput({
      districts: zzDistricts(),
      template: await zzTemplateOutput(),
      rules: ZZ_RULES,
      openStates: [fixtureLegislator('s1', 'upper', '1')],
      legislators: [senator('Z000001', 1)],
    });
    expect(buildKnownBodies(zz)).toEqual(buildKnownBodies(zz));
  });
});

describe('federal elections and Congress pay', () => {
  const TODAY = '2026-12-01';
  const NOW = new Date('2026-12-01T15:00:00.000Z');
  const oneHouseDistrict = () => [
    district('ZZ', 'tiger:state:99', 'Fixture State', 5000),
    district('ZZ', 'tiger:cd:9900', 'Congressional District (at Large)', 5000),
  ];
  const federalInput = (overrides: Parameters<typeof knownInput>[0] = {}) =>
    knownInput({
      today: TODAY,
      now: NOW,
      districts: oneHouseDistrict(),
      legislators: [senator('Z000001', 1), senator('Z000003', 3)],
      ...overrides,
    });

  it('federal elections without a rules module', async () => {
    const out = buildKnownBodies(await federalInput());
    const house = out.offices.find((o) => o.office_type_id === 'us-house');
    const class1 = out.offices.find((o) => o.slug.endsWith('-class-1'));
    const class3 = out.offices.find((o) => o.slug.endsWith('-class-3'));
    const rowsOf = (slug: string | undefined) =>
      out.elections
        .filter((e) => e.office_key === slug)
        .map((e) => [e.election_date, e.turnout_class]);
    expect(rowsOf(house?.slug)).toEqual([
      ['2026-11-03', 'midterm_general'],
      ['2028-11-07', 'presidential_general'],
    ]);
    expect(rowsOf(class3?.slug).map(([date]) => date)).toEqual(['2028-11-07']);
    expect(rowsOf(class1?.slug).map(([date]) => date)).toEqual(['2030-11-05']);
    expect(out.elections).toHaveLength(4);
    for (const row of out.elections) {
      expect(BElectionSchema.parse(row)).toEqual(row);
      expect(row).toMatchObject({ kind: 'general', party: null, deadline_conflict: null });
      expect(row.source_key).toBe(`${row.office_key}|${row.election_date}|general|`);
      const citation = row.field_meta['election_date']?.rule_citation;
      expect(citation).toBe(row.office_key === house?.slug ? '2 U.S.C. 7' : '2 U.S.C. 1');
    }
    expect(out.counts.federal_elections).toBe(4);
  });

  it('no stage 2 elections with a rules module', async () => {
    const out = buildKnownBodies(
      await federalInput({ template: await zzTemplateOutput(), rules: ZZ_RULES }),
    );
    expect(out.offices.some((o) => o.office_type_id === 'us-senate')).toBe(true);
    expect(out.elections).toEqual([]);
    expect(out.counts.federal_elections).toBe(0);
  });

  it('Congress pay on the offices', async () => {
    const out = buildKnownBodies(await federalInput());
    const federal = out.offices.filter(
      (o) => o.office_type_id === 'us-house' || o.office_type_id === 'us-senate',
    );
    expect(federal).toHaveLength(3);
    for (const office of federal) {
      const pay = CONGRESS_PAY[office.office_type_id as 'us-house' | 'us-senate'];
      const ref = out.officeRefs.find((r) => r.slug === office.slug);
      if (pay === null) {
        expect(office).toMatchObject({ pay_kind: null, pay_annual_cents: null });
        expect(office.field_meta['pay_annual_cents']).toBeUndefined();
        expect(ref?.pay_annual_cents).toBeNull();
        continue;
      }
      expect(office).toMatchObject({
        pay_kind: 'salary',
        pay_amount_cents: 17_400_000,
        pay_annual_cents: 17_400_000,
        pay_period: 'year',
      });
      for (const column of ['pay_kind', 'pay_amount_cents', 'pay_period', 'pay_annual_cents']) {
        expect(office.field_meta[column]).toEqual({
          source_url: pay.source_url,
          quote: pay.quote,
          confidence: 'low',
          checked_at: `${CONGRESS_PAY_AS_OF}T00:00:00.000Z`,
          rule_citation: pay.citation,
        });
      }
      expect(ref?.pay_annual_cents).toBe(office.pay_annual_cents);
    }
    expect(federal.some((o) => o.pay_kind === 'salary')).toBe(true);
  });

  it('a grounded pay quote is medium and checked at the grounding', async () => {
    const out = buildKnownBodies(
      await federalInput({ federalMarks: federalMarks({ senate_pay: GROUNDED }) }),
    );
    const senate = out.offices.find((o) => o.office_type_id === 'us-senate');
    expect(senate?.field_meta['pay_annual_cents']).toMatchObject({
      confidence: 'medium',
      checked_at: GROUNDED.checked_at,
    });
  });

  it('seat up next from the federal contests', async () => {
    const out = buildKnownBodies(await federalInput());
    const holderOf = (suffix: string) =>
      out.officeholders.find((h) => h.office_key.endsWith(suffix));
    expect(holderOf('-class-3')?.seat_up_next).toBe(true);
    expect(holderOf('-class-1')?.seat_up_next).toBe(true);
    const federal = out.offices.filter(
      (o) => o.office_type_id === 'us-house' || o.office_type_id === 'us-senate',
    );
    expect(federal.map((o) => o.seats_up_next)).toEqual([1, 1, 1]);
  });

  it('the District of Columbia delegate gets its generals like any House seat', async () => {
    const out = buildKnownBodies(
      await knownInput({
        state: 'DC',
        stateFips: '11',
        stateName: 'District of Columbia',
        today: TODAY,
        now: NOW,
        districts: [
          district('DC', 'tiger:state:11', 'District of Columbia'),
          district('DC', 'tiger:cd:1198', 'Delegate District (at Large)'),
        ],
      }),
    );
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03', '2028-11-07']);
    expect(out.offices.filter((o) => o.office_type_id === 'us-senate')).toEqual([]);
  });

  it('the five U.S. territory delegates stand on January 3, 2027 with party, term, and PR four-year statutory end', async () => {
    const JAN3_2027 = '2027-01-03';
    const JAN3_NOW = new Date('2027-01-03T18:00:00.000Z');
    const territories = [
      {
        code: 'AS',
        fips: '60',
        name: 'American Samoa',
        districtName: 'Delegate District (at Large)',
        bioguide: 'Z000060',
        party: 'Republican',
        expectedParty: 'republican',
        termYears: 2,
        start: '2027-01-03',
        yamlEnd: '2029-01-03',
      },
      {
        code: 'GU',
        fips: '66',
        name: 'Guam',
        districtName: 'Delegate District (at Large)',
        bioguide: 'Z000066',
        party: 'Democrat',
        expectedParty: 'democratic',
        termYears: 2,
        start: '2027-01-03',
        yamlEnd: '2029-01-03',
      },
      {
        code: 'MP',
        fips: '69',
        name: 'Northern Mariana Islands',
        districtName: 'Delegate District (at Large)',
        bioguide: 'Z000069',
        party: 'Republican',
        expectedParty: 'republican',
        termYears: 2,
        start: '2027-01-03',
        yamlEnd: '2029-01-03',
      },
      {
        code: 'PR',
        fips: '72',
        name: 'Puerto Rico',
        districtName: 'Resident Commissioner District (at Large)',
        bioguide: 'Z000072',
        party: 'Democrat',
        expectedParty: 'democratic',
        termYears: 4,
        start: '2025-01-03',
        yamlEnd: '2027-01-03', // upstream YAML bug corrected by 48 U.S.C. 891
      },
      {
        code: 'VI',
        fips: '78',
        name: 'U.S. Virgin Islands',
        districtName: 'Delegate District (at Large)',
        bioguide: 'Z000078',
        party: 'Democrat',
        expectedParty: 'democratic',
        termYears: 2,
        start: '2027-01-03',
        yamlEnd: '2029-01-03',
      },
    ] as const;

    for (const t of territories) {
      const member: Legislator = {
        bioguide: t.bioguide,
        type: 'rep',
        state: t.code,
        district: 0,
        senateClass: null,
        party: t.party,
        firstName: 'Fixture',
        middleName: null,
        lastName: t.code,
        suffix: null,
        fullName: `Fixture ${t.code}`,
        nickname: null,
        url: null,
        wikipediaTitle: null,
      };
      const termsRow: CongressMember = {
        bioguide: t.bioguide,
        terms: [
          {
            type: 'rep',
            start: t.start,
            end: t.yamlEnd,
            state: t.code,
            district: 0,
            senateClass: null,
          },
        ],
      };
      const out = buildKnownBodies(
        await knownInput({
          state: t.code,
          stateFips: t.fips,
          stateName: t.name,
          today: JAN3_2027,
          now: JAN3_NOW,
          districts: [
            district(t.code, `tiger:state:${t.fips}`, t.name),
            district(t.code, `tiger:cd:${t.fips}98`, t.districtName),
          ],
          legislators: [member],
          federalMarks: federalMarks({ term_start: GROUNDED }),
          congressTerms: {
            rows: new Map([[t.bioguide, termsRow]]),
            checkedAt: JAN3_NOW.toISOString(),
          },
        }),
      );
      expect(out.offices).toHaveLength(1);
      expect(out.offices[0]?.term_years).toBe(t.termYears);
      expect(out.people).toHaveLength(1);
      expect(out.people[0]?.party).toBe(t.expectedParty);
      expect(out.officeholders).toHaveLength(1);
      expect(out.officeholders[0]?.since).toBe(t.start);
      expect(out.officeholders[0]?.term_end).toBe('2029-01-03');
      expect(out.conflicts).toEqual([]);
      expect(out.elections.map((e) => e.election_date)).toEqual(
        t.code === 'PR' ? ['2028-11-07'] : ['2026-11-03', '2028-11-07'],
      );
    }
  });

  it('writes both constitutional Senate offices of a state even when one Senate seat is vacant', async () => {
    const mnClass1Senator = {
      ...senator('Z000101', 1),
      state: 'MN',
    };
    const out = buildKnownBodies(
      await knownInput({
        state: 'MN',
        stateFips: '27',
        stateName: 'Minnesota',
        today: '2027-01-03',
        now: new Date('2027-01-03T12:00:00.000Z'),
        districts: [
          district('MN', 'tiger:state:27', 'Minnesota'),
          district('MN', 'tiger:cd:2701', 'Congressional District 1'),
        ],
        legislators: [mnClass1Senator],
      }),
    );
    const senateOffices = out.offices.filter((o) => o.office_type_id === 'us-senate');
    expect(senateOffices.map((o) => o.slug).sort()).toEqual([
      'mn-minnesota-u-s-senator-class-1',
      'mn-minnesota-u-s-senator-class-2',
    ]);
    // Class 1 keeps its senator; vacant Class 2 keeps its office page with no holder.
    expect(
      out.officeholders.filter((h) => h.office_key === 'mn-minnesota-u-s-senator-class-1'),
    ).toHaveLength(1);
    expect(
      out.officeholders.filter((h) => h.office_key === 'mn-minnesota-u-s-senator-class-2'),
    ).toEqual([]);
  });
});

describe('holder since and term end', () => {
  const CHECKED = FIXTURE_NOW.toISOString();
  const OPENSTATES_ZZ = 'https://github.com/openstates/people/tree/main/data/zz/legislature';

  function representative(bioguide: string, n: number): Legislator {
    return { ...senator(bioguide, 1), type: 'rep', district: n, senateClass: null };
  }

  function houseTerm(start: string, end: string, n = 1): CongressTerm {
    return { type: 'rep', start, end, state: 'ZZ', district: n, senateClass: null };
  }

  function congressTerms(
    members: readonly CongressMember[],
  ): HolderFile<ReadonlyMap<string, CongressMember>> {
    return { rows: new Map(members.map((m) => [m.bioguide, m])), checkedAt: CHECKED };
  }

  function legislature(
    people: readonly LegislatorRoles[],
  ): HolderFile<ReadonlyMap<string, LegislatorRoles>> {
    return { rows: new Map(people.map((p) => [p.id, p])), checkedAt: CHECKED };
  }

  function roles(id: string, ...list: LegislatorRoles['roles']): LegislatorRoles {
    return { id: `ocd-person/${id}`, state: 'ZZ', roles: list };
  }

  const holderOf = (out: KnownOutput, personKey: string) =>
    out.officeholders.find((h) => h.person_key === personKey);

  it('holder dates for Congress', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        legislators: [representative('Z000101', 1)],
        federalMarks: federalMarks({ term_start: GROUNDED }),
        congressTerms: congressTerms([
          {
            bioguide: 'Z000101',
            terms: [
              houseTerm('2021-01-03', '2023-01-03', 2),
              houseTerm('2023-01-03', '2025-01-03'),
              houseTerm('2025-01-03', '2027-01-03'),
            ],
          },
        ]),
      }),
    );
    const [office] = officeOn(out, 'tiger:cd:9901', 'us-house');
    const holder = holderOf(out, 'bioguide:Z000101');
    expect(holder).toMatchObject({
      source_key: `${office?.slug ?? ''}|bioguide:Z000101|`,
      since: '2023-01-03',
      until: null,
      term_end: '2027-01-03',
    });
    expect(holder?.field_meta).toEqual({
      since: {
        source_url: LEGISLATORS_YAML_URL,
        quote: 'bioguide Z000101, start 2023-01-03',
        confidence: 'medium',
        checked_at: CHECKED,
      },
      term_end: {
        source_url: LEGISLATORS_YAML_URL,
        quote: 'bioguide Z000101, end 2027-01-03',
        confidence: 'high',
        checked_at: CHECKED,
        second_source_url: CONGRESS_TERM_START.source_url,
      },
    });
    expect(out.conflicts).toEqual([]);
    expect(out.counts).toMatchObject({
      holders_since_known: 1,
      holders_term_end_known: 1,
      holders_term_end_agree: 1,
      holders_term_end_conflict: 0,
    });
  });

  it('an ungrounded term-start quote leaves the term end at medium from the file', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        legislators: [representative('Z000101', 1)],
        congressTerms: congressTerms([
          { bioguide: 'Z000101', terms: [houseTerm('2025-01-03', '2027-01-03')] },
        ]),
      }),
    );
    const meta = holderOf(out, 'bioguide:Z000101')?.field_meta['term_end'];
    expect(meta?.confidence).toBe('medium');
    expect(meta?.second_source_url).toBeUndefined();
  });

  it('a disagreeing term end is kept as a conflict', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        legislators: [representative('Z000102', 2)],
        federalMarks: federalMarks({ term_start: GROUNDED }),
        congressTerms: congressTerms([
          { bioguide: 'Z000102', terms: [houseTerm('2025-01-03', '2026-12-15', 2)] },
        ]),
      }),
    );
    const holder = holderOf(out, 'bioguide:Z000102');
    expect(holder?.term_end).toBe('2026-12-15');
    expect(holder?.field_meta['term_end']).toEqual({
      source_url: LEGISLATORS_YAML_URL,
      quote: 'bioguide Z000102, end 2026-12-15',
      confidence: 'medium',
      checked_at: CHECKED,
      conflict: [
        {
          value: '2027-01-03',
          source_url: CONGRESS_TERM_START.source_url,
          quote: CONGRESS_TERM_START.quote,
          checked_at: GROUNDED.checked_at,
        },
      ],
    });
    expect(out.conflicts).toEqual([
      {
        table: 'officeholders',
        row_key: holder?.source_key,
        field: 'term_end',
        chosen: { value: '2026-12-15', source_url: LEGISLATORS_YAML_URL, checked_at: CHECKED },
        others: [
          {
            value: '2027-01-03',
            source_url: CONGRESS_TERM_START.source_url,
            quote: CONGRESS_TERM_START.quote,
            checked_at: GROUNDED.checked_at,
          },
        ],
      },
    ]);
    expect(out.conflicts.map((row) => ConflictRowSchema.parse(row))).toHaveLength(1);
    for (const name of ['Fixture Senator Z000102', 'Senator Z000102']) {
      expect(JSON.stringify(out.conflicts)).not.toContain(name);
    }
    expect(out.counts).toMatchObject({ holders_term_end_conflict: 1, holders_term_end_agree: 0 });
  });

  it('legislator dates without a term-start rule are medium', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
        legislature: legislature([
          roles(
            's1',
            { type: 'upper', district: '1', startDate: '2023-01-01', endDate: '2027-01-01' },
            { type: 'upper', district: '1', startDate: '2019-01-01', endDate: '2023-01-01' },
            { type: 'lower', district: '4', startDate: '2015-01-01', endDate: '2019-01-01' },
          ),
        ]),
      }),
    );
    const holder = holderOf(out, 'openstates:ocd-person/s1');
    expect(holder).toMatchObject({ since: '2019-01-01', term_end: '2027-01-01' });
    expect(holder?.field_meta).toEqual({
      person: {
        source_url: 'https://data.openstates.org/people/current/zz.csv',
        quote: 'Fixture Legislator s1',
        checked_at: CHECKED,
        confidence: 'medium',
      },
      since: {
        source_url: OPENSTATES_ZZ,
        quote: 'ocd-person/s1, start_date 2019-01-01',
        confidence: 'medium',
        checked_at: CHECKED,
      },
      term_end: {
        source_url: OPENSTATES_ZZ,
        quote: 'ocd-person/s1, end_date 2027-01-01',
        confidence: 'medium',
        checked_at: CHECKED,
      },
    });
  });

  it("legislator term ends are checked against the chamber's term start", async () => {
    const template = await zzTemplateOutput();
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [fixtureLegislator('s1', 'upper', '1'), fixtureLegislator('s2', 'upper', '2')],
        legislature: legislature([
          roles('s1', {
            type: 'upper',
            district: '1',
            startDate: '2023-01-01',
            endDate: '2027-01-01',
          }),
          // District 2 is elected in 2028 (group B): its holder's term runs to 2029.
          roles('s2', {
            type: 'upper',
            district: '2',
            startDate: '2025-01-01',
            endDate: '2027-01-01',
          }),
        ]),
      }),
    );
    const rule = template.template.legislature[0]?.term_start;
    const agreeing = holderOf(out, 'openstates:ocd-person/s1')?.field_meta['term_end'];
    expect(agreeing).toMatchObject({ confidence: 'high', second_source_url: rule?.source_url });
    const disagreeing = holderOf(out, 'openstates:ocd-person/s2')?.field_meta['term_end'];
    expect(disagreeing).toMatchObject({
      confidence: 'medium',
      conflict: [{ value: '2029-01-01', source_url: rule?.source_url, quote: rule?.quote }],
    });
    expect(out.conflicts.map((row) => row.row_key)).toEqual([
      holderOf(out, 'openstates:ocd-person/s2')?.source_key,
    ]);
  });

  it('takes chamber and district from the publisher archive over a mismatched CSV row and holds ended terms', async () => {
    // CSV places s1 in district 1, while the archive shows s1 serves in district 3.
    const corrected = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
        legislature: legislature([
          roles('s1', { type: 'upper', district: '3', startDate: '2023-01-01', endDate: null }),
        ]),
      }),
    );
    expect(holderOf(corrected, 'openstates:ocd-person/s1')).toMatchObject({
      office_key: 'zz-fixture-state-state-senate-district-3',
      since: '2023-01-01',
      term_end: null,
    });
    expect(corrected.counts.legislator_seat_corrected).toBe(1);

    // An ended legislator whose CSV row carried the prior row's district is placed on their
    // own archive seat with term_ended_on during the 60-day hold window.
    const heldJan10 = buildKnownBodies(
      await knownInput({
        today: '2027-01-10',
        now: new Date('2027-01-10T15:00:00.000Z'),
        districts: zzDistricts(),
        openStates: [
          fixtureLegislator('s1', 'upper', '1'),
          fixtureLegislator('s2', 'upper', '1'), // corrupted CSV seat copied from s1
        ],
        legislature: legislature([
          roles('s1', {
            type: 'upper',
            district: '1',
            startDate: '2025-01-01',
            endDate: '2029-01-01',
          }),
          roles('s2', {
            type: 'upper',
            district: '2',
            startDate: '2023-01-01',
            endDate: '2026-12-31',
          }),
          roles('s3', {
            type: 'upper',
            district: '3',
            startDate: '2027-01-01',
            endDate: '2031-01-01',
          }),
        ]),
      }),
    );
    expect(holderOf(heldJan10, 'openstates:ocd-person/s2')).toMatchObject({
      office_key: 'zz-fixture-state-state-senate-district-2',
      since: '2023-01-01',
      term_end: '2026-12-31',
      term_ended_on: '2026-12-31',
    });
    expect(
      holderOf(heldJan10, 'openstates:ocd-person/s2')?.field_meta['term_ended_on'],
    ).toMatchObject({
      source_url: 'https://github.com/openstates/people/tree/main/data/zz/legislature',
      quote: 'ocd-person/s2, end_date 2026-12-31',
    });
    expect(heldJan10.counts.legislator_seat_corrected).toBe(1);
    expect(heldJan10.counts.legislator_held_past_term_end).toBe(1);
    expect(heldJan10.counts.legislator_archive_only_current).toBe(1);

    // Past the 60-day hold window (2027-03-02), the ended legislator is no longer mapped onto a seat.
    const expired = buildKnownBodies(
      await knownInput({
        today: '2027-03-02',
        now: new Date('2027-03-02T15:00:00.000Z'),
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s2', 'upper', '1')],
        legislature: legislature([
          roles('s2', {
            type: 'upper',
            district: '2',
            startDate: '2023-01-01',
            endDate: '2026-12-31',
          }),
        ]),
      }),
    );
    expect(holderOf(expired, 'openstates:ocd-person/s2')).toBeUndefined();

    // A legislator with no archive entry gets no dates.
    const noArchive = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
        legislature: legislature([]),
      }),
    );
    expect(holderOf(noArchive, 'openstates:ocd-person/s1')).toMatchObject({
      since: null,
      term_end: null,
      field_meta: {},
    });
    expect(noArchive.counts.holders_since_known).toBe(0);
  });

  it('Congress eligibility', async () => {
    const out = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        legislators: [senator('Z000001', 1)],
        federalMarks: federalMarks({
          house_eligibility_0: GROUNDED,
          house_eligibility_1: GROUNDED,
          house_eligibility_2: GROUNDED,
        }),
      }),
    );
    const [house] = officeOn(out, 'tiger:cd:9901', 'us-house');
    expect(house?.eligibility).toEqual(
      HOUSE_ELIGIBILITY.map((item) => ({
        kind: item.kind,
        value: item.value,
        quote: item.quote,
        source_url: item.source_url,
        confidence: 'medium',
      })),
    );
    expect(house?.eligibility?.every((item) => item.quote !== null)).toBe(true);
    const [senate] = out.offices.filter((o) => o.office_type_id === 'us-senate');
    expect(senate?.eligibility?.map((item) => [item.kind, item.value, item.confidence])).toEqual([
      ['min_age', '30', 'low'],
      ['other', 'a citizen of the United States for nine years', 'low'],
      ['residency', 'an inhabitant of the State', 'low'],
    ]);
  });
});

/** A made-up `executive.yaml`: a President with no bioguide id and a Vice President with one. */
const EXECUTIVE_YAML = [
  '- id:',
  '    govtrack: 900001',
  '  name:',
  '    first: Chief',
  '    last: Fixture',
  '  terms:',
  '  - type: prez',
  "    start: '2025-01-20'",
  "    end: '2029-01-20'",
  '    party: Republican',
  '    how: election',
  '- id:',
  '    bioguide: Z000099',
  '    govtrack: 900002',
  '  name:',
  '    first: Deputy',
  '    last: Fixture',
  '    official_full: Deputy Q. Fixture',
  '  terms:',
  '  - type: viceprez',
  "    start: '2025-01-20'",
  "    end: '2029-01-20'",
  '    party: Democrat',
  '    how: election',
  '',
].join('\n');

let nationRun = 0;

/** A context whose fetcher answers the executive file and the two constitution pages. */
async function nationContext(bucket: DataBucket, executive: string | null = EXECUTIVE_YAML) {
  const pages = new Map<string, string>();
  for (const name of ['constitution-transcript.html', 'amendments-11-27.html']) {
    const { bytes, meta } = await readSavedSample(join(KNOWN_FIXTURES, name));
    pages.set(meta.url, new TextDecoder('utf-8').decode(bytes));
  }
  const fetcher = scriptFetcher(bucket, (req) => {
    if (req.url === EXECUTIVE_URL) {
      return executive === null
        ? { kind: 'error', status: 503, reason: 'http_status' }
        : { body: executive, contentType: 'text/yaml; charset=utf-8' };
    }
    const html = pages.get(req.url);
    return html === undefined
      ? { kind: 'disallowed', reason: 'blocked_host' }
      : { body: html, contentType: 'text/html; charset=utf-8' };
  });
  nationRun += 1;
  return s09Context(bucket, fetcher, { runId: `nation-${String(nationRun)}` });
}

async function stageRows<T>(
  bucket: DataBucket,
  name: string,
  schema: Parameters<typeof readStageRows<T>>[4],
): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of readStageRows(bucket, 's02-known', 'US', name, schema)) rows.push(row);
  return rows;
}

describe('the US step', () => {
  it('the US step writes the two offices', async () => {
    const bucket = createMemoryBucket();
    const ctx = await nationContext(bucket);
    const result = await runStage(makeS02Known({ rulesFor: () => null }), ctx, ['US'], {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's02-known', 'US');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      [
        'elections',
        'elector_contests',
        'office_powers',
        'officeholders',
        'offices',
        'people',
        'person_sources',
      ].sort(),
    );
    const detail = meta?.checks.find((check) => check.name === 'known')?.detail ?? '';
    expect(detail.split(' ')).toEqual(
      expect.arrayContaining(['nation_offices=2', 'elector_contests=112']),
    );

    const offices = await stageRows(bucket, 'offices', BOfficeSchema);
    expect(
      offices.map((o) => [o.slug, o.title, o.office_type_id, o.term_years, o.term_limit_terms]),
    ).toEqual([
      ['president-of-the-united-states', 'President of the United States', 'us-president', 4, 2],
      [
        'vice-president-of-the-united-states',
        'Vice President of the United States',
        'us-vice-president',
        4,
        null,
      ],
    ]);
    const [president, vice] = offices;
    expect(president?.eligibility?.map((item) => [item.kind, item.value])).toEqual(
      PRESIDENT_ELIGIBILITY.map((item) => [item.kind, item.value]),
    );
    expect(president?.eligibility?.every((item) => item.confidence === 'medium')).toBe(true);
    expect(vice?.eligibility).toHaveLength(3);
    for (const [office, pay] of [
      [president, PRESIDENCY_PAY['us-president']],
      [vice, PRESIDENCY_PAY['us-vice-president']],
    ] as const) {
      expect(office?.pay_annual_cents).toBe(pay?.value ?? null);
      if (pay !== null) {
        expect(office?.field_meta['pay_annual_cents']).toMatchObject({
          source_url: pay.source_url,
          quote: pay.quote,
          rule_citation: pay.citation,
        });
      }
    }
    expect(president?.field_meta['term_years']).toMatchObject({
      source_url: PRESIDENT_TERM.source_url,
      confidence: 'medium',
    });

    const holders = await stageRows(bucket, 'officeholders', BOfficeholderSchema);
    expect(holders.map((h) => [h.person_key, h.since, h.term_end])).toEqual([
      ['uspres:900001', '2025-01-20', '2029-01-20'],
      ['bioguide:Z000099', '2025-01-20', '2029-01-20'],
    ]);
    const people = await stageRows(bucket, 'people', BPersonSchema);
    expect(people.map((p) => p.name).sort()).toEqual(['Chief Fixture', 'Deputy Q. Fixture']);
    const contests = await stageRows(bucket, 'elector_contests', BElectorContestSchema);
    expect(contests).toHaveLength(112);
    expect(meta?.datasets['congress-executive']).toBeDefined();
  });

  it('without the executive file the offices load with no holder', async () => {
    const bucket = createMemoryBucket();
    const ctx = await nationContext(bucket, null);
    const result = await runStage(makeS02Known({ rulesFor: () => null }), ctx, ['US'], {
      dryRun: false,
    });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's02-known', 'US');
    expect(meta?.checks.find((c) => c.name === 'holder_dates:congress-executive')).toMatchObject({
      passed: false,
    });
    expect(await stageRows(bucket, 'offices', BOfficeSchema)).toHaveLength(2);
    expect(await stageRows(bucket, 'officeholders', BOfficeholderSchema)).toEqual([]);
  });

  it('lists US after the states when stage 1 has a US output', async () => {
    const bucket = createMemoryBucket();
    const ctx = await nationContext(bucket);
    const base = (states: readonly string[]): StageModule => ({
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve([...states]),
      async run(_ctx, _state, opts) {
        return { files: [await opts.out.writeRows('coverage', [])], checks: [], datasets: {} };
      },
    });
    await runStage(base(['WY', 'AK']), ctx, ['WY', 'AK'], { dryRun: false });
    const stage = makeS02Known({ rulesFor: () => null });
    expect(await stage.states(ctx)).toEqual(['AK', 'WY']);
    await runStage(base(['US']), ctx, ['US'], { dryRun: false });
    expect(await stage.states(ctx)).toEqual(['AK', 'WY', 'US']);
  });

  it('clears the turnover hold for a continuing incumbent once the archive shows new starts in the chamber', async () => {
    const termStartRule = {
      value: {
        kind: 'dates' as const,
        dates: { '2024': '2025-01-08', '2026': '2027-01-11', '2028': '2029-01-10' },
        fallback: null,
      },
      source_url: 'https://example.test/zz/const',
      quote: 'Members take office when the regular session convenes.',
      citation: 'ZZ Const. art. V, sec. 7',
    };
    const template = await zzWithChamber('state-house', singleHouse({ term_start: termStartRule }));
    const continuing = fixtureLegislator('h-keep', 'lower', '1');
    const freshman = fixtureLegislator('h-new', 'lower', '2');
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2027-01-15T00:00:00.000Z',
      rows: new Map([
        [
          continuing.id,
          {
            id: continuing.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2025-01-08', endDate: null }],
          },
        ],
        [
          freshman.id,
          {
            id: freshman.id,
            state: 'ZZ',
            roles: [
              { type: 'lower', district: '2', startDate: '2025-01-08', endDate: '2027-01-11' },
              { type: 'lower', district: '2', startDate: '2027-01-11', endDate: null },
            ],
          },
        ],
      ]),
    };

    const out = buildKnownBodies(
      await knownInput({
        today: '2027-01-15',
        now: new Date('2027-01-15T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [continuing, freshman],
        legislature,
      }),
    );

    const continuingRow = out.officeholders.find(
      (h) => h.person_key === `openstates:${continuing.id}`,
    );
    expect(continuingRow).toMatchObject({
      since: '2025-01-08',
      term_end: '2029-01-10',
    });
    expect(continuingRow?.term_ended_on).toBeUndefined();
    expect(out.counts.legislator_held_past_term_end).toBe(0);

    const freshmanRow = out.officeholders.find((h) => h.person_key === `openstates:${freshman.id}`);
    expect(freshmanRow).toMatchObject({
      since: '2025-01-08',
      term_end: '2029-01-10',
    });
    expect(freshmanRow?.term_ended_on).toBeUndefined();
  });

  it('drops an older un-ended incumbent when a newer member has started in the same single-member district', async () => {
    const termStartRule = {
      value: {
        kind: 'dates' as const,
        dates: { '2024': '2025-01-08', '2026': '2027-01-11', '2028': '2029-01-10' },
        fallback: null,
      },
      source_url: 'https://example.test/zz/const',
      quote: 'Members take office when the regular session convenes.',
      citation: 'ZZ Const. art. V, sec. 7',
    };
    const template = await zzWithChamber('state-house', singleHouse({ term_start: termStartRule }));
    const older = fixtureLegislator('h-old', 'lower', '1');
    const newer = fixtureLegislator('h-new', 'lower', '1');
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2027-01-15T00:00:00.000Z',
      rows: new Map([
        [
          older.id,
          {
            id: older.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2025-01-08', endDate: null }],
          },
        ],
        [
          newer.id,
          {
            id: newer.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2027-01-11', endDate: null }],
          },
        ],
      ]),
    };

    const out = buildKnownBodies(
      await knownInput({
        today: '2027-01-15',
        now: new Date('2027-01-15T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [older, newer],
        legislature,
      }),
    );

    const [districtOneOffice] = officeOn(out, 'tiger:sldl:99001', 'state-house');
    expect(districtOneOffice).toBeDefined();
    const districtOneHolders = out.officeholders.filter(
      (h) => h.office_key === districtOneOffice?.slug,
    );
    expect(districtOneHolders).toHaveLength(1);
    expect(districtOneHolders[0]).toMatchObject({
      person_key: `openstates:${newer.id}`,
      since: '2027-01-11',
      term_end: '2029-01-10',
    });
    expect(districtOneHolders[0]?.term_ended_on).toBeUndefined();
    expect(
      out.officeholders.find((h) => h.person_key === `openstates:${older.id}`),
    ).toBeUndefined();
    expect(out.counts.holders_exceed_seats).toBe(0);
  });

  it('keeps a continuing member in a multi-member district when another seat has a newly started member', async () => {
    const termStartRule = {
      value: {
        kind: 'dates' as const,
        dates: { '2024': '2025-01-08', '2026': '2027-01-11', '2028': '2029-01-10' },
        fallback: null,
      },
      source_url: 'https://example.test/zz/const',
      quote: 'Members take office when the regular session convenes.',
      citation: 'ZZ Const. art. V, sec. 7',
    };
    const template = await zzWithChamber('state-house', (house) => ({
      ...house,
      title: 'State Representative, District {label}',
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'together',
        position_label_pattern: null,
      },
      term_start: termStartRule,
    }));
    const continuing = fixtureLegislator('h-keep', 'lower', '1');
    const newer = fixtureLegislator('h-new', 'lower', '1');
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2027-01-15T00:00:00.000Z',
      rows: new Map([
        [
          continuing.id,
          {
            id: continuing.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2025-01-08', endDate: null }],
          },
        ],
        [
          newer.id,
          {
            id: newer.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2027-01-11', endDate: null }],
          },
        ],
      ]),
    };

    const out = buildKnownBodies(
      await knownInput({
        today: '2027-01-15',
        now: new Date('2027-01-15T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [continuing, newer],
        legislature,
      }),
    );

    const [districtOneOffice] = officeOn(out, 'tiger:sldl:99001', 'state-house');
    expect(districtOneOffice?.seats).toBe(2);
    const districtOneHolders = out.officeholders.filter(
      (h) => h.office_key === districtOneOffice?.slug,
    );
    expect(districtOneHolders.map((h) => h.person_key).sort()).toEqual(
      [`openstates:${continuing.id}`, `openstates:${newer.id}`].sort(),
    );
    const continuingRow = districtOneHolders.find(
      (h) => h.person_key === `openstates:${continuing.id}`,
    );
    expect(continuingRow).toMatchObject({
      since: '2025-01-08',
      term_end: '2029-01-10',
    });
    expect(continuingRow?.term_ended_on).toBeUndefined();
    const newerRow = districtOneHolders.find((h) => h.person_key === `openstates:${newer.id}`);
    expect(newerRow).toMatchObject({
      since: '2027-01-11',
      term_end: '2029-01-10',
    });
    expect(newerRow?.term_ended_on).toBeUndefined();
    expect(out.counts.holders_exceed_seats).toBe(0);
  });

  it('keeps a continuing member unmarked in a Washington two-position house district when members fit the two seats, and holds when over capacity', async () => {
    const termStartRule = {
      value: {
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'mon' as const },
        year_offset: 1,
      },
      source_url: 'https://app.leg.wa.gov/RCW/default.aspx?cite=44.04.021',
      quote: 'The regular term of office shall commence on the second Monday in January.',
      citation: 'RCW 44.04.021',
    };
    const template = await zzWithChamber('state-house', (house) => ({
      ...house,
      title: 'State Representative, District {label}, {position}',
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'positions',
        position_label_pattern: 'Position {n}',
      },
      district_groups: [{ group: 'A', districts: 'all', every: 2, first: 2024 }],
      term_start: termStartRule,
    }));
    const waDistricts = [
      district('WA', 'tiger:state:53', 'Washington', 1000),
      district('WA', 'tiger:sldl:53001', 'Legislative District 1', 500),
      district('WA', 'tiger:sldl:53002', 'Legislative District 2', 500),
    ];
    const continuingPos1 = {
      ...fixtureLegislator('wa-p1', 'lower', '1'),
      name: 'Alice Keep',
      givenName: 'Alice',
      familyName: 'Keep',
    };
    const newerPos2 = {
      ...fixtureLegislator('wa-p2', 'lower', '1'),
      name: 'Bob Fresh',
      givenName: 'Bob',
      familyName: 'Fresh',
    };
    const oldPos2 = {
      ...fixtureLegislator('wa-p2-old', 'lower', '1'),
      name: 'Carol Outgoing',
      givenName: 'Carol',
      familyName: 'Outgoing',
    };
    const waHouse = new Map([
      [
        continuingPos1.id,
        {
          district: '1',
          position: 1 as const,
          name: 'Alice Keep',
          party: 'Democratic' as const,
          quote: 'District 1 Position 1 Alice Keep (D)',
        },
      ],
      [
        newerPos2.id,
        {
          district: '1',
          position: 2 as const,
          name: 'Bob Fresh',
          party: 'Democratic' as const,
          quote: 'District 1 Position 2 Bob Fresh (D)',
        },
      ],
    ]);
    const baseRoles = new Map<string, LegislatorRoles>([
      [
        continuingPos1.id,
        {
          id: continuingPos1.id,
          state: 'WA',
          roles: [{ type: 'lower', district: '1', startDate: '2023-01-09', endDate: null }],
        },
      ],
      [
        newerPos2.id,
        {
          id: newerPos2.id,
          state: 'WA',
          roles: [{ type: 'lower', district: '1', startDate: '2025-01-13', endDate: null }],
        },
      ],
    ]);

    const fit = buildKnownBodies(
      await knownInput({
        state: 'WA',
        stateFips: '53',
        stateName: 'Washington',
        today: '2025-01-15',
        now: new Date('2025-01-15T12:00:00.000Z'),
        districts: waDistricts,
        template,
        rules: ZZ_RULES,
        openStates: [continuingPos1, newerPos2],
        legislature: { checkedAt: '2025-01-15T00:00:00.000Z', rows: baseRoles },
        waHouse,
      }),
    );
    const pos1Fit = fit.officeholders.find(
      (h) => h.person_key === `openstates:${continuingPos1.id}`,
    );
    const pos2Fit = fit.officeholders.find((h) => h.person_key === `openstates:${newerPos2.id}`);
    expect(pos1Fit?.term_ended_on).toBeUndefined();
    expect(pos2Fit?.term_ended_on).toBeUndefined();

    // When an un-removed predecessor stays in the same two-position district (3 names > 2 seats),
    // the newer member blocks clearing the hold on the older member.
    const overRoles = new Map(baseRoles);
    overRoles.set(oldPos2.id, {
      id: oldPos2.id,
      state: 'WA',
      roles: [{ type: 'lower', district: '1', startDate: '2023-01-09', endDate: null }],
    });
    const over = buildKnownBodies(
      await knownInput({
        state: 'WA',
        stateFips: '53',
        stateName: 'Washington',
        today: '2025-01-15',
        now: new Date('2025-01-15T12:00:00.000Z'),
        districts: waDistricts,
        template,
        rules: ZZ_RULES,
        openStates: [continuingPos1, newerPos2, oldPos2],
        legislature: { checkedAt: '2025-01-15T00:00:00.000Z', rows: overRoles },
        waHouse,
      }),
    );
    const pos1Over = over.officeholders.find(
      (h) => h.person_key === `openstates:${continuingPos1.id}`,
    );
    expect(pos1Over?.term_ended_on).toBe('2025-01-13');
    expect(pos1Over?.until).toBeNull();
    expect(pos1Over?.term_end).toBeNull();
  });

  it('never marks a staggered mid-term colleague and keeps them through deriveHolders and assemble with a certified result', async () => {
    const dec1Rule = {
      value: { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: 'https://example.test/zz/const-senate',
      quote: 'Senators take office on the first day of December next succeeding their election.',
      citation: 'ZZ Const. art. IV, sec. 7',
    };
    const template = await zzWithChamber('state-senate', (senate) => ({
      ...senate,
      title: 'State Senator, District {label}',
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'together',
        position_label_pattern: null,
      },
      district_groups: [{ group: 'A', districts: 'all', every: 2, first: 2022, seats_up: 1 }],
      term_years: { value: 4, ...FIXTURE_PROOF },
      term_start: dec1Rule,
    }));
    const midTerm = {
      ...fixtureLegislator('s-mid', 'upper', '1'),
      name: 'Dana Midterm',
      givenName: 'Dana',
      familyName: 'Midterm',
    };
    const outgoing = {
      ...fixtureLegislator('s-out', 'upper', '1'),
      name: 'Evan Outgoing',
      givenName: 'Evan',
      familyName: 'Outgoing',
    };
    const incoming = {
      ...fixtureLegislator('s-in', 'upper', '1'),
      name: 'Fran Incoming',
      givenName: 'Fran',
      familyName: 'Incoming',
    };
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2026-12-26T00:00:00.000Z',
      rows: new Map([
        [
          midTerm.id,
          {
            id: midTerm.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2024-12-01', endDate: null }],
          },
        ],
        [
          outgoing.id,
          {
            id: outgoing.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2022-12-01', endDate: null }],
          },
        ],
        [
          incoming.id,
          {
            id: incoming.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2026-12-01', endDate: null }],
          },
        ],
      ]),
    };

    // Even with only 2 seated (mid-term + incoming) or with outgoing still present (3 > 2),
    // the mid-term colleague whose own start (2024-12-01) lies in the running 4-year term is never marked.
    const known = buildKnownBodies(
      await knownInput({
        today: '2026-12-26',
        now: new Date('2026-12-26T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [midTerm, incoming],
        legislature,
      }),
    );
    const [senateOffice] = officeOn(known, 'tiger:sldu:99001', 'state-senate');
    if (senateOffice === undefined) throw new Error('expected senate district 1 office');
    const midRow = known.officeholders.find((h) => h.person_key === `openstates:${midTerm.id}`);
    const inRow = known.officeholders.find((h) => h.person_key === `openstates:${incoming.id}`);
    expect(midRow?.term_ended_on).toBeUndefined();
    expect(inRow?.term_ended_on).toBeUndefined();
    expect(midRow?.term_end).toBe('2028-12-01');
    expect(inRow?.term_end).toBe('2030-12-01');
    expect(midRow?.seat_up_next).toBe(true);
    expect(inRow?.seat_up_next).toBe(false);

    // Run through deriveHolders and assemble with a certified 2026 result for the newly elected seat.
    const certifiedResult = BResultSchema.parse({
      source_key: `${senateOffice.slug}|2026-11-03|general|`,
      office_key: senateOffice.slug,
      election_key: null,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      certified: true,
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: true,
      candidates: [
        { name: 'Fran Incoming', party: 'democratic', votes: 600, winner: true },
        { name: 'Grace Runner', party: 'republican', votes: 400, winner: false },
      ],
      source_url: 'https://sos.example.test/results/2026',
      checked_at: '2026-12-10T00:00:00.000Z',
    });
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'ZZ',
      offices: [senateOffice],
      people: new Map(known.people.map((p) => [p.source_key, p])),
      holders: known.officeholders.filter((h) => h.office_key === senateOffice.slug),
      results: [certifiedResult],
      resultsCheckedAt: '2026-12-10T00:00:00.000Z',
      datasetOf: () => 'zz-results',
      termStarts: new Map([[senateOffice.slug, dec1Rule.value]]),
    });
    const assembled = assemble(
      {
        states: [
          {
            ...stateInputs({
              state: 'ZZ',
              known: {
                offices: [senateOffice],
                people: known.people,
                officeholders: known.officeholders.filter(
                  (h) => h.office_key === senateOffice.slug,
                ),
              },
              results: { results: [certifiedResult] },
            }),
            derive: {
              meta: stageMeta('s10-derive', 'ZZ'),
              people: [...derived.people],
              person_aliases: [...derived.aliases],
              officeholders: [...derived.officeholders],
              facts: [...derived.partyFacts, ...derived.termEndFacts],
              result_starts: [...derived.resultStarts],
            },
          },
        ],
        missing: [],
        zipCentroids: [],
        zipMeta: null,
        givenNameAliases: [],
        givenNameMeta: null,
        listingWebsites: new Map(),
        boundarySources: [],
      },
      '2026-12-26',
    );
    const finalHolders = (assembled.states[0]?.rows.officeholders ?? []).filter(
      (h) => h.office_key === senateOffice.slug,
    );
    expect(finalHolders.map((h) => h.person_key).sort()).toEqual(
      [`openstates:${midTerm.id}`, `openstates:${incoming.id}`].sort(),
    );
    expect(
      finalHolders.find((h) => h.person_key === `openstates:${midTerm.id}`)?.term_ended_on,
    ).toBeUndefined();
  });

  it('requires ~half of prior-cycle turnover (or a bounded grace window after first new start) before clearing a chamber hold', async () => {
    const termStartRule = {
      value: {
        kind: 'dates' as const,
        dates: { '2024': '2025-01-06', '2026': '2027-01-04', '2028': '2029-01-08' },
        fallback: null,
      },
      source_url: 'https://example.test/zz/const',
      quote: 'Members take office when the regular session convenes.',
      citation: 'ZZ Const. art. V, sec. 7',
    };
    const template = await zzWithChamber('state-house', singleHouse({ term_start: termStartRule }));
    const districts = [
      district('ZZ', 'tiger:state:99', 'Fixture State', 10_000),
      ...Array.from({ length: 10 }, (_, idx) =>
        district(
          'ZZ',
          `tiger:sldl:99${String(idx + 1).padStart(3, '0')}`,
          `House District ${String(idx + 1)}`,
          1000,
        ),
      ),
    ];
    const members = Array.from({ length: 10 }, (_, idx) =>
      fixtureLegislator(`mt-${String(idx + 1)}`, 'lower', String(idx + 1)),
    );
    // All 10 members started at the prior 2025 turnover (so half = 5 new starts required).
    // Only 2 stray Jan 2027 entries exist so far.
    const makeRoles = (newCount: number): HolderFile<ReadonlyMap<string, LegislatorRoles>> => ({
      checkedAt: '2027-01-15T00:00:00.000Z',
      rows: new Map(
        members.map((m, idx) => [
          m.id,
          {
            id: m.id,
            state: 'ZZ',
            roles:
              idx < newCount
                ? [
                    {
                      type: 'lower',
                      district: String(idx + 1),
                      startDate: '2025-01-06',
                      endDate: '2027-01-04',
                    },
                    {
                      type: 'lower',
                      district: String(idx + 1),
                      startDate: '2027-01-04',
                      endDate: null,
                    },
                  ]
                : [
                    {
                      type: 'lower',
                      district: String(idx + 1),
                      startDate: '2025-01-06',
                      endDate: null,
                    },
                  ],
          },
        ]),
      ),
    });

    // On Jan 15 (11 days after Jan 4): 2 stray entries MUST NOT clear the other 8 members.
    const stray = buildKnownBodies(
      await knownInput({
        today: '2027-01-15',
        now: new Date('2027-01-15T12:00:00.000Z'),
        districts,
        template,
        rules: ZZ_RULES,
        openStates: members,
        legislature: makeRoles(2),
      }),
    );
    expect(stray.counts.legislator_held_past_term_end).toBe(8);
    const heldMember = stray.officeholders.find(
      (h) => h.person_key === `openstates:${members[9]?.id ?? ''}`,
    );
    expect(heldMember?.term_ended_on).toBe('2027-01-04');
    expect(heldMember?.until).toBeNull();
    expect(heldMember?.term_end).toBeNull();

    // Once 5 new starts (>= half of 10 prior turnover starts) arrive, the remaining 5 clear.
    const halfReached = buildKnownBodies(
      await knownInput({
        today: '2027-01-15',
        now: new Date('2027-01-15T12:00:00.000Z'),
        districts,
        template,
        rules: ZZ_RULES,
        openStates: members,
        legislature: makeRoles(5),
      }),
    );
    expect(halfReached.counts.legislator_held_past_term_end).toBe(0);

    // Past the bounded grace window after the first new start (day 45+), a low-turnover chamber clears.
    const pastGrace = buildKnownBodies(
      await knownInput({
        today: '2027-02-20',
        now: new Date('2027-02-20T12:00:00.000Z'),
        districts,
        template,
        rules: ZZ_RULES,
        openStates: members,
        legislature: makeRoles(2),
      }),
    );
    expect(pastGrace.counts.legislator_held_past_term_end).toBe(0);
  });

  it('keeps the turnover hold active past day 60 when the archive has not updated the chamber', async () => {
    const termStartRule = {
      value: {
        kind: 'dates' as const,
        dates: { '2024': '2025-01-08', '2026': '2027-01-11', '2028': '2029-01-10' },
        fallback: null,
      },
      source_url: 'https://example.test/zz/const',
      quote: 'Members take office when the regular session convenes.',
      citation: 'ZZ Const. art. V, sec. 7',
    };
    const template = await zzWithChamber('state-house', singleHouse({ term_start: termStartRule }));
    const unconfirmed = fixtureLegislator('h-old', 'lower', '1');
    const upperFreshman = fixtureLegislator('s-new', 'upper', '1');
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2027-01-13T00:00:00.000Z',
      rows: new Map([
        [
          unconfirmed.id,
          {
            id: unconfirmed.id,
            state: 'ZZ',
            roles: [{ type: 'lower', district: '1', startDate: '2025-01-08', endDate: null }],
          },
        ],
        [
          upperFreshman.id,
          {
            id: upperFreshman.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2027-01-11', endDate: null }],
          },
        ],
      ]),
    };

    for (const [today, now] of [
      ['2027-01-13', new Date('2027-01-13T12:00:00.000Z')],
      ['2027-03-27', new Date('2027-03-27T12:00:00.000Z')],
    ] as const) {
      const out = buildKnownBodies(
        await knownInput({
          today,
          now,
          districts: zzDistricts(),
          template,
          rules: ZZ_RULES,
          openStates: [unconfirmed, upperFreshman],
          legislature,
        }),
      );

      const unconfirmedRow = out.officeholders.find(
        (h) => h.person_key === `openstates:${unconfirmed.id}`,
      );
      expect(unconfirmedRow).toMatchObject({
        since: '2025-01-08',
        until: null,
        term_end: null,
        term_ended_on: '2027-01-11',
      });
      expect(unconfirmedRow?.field_meta['term_ended_on']).toMatchObject({
        source_url: 'https://example.test/zz/const',
        rule_citation: 'ZZ Const. art. V, sec. 7',
      });
    }
  });

  it('evaluates days_after_election legislative term starts using the election date', async () => {
    const daysAfterRule = {
      value: {
        kind: 'days_after_election' as const,
        days: 1,
        nth_weekday: null,
      },
      source_url: 'https://example.test/zz/const-days',
      quote: 'Terms commence on the day after the general election.',
      citation: 'ZZ Const. art. IV, sec. 3',
    };
    const template = await zzWithChamber('state-house', singleHouse({ term_start: daysAfterRule }));
    const member = fixtureLegislator('h-al', 'lower', '1');
    const out = buildKnownBodies(
      await knownInput({
        today: '2026-06-15',
        now: new Date('2026-06-15T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [member],
      }),
    );
    const row = out.officeholders.find((h) => h.person_key === `openstates:${member.id}`);
    expect(row?.term_end).toBe('2026-11-04');
    expect(row?.term_ended_on).toBeUndefined();
  });

  it('derives individual term ends from each member start on partial-staggered multi-seat districts (WV Senate pattern)', async () => {
    const dec1Rule = {
      value: { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
      source_url: 'https://example.test/zz/const-senate',
      quote: 'Senators take office on the first day of December next succeeding their election.',
      citation: 'ZZ Const. art. IV, sec. 7',
    };
    const template = await zzWithChamber('state-senate', (senate) => ({
      ...senate,
      title: 'State Senator, District {label}',
      seats_per_district: {
        count: { value: 2, ...FIXTURE_PROOF },
        arrangement: 'together',
        position_label_pattern: null,
      },
      district_groups: [{ group: 'A', districts: 'all', every: 2, first: 2022, seats_up: 1 }],
      term_years: { value: 4, ...FIXTURE_PROOF },
      term_start: dec1Rule,
    }));

    const fresh2026 = fixtureLegislator('wv-2026', 'upper', '1');
    const mid2024 = fixtureLegislator('wv-2024', 'upper', '1');
    const veteran2018 = fixtureLegislator('wv-2018', 'upper', '2');
    const appointee = fixtureLegislator('wv-appt', 'upper', '2');

    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2026-12-26T00:00:00.000Z',
      rows: new Map([
        [
          fresh2026.id,
          {
            id: fresh2026.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2026-12-01', endDate: null }],
          },
        ],
        [
          mid2024.id,
          {
            id: mid2024.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '1', startDate: '2024-12-01', endDate: null }],
          },
        ],
        [
          veteran2018.id,
          {
            id: veteran2018.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '2', startDate: '2018-12-01', endDate: null }],
          },
        ],
        [
          appointee.id,
          {
            id: appointee.id,
            state: 'ZZ',
            roles: [{ type: 'upper', district: '2', startDate: '2025-03-15', endDate: null }],
          },
        ],
      ]),
    };

    const out = buildKnownBodies(
      await knownInput({
        today: '2026-12-26',
        now: new Date('2026-12-26T12:00:00.000Z'),
        districts: zzDistricts(),
        template,
        rules: ZZ_RULES,
        openStates: [fresh2026, mid2024, veteran2018, appointee],
        legislature,
      }),
    );

    const byPerson = (id: string) =>
      out.officeholders.find((h) => h.person_key === `openstates:${id}`);

    // Brand-new senator who started 2026-12-01 serves a full 4-year term ending 2030-12-01.
    expect(byPerson(fresh2026.id)).toMatchObject({
      since: '2026-12-01',
      term_end: '2030-12-01',
      seat_up_next: false,
    });
    expect(byPerson(fresh2026.id)?.term_ended_on).toBeUndefined();

    // Continuing mid-term colleague who started 2024-12-01 ends 2028-12-01 and is up next.
    expect(byPerson(mid2024.id)).toMatchObject({
      since: '2024-12-01',
      term_end: '2028-12-01',
      seat_up_next: true,
    });
    expect(byPerson(mid2024.id)?.term_ended_on).toBeUndefined();

    // Multi-term senator on the 2018 -> 2022 -> 2026 cycle ends 2030-12-01.
    expect(byPerson(veteran2018.id)).toMatchObject({
      since: '2018-12-01',
      term_end: '2030-12-01',
      seat_up_next: false,
    });

    // Mid-term appointee whose start date does not match a regular term start keeps term_end null.
    expect(byPerson(appointee.id)).toMatchObject({
      since: '2025-03-15',
      term_end: null,
      seat_up_next: null,
    });
  });

  it('resolves successor term end beyond the 1,095-day window for variable-term senates (MN 2030 on 2027-01-05)', async () => {
    const mnRules = rulesFor('MN');
    if (mnRules === null) throw new Error('MN rules module must be registered');
    const mnStart = {
      value: {
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' as const },
        year_offset: 1,
      },
      source_url: 'https://www.revisor.mn.gov/constitution/',
      quote:
        'The official year for the state of Minnesota commences on the first Monday in January in each year and all terms of office terminate at that time.',
      citation: 'Minn. Const. art. VII, sec. 7',
    };
    const template = await zzWithChamber('state-senate', (senate) => ({
      ...senate,
      title: 'State Senator, District {label}',
      seats_per_district: null,
      district_groups: [{ group: 'A', districts: 'all', every: 2, first: 2020 }],
      term_years: null,
      term_start: mnStart,
      schedule: 'mn_senate',
      track_set: 'mn_partisan',
    }));
    const senator1 = fixtureLegislator('mn-s1', 'upper', '1');
    const legislature: HolderFile<ReadonlyMap<string, LegislatorRoles>> = {
      checkedAt: '2027-01-05T00:00:00.000Z',
      rows: new Map([
        [
          senator1.id,
          {
            id: senator1.id,
            state: 'MN',
            roles: [{ type: 'upper', district: '1', startDate: '2027-01-04', endDate: null }],
          },
        ],
      ]),
    };

    const out = buildKnownBodies(
      await knownInput({
        state: 'MN',
        stateFips: '27',
        stateName: 'Minnesota',
        today: '2027-01-05',
        now: new Date('2027-01-05T12:00:00.000Z'),
        districts: zzDistricts().map((d) => ({
          ...d,
          source_key: d.source_key.replace('99', '27'),
        })),
        template,
        rules: mnRules,
        openStates: [senator1],
        legislature,
      }),
    );
    const row = out.officeholders.find((h) => h.person_key === `openstates:${senator1.id}`);
    expect(row).toMatchObject({
      since: '2027-01-04',
      term_end: '2031-01-06',
    });
    expect(row?.term_ended_on).toBeUndefined();
  });
});

describe('House Clerk sworn dates, vacancies, open PR guards, and Colorado term limits', () => {
  function rep(
    state: string,
    bioguide: string,
    districtNum: number,
    url: string | null = null,
  ): Legislator {
    return {
      bioguide,
      type: 'rep',
      state,
      district: districtNum,
      senateClass: null,
      party: 'Republican',
      firstName: 'Fixture',
      middleName: null,
      lastName: `Rep ${bioguide}`,
      suffix: null,
      fullName: `Fixture Rep ${bioguide}`,
      nickname: null,
      wikipediaTitle: null,
      url,
    };
  }

  it('ends a House member on the vacancy date from MemberData.xml and keeps Colorado 4 empty when Congress CSV drops it', async () => {
    const coDistricts = [
      district('CO', 'tiger:state:08', 'Colorado', 5_800_000),
      district('CO', 'tiger:cd:0804', 'Congressional District 4', 725_000),
      district('CO', 'tiger:cd:0801', 'Congressional District 1', 725_000),
    ];

    // Case 1: MemberData.xml marks CO04 vacant as of 2026-12-21 while the shared Congress file still lists the member.
    const xmlDec22 = parseClerkMemberRoster(
      '<MemberData publish-date="December 22, 2026">' +
        '<title-info><congress-num>119</congress-num></title-info>' +
        '<members>' +
        '<member><statedistrict>CO01</statedistrict>' +
        '<member-info><bioguideID>Z000801</bioguideID>' +
        '<sworn-date date="20250103">January 3, 2025</sworn-date></member-info></member>' +
        '<member><statedistrict>CO04</statedistrict>' +
        '<member-info><bioguideID/><footnote>Vacancy due to resignation, December 21, 2026.</footnote></member-info>' +
        '<predecessor-info cause="R"><pred-memindex>Z000804</pred-memindex>' +
        '<pred-vacate-date date="20261221">December 21, 2026</pred-vacate-date></predecessor-info>' +
        '</member></members></MemberData>',
    );
    const outEnded = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2026-12-25',
        now: new Date('2026-12-25T15:00:00.000Z'),
        districts: coDistricts,
        legislators: [
          rep('CO', 'Z000801', 1, 'https://z000801.house.gov'),
          rep('CO', 'Z000804', 4, 'https://z000804.house.gov'),
        ],
        clerkHouse: { rows: xmlDec22, checkedAt: '2026-12-25T15:00:00.000Z' },
      }),
    );
    const co04Holder = outEnded.officeholders.find((h) => h.person_key === 'bioguide:Z000804');
    expect(co04Holder?.until).toBe('2026-12-21');
    expect(outEnded.counts.house_clerk_vacancies).toBe(1);
    expect(outEnded.people.find((p) => p.source_key === 'bioguide:Z000801')?.website).toBe(
      'https://z000801.house.gov',
    );
    expect(outEnded.people.find((p) => p.source_key === 'bioguide:Z000804')?.website).toBeNull();

    // Case 2: Dec 3 MemberData.xml still lists CO04, while congress-legislators already removed CO04.
    // Keeping the shared Congress file as second record means CO04 stays empty (never resurrected).
    const xmlDec3 = parseClerkMemberRoster(
      '<MemberData publish-date="December 3, 2026">' +
        '<title-info><congress-num>119</congress-num></title-info>' +
        '<members><member><statedistrict>CO04</statedistrict>' +
        '<member-info><bioguideID>Z000804</bioguideID>' +
        '<sworn-date date="20250103">January 3, 2025</sworn-date></member-info></member></members></MemberData>',
    );
    const outEmpty = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2026-12-25',
        now: new Date('2026-12-25T15:00:00.000Z'),
        districts: coDistricts,
        legislators: [rep('CO', 'Z000801', 1)],
        clerkHouse: { rows: xmlDec3, checkedAt: '2026-12-25T15:00:00.000Z' },
      }),
    );
    const co04Office = officeOn(outEmpty, 'tiger:cd:0804', 'us-house')[0];
    expect(outEmpty.officeholders.filter((h) => h.office_key === co04Office?.slug)).toEqual([]);
  });

  it('rejects a 119th-Congress file on January 3, 2027 and applies sworn days from the 120th-Congress file', async () => {
    const xml119 = parseClerkMemberRoster(
      '<MemberData publish-date="December 3, 2026">' +
        '<title-info><congress-num>119</congress-num></title-info>' +
        '<members><member><statedistrict>ZZ01</statedistrict>' +
        '<member-info><bioguideID>Z000901</bioguideID>' +
        '<sworn-date date="20250103">January 3, 2025</sworn-date></member-info></member></members></MemberData>',
    );
    const stale = buildKnownBodies(
      await knownInput({
        today: '2027-01-03',
        now: new Date('2027-01-03T18:00:00.000Z'),
        districts: zzDistricts(),
        legislators: [rep('ZZ', 'Z000901', 1)],
        clerkHouse: { rows: xml119, checkedAt: '2027-01-03T18:00:00.000Z' },
      }),
    );
    expect(stale.counts.house_clerk_stale_congress).toBe(1);
    expect(stale.counts.house_clerk_sworn).toBe(0);
    expect(stale.officeholders.find((h) => h.person_key === 'bioguide:Z000901')?.since).toBeNull();

    const xml120 = parseClerkMemberRoster(
      '<MemberData publish-date="January 3, 2027">' +
        '<title-info><congress-num>120</congress-num></title-info>' +
        '<members>' +
        '<member><statedistrict>ZZ01</statedistrict>' +
        '<member-info><bioguideID>Z000901</bioguideID>' +
        '<sworn-date date="20270103">January 3, 2027</sworn-date></member-info></member>' +
        '<member><statedistrict>ZZ02</statedistrict>' +
        '<member-info><bioguideID>Z000902</bioguideID>' +
        '<sworn-date date="20270103">January 3, 2027</sworn-date></member-info></member>' +
        '</members></MemberData>',
    );
    const fresh = buildKnownBodies(
      await knownInput({
        today: '2027-01-03',
        now: new Date('2027-01-03T18:00:00.000Z'),
        districts: zzDistricts(),
        legislators: [rep('ZZ', 'Z000901', 1), rep('ZZ', 'Z000902', 2)],
        congressTerms: {
          checkedAt: '2027-01-03T18:00:00.000Z',
          rows: new Map([
            // Newly sworn member agreeing on 2027-01-03 -> promoted to high confidence.
            [
              'Z000901',
              {
                bioguide: 'Z000901',
                terms: [
                  {
                    type: 'rep',
                    start: '2027-01-03',
                    end: '2029-01-03',
                    state: 'ZZ',
                    district: 1,
                    senateClass: null,
                  },
                ],
              },
            ],
            // Z000902 not yet in legislators-current.yaml -> gets sworn day directly from Clerk.
          ]),
        },
        clerkHouse: { rows: xml120, checkedAt: '2027-01-03T18:00:00.000Z' },
      }),
    );
    expect(fresh.counts.house_clerk_stale_congress).toBe(0);
    expect(fresh.counts.house_clerk_sworn).toBe(2);
    const h1 = fresh.officeholders.find((h) => h.person_key === 'bioguide:Z000901');
    expect(h1?.since).toBe('2027-01-03');
    expect(h1?.field_meta['since']).toMatchObject({
      confidence: 'high',
      source_url: CLERK_MEMBERS_URL,
      second_source_url: LEGISLATORS_YAML_URL,
    });
    const h2 = fresh.officeholders.find((h) => h.person_key === 'bioguide:Z000902');
    expect(h2?.since).toBe('2027-01-03');
    expect(h2?.field_meta['since']).toMatchObject({
      source_url: CLERK_MEMBERS_URL,
      confidence: 'medium',
    });
  });

  it('treats openstates/people pull requests as a second record only and never alters people or holders alone', async () => {
    const pulls = summarizeOpenStatesPullSignals(
      [
        {
          pullNumber: 9890,
          updatedAt: '2026-12-17T08:00:00Z',
          state: 'ZZ',
          kind: 'retired_member',
          secondRecordOnly: true,
        },
        {
          pullNumber: 9890,
          updatedAt: '2026-12-17T08:00:00Z',
          state: 'ZZ',
          kind: 'new_member',
          secondRecordOnly: true,
        },
      ],
      { newestPullNumber: 9890, inspectedPulls: 1, truncatedPulls: [] },
    );
    const base = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
      }),
    );
    const withPr = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
        openStatesPulls: pulls,
      }),
    );
    // Zero difference to people or officeholders when only an open PR reports a change.
    expect(withPr.people).toEqual(base.people);
    expect(withPr.officeholders).toEqual(base.officeholders);
    expect(withPr.counts.openstates_open_pr_signals).toBe(2);
    expect(withPr.counts.openstates_open_pr_corroborated).toBe(0);

    // Corroborates only when an independent primary change also occurs.
    const corroborated = buildKnownBodies(
      await knownInput({
        districts: zzDistricts(),
        openStates: [fixtureLegislator('s1', 'upper', '1')],
        legislature: {
          checkedAt: FIXTURE_NOW.toISOString(),
          rows: new Map([
            [
              'ocd-person/s1',
              {
                id: 'ocd-person/s1',
                state: 'ZZ',
                roles: [{ type: 'upper', district: '3', startDate: '2025-01-01', endDate: null }],
              },
            ],
          ]),
        },
        openStatesPulls: pulls,
      }),
    );
    expect(corroborated.counts.legislator_seat_corrected).toBe(1);
    expect(corroborated.counts.openstates_open_pr_corroborated).toBe(1);
  });

  it('applies Colorado term-limit sworn days and limit years only for the active General Assembly and skips star-vacant seats', async () => {
    const coDistricts = [
      district('CO', 'tiger:state:08', 'Colorado'),
      district('CO', 'tiger:sldu:08017', 'State Senate District 17'),
      district('CO', 'tiger:sldu:08029', 'State Senate District 29'),
    ];
    const coTable75 = parseColoradoTermLimitsTable(
      [
        'Colorado Senate Term Limits - 75th General Assembly',
        '17  Fixture Alpha  D  1/4/2019  2026  2026',
        '29  Vacant*                           2028',
      ].join('\n'),
      'upper',
    );
    const alpha = fixtureLegislator('co17', 'upper', '17', {
      name: 'Fixture Alpha',
      givenName: 'Fixture',
      familyName: 'Alpha',
    });
    const beta = fixtureLegislator('co29', 'upper', '29', {
      name: 'Fixture Beta',
      givenName: 'Fixture',
      familyName: 'Beta',
    });

    // Active 75th General Assembly on 2026-12-25: district 17 gets sworn day + term_limited; star-vacant 29 is untouched.
    const active = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2026-12-25',
        now: new Date('2026-12-25T15:00:00.000Z'),
        districts: coDistricts,
        openStates: [alpha, beta],
        legislature: {
          checkedAt: '2026-12-25T15:00:00.000Z',
          rows: new Map([
            [
              'ocd-person/co17',
              {
                id: 'ocd-person/co17',
                state: 'CO',
                roles: [
                  { type: 'upper', district: '17', startDate: '2019-01-04', endDate: '2027-01-11' },
                ],
              },
            ],
          ]),
        },
        coTermLimits: { rows: coTable75, checkedAt: '2026-12-25T15:00:00.000Z' },
      }),
    );
    expect(active.counts.co_term_limits_applied).toBe(1);
    expect(active.counts.co_term_limits_stale_assembly).toBe(0);
    const h17 = active.officeholders.find((h) => h.person_key === 'openstates:ocd-person/co17');
    expect(h17?.since).toBe('2019-01-04');
    expect(h17?.field_meta['since']).toMatchObject({
      confidence: 'high',
      source_url: CO_SENATE_TERM_LIMITS_URL,
      second_source_url: 'https://github.com/openstates/people/tree/main/data/co/legislature',
    });
    expect(h17?.term_limited).toBe(true);
    expect(h17?.field_meta['term_limited']).toMatchObject({
      source_url: CO_SENATE_TERM_LIMITS_URL,
      rule_citation: CO_LEGISLATURE_TERM_LIMIT_CITATION,
      confidence: 'medium',
    });
    const h29 = active.officeholders.find((h) => h.person_key === 'openstates:ocd-person/co29');
    expect(h29?.term_limited).toBeNull();

    // On 2027-01-11 (76th General Assembly convenes), the 75th General Assembly file is rejected as stale.
    const stale = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2027-01-11',
        now: new Date('2027-01-11T15:00:00.000Z'),
        districts: coDistricts,
        openStates: [alpha],
        coTermLimits: { rows: coTable75, checkedAt: '2027-01-11T15:00:00.000Z' },
      }),
    );
    expect(stale.counts.co_term_limits_stale_assembly).toBe(1);
    expect(stale.counts.co_term_limits_applied).toBe(0);
    const staleH17 = stale.officeholders.find((h) => h.person_key === 'openstates:ocd-person/co17');
    expect(staleH17?.term_limited).toBeNull();
    expect(staleH17?.since).toBeNull();
  });

  it('records Open States archive settings.yml vacancies for Colorado CD-4 and state seats without touching vacant_seats_up_next', async () => {
    const coDistricts = [
      district('CO', 'tiger:state:08', 'Colorado', 5_800_000),
      district('CO', 'tiger:cd:0804', 'Congressional District 4', 725_000),
      district('CO', 'tiger:sldu:08017', 'State Senate District 17'),
    ];
    const parsedSettings = parseOpenStatesSettingsVacancies(
      [
        'co:',
        '  vacancies:',
        '  - chamber: upper',
        "    district: '17'",
        '    vacant_until: 2027-01-11',
        'us:',
        '  vacancies:',
        '  - chamber: lower',
        '    district: CO-4',
        '    vacant_until: 2027-01-03',
      ].join('\n'),
    );
    const staleCsvSenator = fixtureLegislator('co17', 'upper', '17', {
      name: 'Fixture Departed',
      givenName: 'Fixture',
      familyName: 'Departed',
    });
    const xmlDec22 = parseClerkMemberRoster(
      '<MemberData publish-date="December 22, 2026">' +
        '<title-info><congress-num>119</congress-num></title-info>' +
        '<members><member><statedistrict>CO04</statedistrict>' +
        '<member-info><bioguideID/><footnote>Vacancy due to resignation, December 21, 2026.</footnote></member-info>' +
        '<predecessor-info cause="R"><pred-memindex>Z000804</pred-memindex>' +
        '<pred-vacate-date date="20261221">December 21, 2026</pred-vacate-date></predecessor-info>' +
        '</member></members></MemberData>',
    );

    // Before vacant_until (2026-12-27): both CO-4 and SD-17 are actively vacant; stale CSV holder is suppressed;
    // offices.vacant_seats_up_next stays null so openSeatOf never mislabels the next race.
    const active = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2026-12-27',
        now: new Date('2026-12-27T12:00:00.000Z'),
        districts: coDistricts,
        openStates: [staleCsvSenator],
        legislators: [],
        clerkHouse: { rows: xmlDec22, checkedAt: '2026-12-27T12:00:00.000Z' },
        openStatesVacancies: {
          rows: parsedSettings.vacancies,
          checkedAt: '2026-12-27T12:00:00.000Z',
        },
      }),
    );
    const co04Office = officeOn(active, 'tiger:cd:0804', 'us-house')[0];
    const sd17Office = officeOn(active, 'tiger:sldu:08017', 'state-senate')[0];
    expect(active.officeholders).toEqual([]);
    expect(co04Office?.vacant_seats_up_next).toBeNull();
    expect(sd17Office?.vacant_seats_up_next).toBeNull();
    expect(active.counts.openstates_vacancies_active).toBe(2);
    expect(active.counts.openstates_vacancies_expired_review).toBe(0);
    expect(active.counts.openstates_vacancies_stale_holder_suppressed).toBe(1);
    expect(active.vacancies).toEqual([
      {
        office_key: sd17Office?.slug,
        source: 'openstates-settings',
        status: 'vacant',
        vacated_on: null,
        vacant_until: '2027-01-11',
        source_url: OPENSTATES_SETTINGS_URL,
        checked_at: '2026-12-27T12:00:00.000Z',
      },
      {
        office_key: co04Office?.slug,
        source: 'openstates-settings',
        status: 'vacant',
        vacated_on: '2026-12-21',
        vacant_until: '2027-01-03',
        source_url: OPENSTATES_SETTINGS_URL,
        checked_at: '2026-12-27T12:00:00.000Z',
      },
    ]);

    // Once vacant_until passes (2027-01-03 for CO-4) with no new holder seated, open a review question
    // (`status: 'review_due'`) rather than auto-filling the seat.
    const expired = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2027-01-04',
        now: new Date('2027-01-04T12:00:00.000Z'),
        districts: coDistricts,
        openStates: [],
        legislators: [],
        openStatesVacancies: {
          rows: parsedSettings.vacancies,
          checkedAt: '2027-01-04T12:00:00.000Z',
        },
      }),
    );
    expect(expired.counts.openstates_vacancies_active).toBe(1);
    expect(expired.counts.openstates_vacancies_expired_review).toBe(1);
    expect(expired.officeholders).toEqual([]);
    expect(expired.vacancies.find((v) => v.office_key === co04Office?.slug)).toMatchObject({
      status: 'review_due',
      vacant_until: '2027-01-03',
    });

    // Once a new House member IS seated after vacant_until, the expired CO-4 review clears cleanly.
    const filled = buildKnownBodies(
      await knownInput({
        state: 'CO',
        stateFips: '08',
        stateName: 'Colorado',
        today: '2027-01-04',
        now: new Date('2027-01-04T12:00:00.000Z'),
        districts: coDistricts,
        openStates: [],
        legislators: [rep('CO', 'Z000899', 4)],
        openStatesVacancies: {
          rows: parsedSettings.vacancies,
          checkedAt: '2027-01-04T12:00:00.000Z',
        },
      }),
    );
    expect(filled.counts.openstates_vacancies_expired_review).toBe(0);
    expect(filled.officeholders.map((h) => h.person_key)).toEqual(['bioguide:Z000899']);
    expect(filled.vacancies.find((v) => v.office_key === co04Office?.slug)).toBeUndefined();
  });

  it('succeeds in s02-known with a warning and stale-age check when data.openstates.org returns 403 and a stored file exists', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const now = new Date('2026-12-30T06:00:00.000Z');

    // Seed minimal valid s01-base output for WY.
    const baseStage: StageModule = {
      id: 's01-base',
      milestone: 1,
      blockingChecks: [],
      states: () => Promise.resolve(['WY']),
      async run(_ctx, _state, opts) {
        return {
          files: [
            await opts.out.writeRows('jurisdictions', [
              {
                source_key: 'state:WY',
                kind: 'state',
                name: 'Wyoming',
                state: 'WY',
                census_id: null,
                parent_key: null,
                population: 580_000,
                website: null,
                timezone: null,
                budget_cents: null,
                budget_year: null,
                census_active: null,
                label_lng: null,
                label_lat: null,
                field_meta: {},
              },
            ]),
            await opts.out.writeRows('districts', [
              {
                source_key: 'tiger:state:56',
                jurisdiction_key: 'state:WY',
                name: 'Wyoming',
                level: 'state',
                geometry_quality: 'exact',
                geom_hash: '0'.repeat(64),
                population: 580_000,
                population_18: 450_000,
                lean: null,
                lean_basis: null,
                field_meta: {},
              },
            ]),
          ],
          checks: [],
          datasets: {},
        };
      },
    };
    await runStage(baseStage, filingsRunContext({ bucket, now, log: captured.log }), ['WY'], {
      dryRun: false,
    });

    // Seed a stored Open States file from 5 days earlier (2026-12-25) -> age 5 > 3 days.
    const openStatesCsv = `${OPENSTATES_HEADER.join(',')}\n`;
    await bucket.putBytes(
      bucketKeys.dataset(OPENSTATES_DATASET, '2026-12-25', 'wy.csv'),
      Buffer.from(openStatesCsv, 'utf8'),
      'text/csv',
    );
    // Seed congress-legislators CSV so only Open States hits the 403 path.
    const congressCsv = `${CONGRESS_REQUIRED.join(',')}\n`;

    let openStatesCalls = 0;
    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' }),
      stream: () => Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' }),
      download: async (req, destKey) => {
        if (req.url.includes('data.openstates.org')) {
          openStatesCalls += 1;
          return { kind: 'error', reason: 'http_status', status: 403 };
        }
        if (req.url.includes('legislators-current.csv')) {
          const bytes = Buffer.from(congressCsv, 'utf8');
          await bucket.putBytes(destKey, bytes, 'text/csv');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/csv',
            bytes: bytes.byteLength,
            etag: null,
            lastModified: null,
            sha256: '0'.repeat(64),
            cacheKey: destKey,
          };
        }
        return { kind: 'disallowed', reason: 'blocked_host' };
      },
    };

    const ctx = {
      ...filingsRunContext({ bucket, now, log: captured.log }),
      fetcher,
    };
    const stage = makeS02Known({ rulesFor: () => null });
    const res = await runStage(stage, ctx, ['WY'], { dryRun: false });

    expect(res.exitCode).toBe(0);
    expect(openStatesCalls).toBe(1);
    const meta = await readStageMeta(bucket, 's02-known', 'WY');
    expect(meta?.datasets['openstates']?.edition).toBe('2026-12-25');
    expect(meta?.checks.find((c) => c.name === 'openstates_fallback_age')).toMatchObject({
      passed: false,
      detail: 'edition=2026-12-25 age_days=5 max_days=3',
    });
    expect(
      captured.lines.some((line) => line.parsed['event'] === 'openstates.stored_edition_fallback'),
    ).toBe(true);
    expect(
      captured.lines.some((line) => line.parsed['event'] === 'openstates.fallback_stale_alarm'),
    ).toBe(true);
  });
});
