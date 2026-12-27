import { BOfficeholderSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { buildTarGz } from '../__fixtures__/s09/zz-s09.ts';
import { election, holder, office, person } from '../bundle/testing/rows.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { OPENSTATES_PEOPLE_DATASET } from '../sources/openstates-executive.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { TermStartRule } from '../templates/schema.ts';
import { writeHolderBaseline } from './derive/baseline.ts';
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

  it('a result that names the holder a winner of a state office breaks their run of terms', async () => {
    const house = 'zz-state-house-district-5';
    const said = async (officeKey: string, name: string) => {
      const bucket = createMemoryBucket();
      await seedDeriveInputs(bucket);
      const { known, results } = fixtureRows();
      await writeOutput(bucket, 's02-known', {
        ...known,
        offices: [...known.offices, office(house, { office_type_id: 'state-house' })],
        elections: [],
      });
      const candidates = [
        { name, party: null, votes: 900, winner: true },
        { name: 'Robin Hale', party: null, votes: 800, winner: false },
      ];
      await writeOutput(bucket, 's07-results', {
        results: [...results, result(officeKey, '2025-11-04', { candidates })],
      });
      const ctx = filingsRunContext({ bucket, now: NOW });
      expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const facts = await rows(bucket, 'facts', DerivedFactSchema);
      return facts.find((fact) => fact.field === 'term_limited' && fact.key.startsWith(COUNCIL_2))
        ?.value;
    };
    expect(await said(house, 'SAM R ORTIZ')).toBeUndefined();
    expect(await said(house, 'Lee Ortiz')).toBe(true);
    // Another local office can be held beside it, or by someone of the same name.
    expect(await said(SHERIFF, 'Sam Ortiz')).toBe(true);
  });

  it('a legislator is not limited by a term that a result says another person won', async () => {
    const id = 'ocd-person/00000000-0000-4000-8000-000000000001';
    const seat = 'zz-state-house-district-2';
    const role = (district: string, from: string, to?: string) => ({
      type: 'lower',
      jurisdiction: 'ocd-jurisdiction/country:us/state:zz/government',
      district,
      start_date: from,
      ...(to === undefined ? {} : { end_date: to }),
    });
    const file = JSON.stringify({
      id,
      name: 'Sam Ortiz',
      roles: [role('26', '2019-01-01', '2023-01-01'), role('2', '2023-01-01')],
    });
    const house = (slug: string) =>
      office(slug, { office_type_id: 'state-house', term_years: 2, term_limit_terms: 4 });
    const said = async (winner: string, day = '2018-11-06') => {
      const bucket = createMemoryBucket();
      await seedDeriveInputs(bucket);
      const { known, results } = fixtureRows();
      const edition = '2026-12-01';
      await bucket.putBytes(
        bucketKeys.dataset(OPENSTATES_PEOPLE_DATASET, edition, 'main.tar.gz'),
        buildTarGz([{ path: 'people-main/data/zz/legislature/Sam-Ortiz.yml', body: file }]),
        'application/gzip',
      );
      await writeOutput(
        bucket,
        's02-known',
        {
          ...known,
          offices: [...known.offices, house(seat), house('zz-state-house-district-26')],
          people: [
            ...known.people,
            person(`openstates:${id}`, {
              name: 'Sam Ortiz',
              first_name: 'Sam',
              last_name: 'Ortiz',
            }),
          ],
          officeholders: [...known.officeholders, holder(seat, `openstates:${id}`)],
          elections: ['2', '26'].map((district) =>
            election(`zz-state-house-district-${district}`, '2026-11-03'),
          ),
        },
        {
          [OPENSTATES_PEOPLE_DATASET]: {
            edition,
            downloaded_on: edition,
            source_url: 'https://example.test/people',
          },
        },
      );
      const vote = {
        office_type_id: 'state-house',
        district: '26',
        election_date: day,
        kind: 'general',
        winners: [winner],
        source_url: 'https://example.test/returns',
      };
      await writeOutput(bucket, 's07-results', { results, seat_votes: [vote] });
      const ctx = filingsRunContext({ bucket, now: '2026-12-26T12:00:00.000Z' });
      expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      const facts = await rows(bucket, 'facts', DerivedFactSchema);
      return facts.find((fact) => fact.field === 'term_limited' && fact.key.startsWith(seat))
        ?.value;
    };
    expect(await said('SAM ORTIZ')).toBe(true);
    expect(await said('LEE MARSH')).toBeUndefined();
    expect(await said('LEE MARSH', '2016-11-08')).toBe(true);
  });

  it('a list that flags no incumbent gives a value of its own, with its derived proof', async () => {
    const bucket = createMemoryBucket();
    const key = `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`;
    const seeds = (listErrors: number): Parameters<typeof seedDeriveInputs>[1] => ({
      listErrors,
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
            quote: null,
            rule_citation: null,
            checked_at: '2027-03-15T09:29:00.000Z',
          },
          origin: 's08-filings',
        },
      ],
    });
    await seedDeriveInputs(bucket, seeds(0));
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.filter((fact) => fact.key === key).map((fact) => fact.field)).toEqual([
      'not_running',
      'term_limited',
    ]);
    expect(facts.find((fact) => fact.key === key && fact.field === 'not_running')).toMatchObject({
      value: true,
      meta: {
        source_url: 'https://example.test/zz/candidates',
        quote: null,
        confidence: 'low',
        checked_at: '2027-03-15T09:29:00.000Z',
        derived: { rule: 'no_filing_after_close' },
      },
    });

    // The row that could not be read may be the holder's.
    const unread = createMemoryBucket();
    await seedDeriveInputs(unread, seeds(1));
    const again = filingsRunContext({ bucket: unread, now: NOW });
    expect((await runStage(module, again, [STATE], { dryRun: false })).exitCode).toBe(0);
    const left = await rows(unread, 'facts', DerivedFactSchema);
    expect(left.filter((fact) => fact.key === key).map((fact) => fact.field)).toEqual([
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

  it('identifies full-roster offices only when complete datasets cover all but at most 10% (or 1 seat), never from local siblings', () => {
    const congress10 = Array.from({ length: 10 }, (_, idx) =>
      office(`zz-us-house-district-${String(idx + 1)}`, {
        office_type_id: 'us-house',
        jurisdiction_key: 'state:ZZ',
      }),
    );
    const senate20 = Array.from({ length: 20 }, (_, idx) =>
      office(`zz-state-senate-district-${String(idx + 1)}`, {
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:ZZ',
      }),
    );
    const house20 = Array.from({ length: 20 }, (_, idx) =>
      office(`zz-state-house-district-${String(idx + 1)}`, {
        office_type_id: 'state-house',
        jurisdiction_key: 'state:ZZ',
      }),
    );
    const council = Array.from({ length: 5 }, (_, idx) =>
      office(`zz-metro-city-council-district-${String(idx + 1)}`, {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:990100',
      }),
    );
    const soloTown = office('zz-tiny-town-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:990200',
    });
    const allOffices = [...congress10, ...senate20, ...house20, ...council, soloTown];

    // Without congress-legislators or openstates-people in knownDatasets, sourced holders never
    // mark Congress, legislative chambers, or local councils as full-roster.
    const noDatasets = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: allOffices,
      sourced: [
        ...congress10
          .slice(0, 9)
          .map((o, i) => holder(o.slug, `bioguide:Z${String(i).padStart(6, '0')}`)),
        ...senate20
          .slice(0, 18)
          .map((o, i) => holder(o.slug, `openstates:ocd-person/${String(i)}`)),
        ...council.slice(0, 1).map((o) => holder(o.slug, 'legistar:zz-metro:1')),
      ],
      knownDatasets: { openstates: {} },
    });
    expect(noDatasets.size).toBe(0);

    // With complete datasets loaded:
    // - Congress (9/10 -> 1 missing <= max(1, floor(10*0.1))=1) IS full-roster
    // - State senate (18/20 -> 2 missing <= max(1, floor(20*0.1))=2) IS full-roster
    // - State house (17/20 -> 3 missing > 2) is NOT full-roster
    // - Local 5-district city council with 1 sourced holder is NEVER full-roster
    const verified = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: allOffices,
      sourced: [
        ...congress10
          .slice(0, 9)
          .map((o, i) => holder(o.slug, `bioguide:Z${String(i).padStart(6, '0')}`)),
        ...senate20
          .slice(0, 18)
          .map((o, i) => holder(o.slug, `openstates:ocd-person/${String(i)}`)),
        ...house20
          .slice(0, 17)
          .map((o, i) => holder(o.slug, `openstates:ocd-person/h-${String(i)}`)),
        ...council.slice(0, 1).map((o) => holder(o.slug, 'legistar:zz-metro:1')),
      ],
      knownDatasets: {
        'congress-legislators': {},
        openstates: {},
        'openstates-people': {},
      },
    });
    for (const seat of congress10) expect(verified.has(seat.slug)).toBe(true);
    for (const seat of senate20) expect(verified.has(seat.slug)).toBe(true);
    for (const seat of house20) expect(verified.has(seat.slug)).toBe(false);
    for (const seat of council) expect(verified.has(seat.slug)).toBe(false);
    expect(verified.has(soloTown.slug)).toBe(false);

    // Congress missing >10% (8/10 -> 2 missing > 1) is NOT marked full-roster.
    const partialCongress = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: congress10,
      sourced: congress10
        .slice(0, 8)
        .map((o, i) => holder(o.slug, `bioguide:Z${String(i).padStart(6, '0')}`)),
      knownDatasets: { 'congress-legislators': {} },
    });
    expect(partialCongress.size).toBe(0);

    // Non-openstates holders on a state chamber do not mark the chamber full-roster.
    const partialCrawlChamber = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: senate20,
      sourced: senate20.slice(0, 19).map((o, i) => holder(o.slug, `directory:zz:${String(i)}`)),
      knownDatasets: { 'openstates-people': {} },
    });
    expect(partialCrawlChamber.size).toBe(0);

    // A failed OpenStates freshness check prevents treating legislative chambers as full-roster.
    const staleOpenStates = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: senate20,
      sourced: senate20
        .slice(0, 19)
        .map((o, i) => holder(o.slug, `openstates:ocd-person/${String(i)}`)),
      knownDatasets: { 'openstates-people': {} },
      knownChecks: [{ name: 'openstates_csv_freshness', passed: false }],
    });
    expect(staleOpenStates.size).toBe(0);

    // Explicit full-roster office flags are still respected.
    const explicitSeat = council[1];
    expect(explicitSeat).toBeDefined();
    const explicit = resolveFullRosterOffices({
      today: '2026-12-25',
      offices: council,
      sourced: [],
      knownDatasets: null,
      explicitFullRosterOffices: new Set(explicitSeat ? [explicitSeat.slug] : []),
    });
    expect([...explicit]).toEqual(explicitSeat ? [explicitSeat.slug] : []);
  });

  it('keeps 5-district council winners, >10% missing chamber winners, and January held winners while leaving <=10% missing chamber seats empty', () => {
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
    const senate20 = Array.from({ length: 20 }, (_, idx) =>
      office(`zz-state-senate-district-${String(idx + 1).padStart(2, '0')}`, {
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:ZZ',
        term_years: 4,
      }),
    );
    const house20 = Array.from({ length: 20 }, (_, idx) =>
      office(`zz-state-house-district-${String(idx + 1).padStart(2, '0')}`, {
        office_type_id: 'state-house',
        jurisdiction_key: 'state:ZZ',
        term_years: 4,
      }),
    );
    const offices = [...council, ...senate20, ...house20];
    // Senate has 18/20 (10% missing -> full roster); House has 17/20 (15% missing -> NOT full roster).
    const sourced = [
      holder(c1.slug, 'legistar:zz-metro:1'),
      ...senate20
        .slice(0, 18)
        .map((o, i) => holder(o.slug, `openstates:ocd-person/sen-${String(i)}`)),
      ...house20
        .slice(0, 17)
        .map((o, i) => holder(o.slug, `openstates:ocd-person/rep-${String(i)}`)),
    ];
    const people = new Map([
      ['legistar:zz-metro:1', person('legistar:zz-metro:1', { name: 'Morgan Ellis' })],
      ...senate20
        .slice(0, 18)
        .map(
          (_, i) =>
            [
              `openstates:ocd-person/sen-${String(i)}`,
              person(`openstates:ocd-person/sen-${String(i)}`, { name: `Sen Holder ${String(i)}` }),
            ] as const,
        ),
      ...house20
        .slice(0, 17)
        .map(
          (_, i) =>
            [
              `openstates:ocd-person/rep-${String(i)}`,
              person(`openstates:ocd-person/rep-${String(i)}`, { name: `Rep Holder ${String(i)}` }),
            ] as const,
        ),
    ]);
    const today = '2026-06-15'; // > 60 days after January 2025 term start
    const fullRosterOffices = resolveFullRosterOffices({
      today,
      offices,
      sourced,
      knownDatasets: { 'openstates-people': {} },
    });
    const termStarts = new Map<string, TermStartRule>(
      offices.map((seat) => [seat.slug, firstMondayJan] as const),
    );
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
      ...senate20.slice(18).map((seat, idx) =>
        result(seat.slug, '2024-11-05', {
          candidates: [
            { name: `Departed Sen ${String(idx)}`, party: null, votes: 9000, winner: true },
          ],
        }),
      ),
      ...house20.slice(17).map((seat, idx) =>
        result(seat.slug, '2024-11-05', {
          candidates: [{ name: `Kept Rep ${String(idx)}`, party: null, votes: 8000, winner: true }],
        }),
      ),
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
      fullRosterOffices,
    });

    // All 4 council winners + all 3 >10%-missing house winners stay seated; 2 <=10%-missing senate seats stay empty.
    expect(derived.officeholders.map((row) => row.office_key)).toEqual(
      [c2.slug, c3.slug, c4.slug, c5.slug, ...house20.slice(17).map((s) => s.slug)].sort(),
    );
    expect(derived.counts['derived_holders']).toBe(7);
    expect(derived.counts['seat_empty']).toBe(2);

    // Held winner (newestClaim === null when term ended in January) is NOT dropped on a full-roster seat.
    const usHouse1 = office('zz-us-house-district-1', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
      term_years: 2,
    });
    const usHouse2 = office('zz-us-house-district-2', {
      office_type_id: 'us-house',
      jurisdiction_key: 'state:ZZ',
      term_years: 2,
    });
    const janHoldFullRoster = resolveFullRosterOffices({
      today: '2027-01-05',
      offices: [usHouse1, usHouse2],
      sourced: [holder(usHouse1.slug, 'bioguide:Z000001')],
      knownDatasets: { 'congress-legislators': {} },
    });
    expect(janHoldFullRoster.has(usHouse2.slug)).toBe(true);
    const janHold = deriveHolders({
      today: '2027-01-05',
      state: STATE,
      offices: [usHouse1, usHouse2],
      termStarts: new Map([
        [usHouse1.slug, CONGRESS_TERM_START.value],
        [usHouse2.slug, CONGRESS_TERM_START.value],
      ]),
      results: [
        result(usHouse2.slug, '2024-11-05', {
          candidates: [{ name: 'Alex Chen', party: null, votes: 42000, winner: true }],
        }),
      ],
      resultsCheckedAt: '2027-01-05T00:00:00.000Z',
      datasetOf: () => 'zz-results',
      holders: [holder(usHouse1.slug, 'bioguide:Z000001')],
      people: new Map([['bioguide:Z000001', person('bioguide:Z000001', { name: 'Taylor Quinn' })]]),
      fullRosterOffices: janHoldFullRoster,
    });
    expect(janHold.officeholders.map((row) => row.office_key)).toEqual([usHouse2.slug]);
    expect(janHold.officeholders[0]?.term_ended_on).toBe('2027-01-03');
    expect(janHold.counts['derived_held_turnover']).toBe(1);
    expect(janHold.counts['seat_empty']).toBeUndefined();
  });

  it('does not empty a multi-seat board when one seat is reported vacant', async () => {
    const boardSlug = 'zz-metro-school-board-at-large';
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const base = fixtureRows();
    await writeOutput(bucket, 's04-expand', {
      offices: [
        ...base.offices,
        office(boardSlug, { office_type_id: 'school-board', seats: 5, term_years: 4 }),
      ],
      elections: base.elections,
    });
    await writeOutput(bucket, 's06-extract', {
      [S06_EXTRACT_FILES.facts]: [
        {
          table: 'offices',
          key: boardSlug,
          field: 'vacant_seats_up_next',
          value: 1,
          evidence: {
            kind: 'page',
            value: 1,
            source_url: 'https://example.test/zz/school-board',
            quote: 'One seat vacant on five-member board',
            rule_citation: null,
            checked_at: '2027-03-15T00:00:00.000Z',
          },
          origin: 's06-extract',
        },
      ],
    });
    await writeOutput(bucket, 's07-results', {
      results: [
        ...base.results,
        result(boardSlug, '2024-11-05', {
          candidates: [
            { name: 'Alex Rivera', party: null, votes: 2100, winner: true },
            { name: 'Blair Chen', party: null, votes: 2000, winner: true },
            { name: 'Casey Diaz', party: null, votes: 1900, winner: true },
            { name: 'Dana Fox', party: null, votes: 1800, winner: true },
          ],
        }),
      ],
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const boardHolders = (await rows(bucket, 'officeholders', BOfficeholderSchema)).filter(
      (row) => row.office_key === boardSlug,
    );
    expect(boardHolders).toHaveLength(4);
  });

  it('merges verified uncontested winners through the unified winner writer while respecting ballot precedence', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const withUncontested = makeS10Derive({
      ...DEPS,
      uncontestedWinners: () =>
        Promise.resolve([
          // Uncontested winner for an office with NO s07-results row -> merged & seated when term started.
          {
            officeSlug: HOUSE_1,
            kind: 'general',
            winner: {
              path: 'explicit_status_flag',
              state: STATE,
              jurisdiction: 'Fixture County',
              officeTitle: 'U.S. Representative, District 1',
              seat: null,
              electionDate: '2024-11-05',
              candidateName: 'Unopposed Winner',
              holder: {
                full: 'Unopposed Winner',
                first: 'Unopposed',
                middle: null,
                last: 'Winner',
                suffix: null,
                nickname: null,
              },
              party: 'democratic',
              magnitude: 1,
              statusFlag: 'ELECTED_UNOPPOSED',
              sourceFormat: 'fl-unopposed',
              statutoryBasis: 'Fixture Stat. § 1-1',
              sourceUrl: 'https://example.test/unopposed.csv',
              quote: 'Fixture unopposed certified winner.',
            },
          },
          // Attempted off-ballot override on DISTRICT_1 where s07-results already has a ballot result -> skipped!
          {
            officeSlug: DISTRICT_1,
            kind: 'general',
            winner: {
              path: 'explicit_status_flag',
              state: STATE,
              jurisdiction: 'Fixture County',
              officeTitle: 'County Commission, District 1',
              seat: null,
              electionDate: '2024-11-05',
              candidateName: 'Shadowed Name',
              holder: {
                full: 'Shadowed Name',
                first: 'Shadowed',
                middle: null,
                last: 'Name',
                suffix: null,
                nickname: null,
              },
              party: null,
              magnitude: 1,
              statusFlag: 'ELECTED_UNOPPOSED',
              sourceFormat: 'fl-unopposed',
              statutoryBasis: 'Fixture Stat. § 1-1',
              sourceUrl: 'https://example.test/unopposed.csv',
              quote: 'Fixture unopposed certified winner.',
            },
          },
        ]),
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(withUncontested, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await counts(bucket)).toMatchObject({
      uncontested_winners_merged: 1,
      uncontested_winners_skipped: 1,
    });
  });

  it('applies verified winner holds before deriving holders so held winners are never seated', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const withHolds = makeS10Derive({
      ...DEPS,
      winnerHolds: () =>
        Promise.resolve([
          {
            id: 'zz-2024-district-1-hold',
            state: STATE,
            office_slug: DISTRICT_1,
            winner_name: 'Pat Rivera',
            election_date: '2024-11-05',
            reason: 'resigned',
            source_url: 'https://example.test/official-hold',
            quote: 'Pat Rivera resigned before taking office.',
            verified_on: '2026-12-26',
            next_look: '2027-01-15',
            notes: null,
          },
        ]),
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(withHolds, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema)).toEqual([]);
    expect(await counts(bucket)).toMatchObject({
      derived_holders: 0,
      winner_holds_applied: 1,
    });
  });

  it('loads Dec 31 baseline holder names so a certified winner replaces a retired officer with no prior election result', async () => {
    const runWithBaseline = async (withBaseline: boolean) => {
      const bucket = createMemoryBucket();
      await seedDeriveInputs(bucket);
      const jan5 = new Date('2027-01-05T12:00:00.000Z');
      const retired = person('openstates:ocd-person/zz-retired-gov', {
        name: 'Martha Retired',
        first_name: 'Martha',
        last_name: 'Retired',
      });
      const govOffice = office('zz-governor', {
        office_type_id: 'governor',
        jurisdiction_key: 'state:ZZ',
        title: 'Governor of Fixtureland',
        seats: 1,
        term_years: 4,
      });
      const govRef: OfficeRefRow = OfficeRefRowSchema.parse({
        slug: 'zz-governor',
        identity: 'state:ZZ|governor|tiger:state:99',
        origin: 's02-known',
        template_key: 'governor',
        office_type_id: 'governor',
        jurisdiction_key: 'state:ZZ',
        jurisdiction_kind: 'state',
        district_key: 'tiger:state:99',
        county_geoid: null,
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'even',
        track_set: 'state',
        stagger: [],
        stagger_group: null,
        term_years: 4,
        seats: 1,
        body_size: null,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
        term_start: { month: 1, day: 4, nth_weekday: null, year_offset: 1 },
      });
      // Re-checked AFTER the Jan 4 handover, with no term_end and no prior election result for Martha Retired.
      const staleHolder = holder('zz-governor', retired.source_key, {
        source_key: `zz-governor|${retired.source_key}|`,
        since: null,
        until: null,
        term_end: null,
        field_meta: {
          person: {
            source_url: 'https://state.zz.example/governor',
            quote: 'Governor Martha Retired',
            confidence: 'medium',
            checked_at: '2027-01-05T04:00:00.000Z',
          },
        },
      });
      const certifiedNov2026 = result('zz-governor', '2026-11-03', {
        candidates: [
          { name: 'Jordan Winner', party: 'democratic', votes: 610_000, winner: true },
          { name: 'Casey Runnerup', party: 'republican', votes: 540_000, winner: false },
        ],
      });
      const ctx = filingsRunContext({ bucket, now: jan5 });
      await writeOutput(bucket, 's02-known', {
        offices: [govOffice],
        [OFFICE_REFS_FILE]: [govRef],
        people: [retired],
        officeholders: [staleHolder],
        elections: [election('zz-governor', '2026-11-03')],
      });
      await writeOutput(bucket, 's07-results', {
        results: [certifiedNov2026],
      });
      if (withBaseline) {
        await writeHolderBaseline(ctx, {
          period: '2026-12-31',
          state: STATE,
          holders: { 'zz-governor': ['martha retired'] },
          source: 'bundle',
          bundleVersion: '20261231T090700Z',
        });
      }
      expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      return {
        derivedHolders: await rows(bucket, 'officeholders', BOfficeholderSchema),
        stageCounts: await counts(bucket),
      };
    };

    // Without the Dec 31 baseline, the re-checked retired incumbent cannot be replaced.
    const withoutBaseline = await runWithBaseline(false);
    expect(withoutBaseline.derivedHolders.some((h) => h.office_key === 'zz-governor')).toBe(false);
    expect(withoutBaseline.stageCounts['derived_replaced_sourced'] ?? 0).toBe(0);

    // With the Dec 31 baseline loaded, the certified winner replaces the retired incumbent.
    const withBaseline = await runWithBaseline(true);
    expect(withBaseline.derivedHolders.find((h) => h.office_key === 'zz-governor')).toMatchObject({
      office_key: 'zz-governor',
      person_key: 'result:zz-governor:jordan winner',
      since: '2027-01-04',
      term_end: '2031-01-04',
    });
    expect(withBaseline.stageCounts['derived_replaced_sourced']).toBe(1);
  });
});
