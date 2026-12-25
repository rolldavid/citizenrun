import { BOfficeholderSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { office } from '../bundle/testing/rows.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { TermStartRule } from '../templates/schema.ts';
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
import { makeS10Derive, resolveTermStarts } from './s10-derive.ts';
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
});
