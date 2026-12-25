import { BOfficeholderSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { holder, office, person } from '../bundle/testing/rows.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { TermStartRule } from '../templates/schema.ts';
import { deriveHolders } from './derive/holders.ts';
import { DerivedFactSchema, ElectRowSchema } from './derive/output.ts';
import {
  COUNCIL_2,
  COUNCIL_3,
  DEPS,
  DISTRICT_1,
  HOUSE_1,
  NOW,
  SHERIFF,
  STATE,
  fixtureRows,
  result,
  seedDeriveInputs,
  writeOutput,
} from './derive/zz-derive.fixtures.ts';
import { CONGRESS_TERM_START } from './federal.ts';
import { makeS10Derive, resolveFullRosterOffices, resolveTermStarts } from './s10-derive.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

const module = makeS10Derive(DEPS);

async function rows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's10-derive', STATE, file, schema)) out.push(row);
  return out;
}

async function counts(bucket: DataBucket): Promise<Record<string, number>> {
  const meta = await readStageMeta(bucket, 's10-derive', STATE);
  const detail = meta?.checks.find((check) => check.name === 'derive')?.detail ?? '';
  return Object.fromEntries(
    detail.split(' ').map((pair) => {
      const [name, value] = pair.split('=');
      return [name ?? '', Number(value)];
    }),
  );
}

describe('s10-derive', () => {
  it('lists the states with a stage 2 or stage 4 output, never US', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    expect(await module.states(filingsRunContext({ bucket, now: NOW }))).toEqual([STATE]);
  });

  it('derives holders, not running, term-limited and vacancies of the fixture state', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.source_key),
    ).toEqual([`${DISTRICT_1}|result:${DISTRICT_1}:pat rivera|`]);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      [`${COUNCIL_2}|legistar:zz-city:201|2025-01-01`, 'not_running', true],
      [`${COUNCIL_2}|legistar:zz-city:201|2025-01-01`, 'term_limited', true],
      [`${COUNCIL_3}|legistar:zz-city:202|2025-01-01`, 'not_running', false],
      ['zz-us-house-district-1|bioguide:Z000001|', 'term_limited', false],
      ['zz-a-city-council-district-4', 'vacant_seats_up_next', 1],
    ]);
    expect(await counts(bucket)).toMatchObject({
      derived_holders: 1,
      term_unknown: 1,
      holder_conflict: 1,
      not_running_true: 1,
      not_running_false: 1,
      term_limited_true: 1,
      term_limited_false: 1,
      vacancies: 1,
      vacancy_seat_unknown: 0,
      'input_absent:s02-coops': 1,
      'input_absent:s09-people': 1,
    });
    expect(await bucket.head(bucketKeys.conflictsReport('s10-derive', STATE))).not.toBeNull();
  });

  it('a dry run writes no output and no conflicts', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: true })).exitCode).toBe(0);
    expect(await readStageMeta(bucket, 's10-derive', STATE)).toBeNull();
    expect(await bucket.head(bucketKeys.conflictsReport('s10-derive', STATE))).toBeNull();
  });

  it('an absent input leaves its step null and is counted', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    await bucket.delete([bucketKeys.stageMeta('s08-filings', STATE)]);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.filter((fact) => fact.field === 'not_running')).toEqual([]);
    expect(await counts(bucket)).toMatchObject({
      'input_absent:s08-filings': 1,
      not_running_true: 0,
      term_limited_true: 1,
    });
  });

  it('a stage 8 incumbency fact keeps the derived value out', async () => {
    const bucket = createMemoryBucket();
    const key = `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`;
    await seedDeriveInputs(bucket, {
      stage8Facts: [
        {
          table: 'officeholders',
          key,
          field: 'not_running',
          value: true,
          evidence: {
            kind: 'dataset',
            value: true,
            source_url: 'https://example.test/zz/candidates',
            quote: `${COUNCIL_2}; no candidate flagged incumbent`,
            rule_citation: null,
            checked_at: '2027-03-15T09:29:00.000Z',
          },
          origin: 's08-filings',
        },
      ],
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.filter((fact) => fact.key === key).map((fact) => fact.field)).toEqual([
      'term_limited',
    ]);
  });

  it('holds 2026 winners in elects until term start using office_refs term_start rules', async () => {
    const firstMondayJan: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const makeRef = (slug: string, officeTypeId: string): OfficeRefRow =>
      OfficeRefRowSchema.parse({
        slug,
        identity: `census:990001|${officeTypeId}|tiger:county:99001`,
        origin: 's04-expand',
        template_key: officeTypeId,
        office_type_id: officeTypeId,
        jurisdiction_key: 'census:990001',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:99001',
        county_geoid: '99001',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'zz_county_general',
        track_set: 'zz_partisan',
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: null,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
        term_start: firstMondayJan,
      });

    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const base = fixtureRows();
    await writeOutput(bucket, 's04-expand', {
      offices: base.offices,
      elections: base.elections,
      [OFFICE_REFS_FILE]: [makeRef(DISTRICT_1, 'county-commission'), makeRef(SHERIFF, 'sheriff')],
    });
    await writeOutput(bucket, 's07-results', {
      results: [
        result(DISTRICT_1, '2022-11-08', {
          candidates: [{ name: 'Alex Chen', party: null, votes: 1100, winner: true }],
        }),
        result(DISTRICT_1, '2026-11-03', {
          candidates: [{ name: 'Dana Fox', party: null, votes: 1400, winner: true }],
          checked_at: '2026-12-01T00:00:00.000Z',
        }),
        result(SHERIFF, '2026-11-03', {
          candidates: [{ name: 'Jordan Lee', party: null, votes: 1500, winner: true }],
          checked_at: '2026-12-01T00:00:00.000Z',
        }),
      ],
    });

    // On 2026-12-24: 2022 winner remains current on DISTRICT_1, both 2026 winners are in elects,
    // and no conflict is emitted against the outgoing sheriff.
    const ctxBefore = filingsRunContext({ bucket, now: '2026-12-24T12:00:00.000Z' });
    expect((await runStage(module, ctxBefore, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.source_key),
    ).toEqual([`${DISTRICT_1}|result:${DISTRICT_1}:alex chen|`]);
    expect(
      (await rows(bucket, 'elects', ElectRowSchema)).map((row) => [
        row.office_key,
        row.name,
        row.takes_office_on,
      ]),
    ).toEqual([
      [DISTRICT_1, 'Dana Fox', '2027-01-04'],
      [SHERIFF, 'Jordan Lee', '2027-01-04'],
    ]);
    expect(await counts(bucket)).toMatchObject({
      derived_holders: 1,
      derived_elected: 2,
      holder_conflict: 0,
    });

    // On 2027-01-04: DISTRICT_1 seats Dana Fox and SHERIFF replaces the stale sourced holder with Jordan Lee.
    const ctxOnStart = filingsRunContext({ bucket, now: '2027-01-04T12:00:00.000Z' });
    expect((await runStage(module, ctxOnStart, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.source_key),
    ).toEqual([
      `${DISTRICT_1}|result:${DISTRICT_1}:dana fox|`,
      `${SHERIFF}|result:${SHERIFF}:jordan lee|`,
    ]);
    expect(await rows(bucket, 'elects', ElectRowSchema)).toEqual([]);
    expect(await counts(bucket)).toMatchObject({
      derived_holders: 2,
      derived_replaced_sourced: 1,
      holder_conflict: 0,
    });
  });

  it('resolveTermStarts prefers office_refs, then federal and template fallbacks', () => {
    const refRule: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const templateRule: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const chamberRule: TermStartRule = { month: 1, day: 15, nth_weekday: null, year_offset: 1 };
    const makeRef = (
      slug: string,
      templateKey: string | null,
      officeTypeId: string,
      termStart?: TermStartRule | null,
    ): OfficeRefRow =>
      OfficeRefRowSchema.parse({
        slug,
        identity: `census:990001|${officeTypeId}|tiger:county:99001`,
        origin: 's04-expand',
        template_key: templateKey,
        office_type_id: officeTypeId,
        jurisdiction_key: 'census:990001',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:99001',
        county_geoid: '99001',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: null,
        track_set: null,
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: null,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
        ...(termStart === undefined ? {} : { term_start: termStart }),
      });
    const senateSlug = 'zz-state-senate-district-1';
    const noRuleSlug = 'zz-a-water-board';
    const cited = (value: TermStartRule) => ({
      value,
      source_url: 'https://example.test/zz/statutes',
      quote: 'Terms begin as cited.',
      citation: 'ZZ Stat. 1-1',
    });
    const resolved = resolveTermStarts(
      [
        office(DISTRICT_1, { term_years: 4 }),
        office(SHERIFF, { office_type_id: 'sheriff', term_years: 4 }),
        office(HOUSE_1, { office_type_id: 'us-house', term_years: 2 }),
        office(senateSlug, { office_type_id: 'state-senate', term_years: 4 }),
        office(noRuleSlug, { office_type_id: 'water-board', term_years: 4 }),
      ],
      [
        makeRef(DISTRICT_1, 'county-commission', 'county-commission', refRule),
        makeRef(SHERIFF, 'county-sheriff', 'sheriff'),
        makeRef(noRuleSlug, null, 'water-board'),
      ],
      {
        government_types: [
          {
            offices: [{ key: 'county-sheriff', term_start: cited(templateRule) }],
          },
        ],
        statewide: [],
        special_districts: [],
        party_committee: { offices: [] },
        legislature: [{ office_type: 'state-senate', term_start: cited(chamberRule) }],
      },
    );
    expect(resolved.get(DISTRICT_1)).toEqual(refRule);
    expect(resolved.get(SHERIFF)).toEqual(templateRule);
    expect(resolved.get(HOUSE_1)).toEqual(CONGRESS_TERM_START.value);
    expect(resolved.get(senateSlug)).toEqual(chamberRule);
    expect(resolved.has(noRuleSlug)).toBe(false);
  });

  it('identifies full-roster offices strictly from verified complete datasets and never from local sibling heuristics', () => {
    const house1 = office('zz-us-house-district-1', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
    });
    const house2 = office('zz-us-house-district-2', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
    });
    const sen1 = office('zz-state-senate-district-1', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
    });
    const sen2 = office('zz-state-senate-district-2', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
    });
    const sen3 = office('zz-state-senate-district-3', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
    });
    const sen4 = office('zz-state-senate-district-4', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
    });
    const senateSeats = [sen1, sen2, sen3, sen4];
    const rep1 = office('zz-state-house-district-1', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:ZZ',
    });
    const rep2 = office('zz-state-house-district-2', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:ZZ',
    });
    const rep3 = office('zz-state-house-district-3', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:ZZ',
    });
    const rep4 = office('zz-state-house-district-4', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:ZZ',
    });
    const houseSeats = [rep1, rep2, rep3, rep4];
    const c1 = office('zz-metro-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
    });
    const c2 = office('zz-metro-city-council-district-2', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
    });
    const c3 = office('zz-metro-city-council-district-3', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
    });
    const c4 = office('zz-metro-city-council-district-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
    });
    const c5 = office('zz-metro-city-council-district-5', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
    });
    const council = [c1, c2, c3, c4, c5];
    const soloTown = office('zz-tiny-town-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:990200',
    });
    const allOffices = [house1, house2, ...senateSeats, ...houseSeats, ...council, soloTown];

    // Without congress-legislators or openstates-people in knownDatasets, single-seat sourced
    // holders never mark Congress, legislative chambers, or local councils as full-roster.
    const noDatasets = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: allOffices,
      sourced: [
        holder(house1.slug, 'bioguide:Z000001'),
        holder(sen1.slug, 'openstates:ocd-person/1'),
        holder(sen2.slug, 'openstates:ocd-person/2'),
        holder(sen3.slug, 'openstates:ocd-person/3'),
        holder(c1.slug, 'legistar:zz-metro:1'),
      ],
      knownDatasets: { openstates: {} },
    });
    expect(noDatasets.size).toBe(0);

    // With congress-legislators and openstates-people loaded:
    // - Congress seats are full-roster
    // - State senate (3/4 openstates holders) is full-roster
    // - State house (only 1/4 openstates holder) is NOT full-roster
    // - Local 5-district city council with 1 sourced holder is NEVER full-roster
    const verified = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: allOffices,
      sourced: [
        holder(house1.slug, 'bioguide:Z000001'),
        holder(sen1.slug, 'openstates:ocd-person/1'),
        holder(sen2.slug, 'openstates:ocd-person/2'),
        holder(sen3.slug, 'openstates:ocd-person/3'),
        holder(rep1.slug, 'openstates:ocd-person/10'),
        holder(c1.slug, 'legistar:zz-metro:1'),
      ],
      knownDatasets: {
        'congress-legislators': {},
        openstates: {},
        'openstates-people': {},
      },
    });
    expect(verified.has(house1.slug)).toBe(true);
    expect(verified.has(house2.slug)).toBe(true);
    for (const seat of senateSeats) expect(verified.has(seat.slug)).toBe(true);
    for (const seat of houseSeats) expect(verified.has(seat.slug)).toBe(false);
    for (const seat of council) expect(verified.has(seat.slug)).toBe(false);
    expect(verified.has(soloTown.slug)).toBe(false);

    // Non-openstates holders on a state chamber do not mark the chamber full-roster.
    const partialCrawlChamber = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: senateSeats,
      sourced: [
        holder(sen1.slug, 'directory:zz:1'),
        holder(sen2.slug, 'directory:zz:2'),
        holder(sen3.slug, 'directory:zz:3'),
      ],
      knownDatasets: { 'openstates-people': {} },
    });
    expect(partialCrawlChamber.size).toBe(0);

    // A failed OpenStates freshness check prevents treating legislative chambers as full-roster.
    const staleOpenStates = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: senateSeats,
      sourced: [
        holder(sen1.slug, 'openstates:ocd-person/1'),
        holder(sen2.slug, 'openstates:ocd-person/2'),
        holder(sen3.slug, 'openstates:ocd-person/3'),
      ],
      knownDatasets: { 'openstates-people': {} },
      knownChecks: [{ name: 'openstates_csv_freshness', passed: false }],
    });
    expect(staleOpenStates.size).toBe(0);

    // Explicit full-roster office flags are still respected.
    const explicit = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: council,
      sourced: [],
      knownDatasets: null,
      explicitFullRosterOffices: new Set([c2.slug]),
    });
    expect([...explicit]).toEqual([c2.slug]);
  });

  it('keeps all 4 certified winners seated on a 5-district council >60 days after term start when 1 member has a sourced holder', () => {
    const firstMondayJan: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const c1 = office('zz-metro-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c2 = office('zz-metro-city-council-district-2', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c3 = office('zz-metro-city-council-district-3', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c4 = office('zz-metro-city-council-district-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const c5 = office('zz-metro-city-council-district-5', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const council = [c1, c2, c3, c4, c5];
    const house1 = office('zz-us-house-district-1', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
      term_years: 2,
    });
    const house2 = office('zz-us-house-district-2', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
      term_years: 2,
    });
    const vacantCoroner = office('zz-county-coroner', {
      office_type_id: 'county-row-other',
      jurisdiction_key: 'census:990100',
      term_years: 4,
    });
    const offices = [...council, house1, house2, vacantCoroner];
    const sourced = [
      holder(c1.slug, 'legistar:zz-metro:1'),
      holder(house1.slug, 'bioguide:Z000001'),
    ];
    const people = new Map([
      ['legistar:zz-metro:1', person('legistar:zz-metro:1', { name: 'Morgan Ellis' })],
      ['bioguide:Z000001', person('bioguide:Z000001', { name: 'Taylor Quinn' })],
    ]);
    const today = '2026-06-15'; // > 60 days after January 2025 term start
    const fullRosterOffices = resolveFullRosterOffices({
      today,
      offices,
      sourced,
      knownDatasets: { 'congress-legislators': {} },
    });
    const termStarts = new Map<string, TermStartRule>([
      ...council.map((seat) => [seat.slug, firstMondayJan] as const),
      [house1.slug, CONGRESS_TERM_START.value],
      [house2.slug, CONGRESS_TERM_START.value],
      [vacantCoroner.slug, firstMondayJan],
    ]);
    const councilWinners: readonly (readonly [string, string])[] = [
      [c2.slug, 'Alex Rivera'],
      [c3.slug, 'Blair Chen'],
      [c4.slug, 'Casey Diaz'],
      [c5.slug, 'Dana Fox'],
    ];
    const results = [
      ...councilWinners.map(([slug, name]) =>
        result(slug, '2024-11-05', {
          candidates: [{ name, party: null, votes: 1200, winner: true }],
        }),
      ),
      result(house2.slug, '2024-11-05', {
        candidates: [{ name: 'Departed Rep', party: null, votes: 50000, winner: true }],
      }),
      result(vacantCoroner.slug, '2024-11-05', {
        candidates: [{ name: 'Former Coroner', party: null, votes: 4000, winner: true }],
      }),
    ];

    const derived = deriveHolders({
      today,
      state: STATE,
      offices,
      termStarts,
      results,
      resultsCheckedAt: '2026-06-15T00:00:00.000Z',
      datasetOf: () => 'zz-results',
      holders: sourced,
      people,
      vacantOffices: new Set([vacantCoroner.slug]),
      fullRosterOffices,
    });

    // All 4 council winners stay seated; departed Congress seat and explicitly vacant coroner stay empty.
    expect(derived.officeholders.map((row) => row.office_key)).toEqual([
      c2.slug,
      c3.slug,
      c4.slug,
      c5.slug,
    ]);
    expect(derived.counts['derived_holders']).toBe(4);
    expect(derived.counts['seat_empty']).toBe(2);
  });
});
