import { repoRoot } from './shared/repo.ts';
import { evaluateTermStart } from '../templates/term-start.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { readTemplateFile } from '../templates/load.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { rosterSnapshotKey, rosterStateKey } from './local/state.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOfficeholderSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { buildTarGz } from '../__fixtures__/s09/zz-s09.ts';
import { election, holder, jurisdiction, office, person } from '../bundle/testing/rows.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { StageMetaSchema, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import { OPENSTATES_PEOPLE_DATASET } from '../sources/openstates-executive.ts';
import { parseCancellationNotice } from '../sources/state-local-rosters/unopposed-winners.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { TermStartRule } from '../templates/schema.ts';
import { writeHolderBaseline } from './derive/baseline.ts';
import { deriveHolders } from './derive/holders.ts';
import {
  DerivedFactSchema,
  ElectRowSchema,
  PromotedReviewRowSchema,
  S10_DERIVE_FILES,
  SeatStateRowSchema,
  TurnoverEvidenceRowSchema,
} from './derive/output.ts';
import { UNOPPOSED_WINNERS_FILE, toUnopposedEvidenceRow } from './derive/unopposed-holders.ts';
import {
  COUNCIL_2,
  COUNCIL_3,
  COUNCIL_4,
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
import {
  makeS10Derive,
  resolveFullRosterOffices,
  resolveTermStarts,
  s10Derive,
} from './s10-derive.ts';
import { CONTEST_TERMS } from './shared/contest-terms.ts';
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

  it('wires production s10Derive uncontestedWinners caller end-to-end: seats Pinal AZ winners with county guard and holds Class C towns', async () => {
    const bucket = createMemoryBucket();
    const azState = 'AZ';
    const fixturePath = join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      'sources',
      'state-local-rosters',
      '__fixtures__',
      'pinal-2026-08-26-ed01.txt',
    );
    const pinalText = readFileSync(fixturePath, 'utf8');
    const parsed = parseCancellationNotice('az-cancellation', pinalText, {
      sourceUrl:
        'https://public.destinyhosted.com/pinaldocs/2026/BOS/20260826_233/2300_RESOLUTION%20NO%20082626-ED-01.pdf',
    });

    const jurisdictions = [
      jurisdiction('tiger:county:04021', {
        state: azState,
        kind: 'county',
        name: 'Pinal County',
        parent_key: 'state:AZ',
      }),
      jurisdiction('tiger:county:04019', {
        state: azState,
        kind: 'county',
        name: 'Pima County',
        parent_key: 'state:AZ',
      }),
      jurisdiction('census:pinal-coolidge', {
        state: azState,
        kind: 'school_district',
        name: 'Coolidge Unified District',
        parent_key: 'tiger:county:04021',
      }),
      jurisdiction('census:pinal-red-rock', {
        state: azState,
        kind: 'school_district',
        name: 'Red Rock Elementary District',
        parent_key: 'tiger:county:04021',
      }),
      jurisdiction('census:pima-red-rock', {
        state: azState,
        kind: 'school_district',
        name: 'Red Rock Elementary District',
        parent_key: 'tiger:county:04019',
      }),
    ];

    const coolidgeOffice = office('az-pinal-coolidge-usd-board', {
      title: 'Coolidge Unified District Governing Board',
      jurisdiction_key: 'census:pinal-coolidge',
      district_key: 'tiger:unsd:0402101',
      office_type_id: 'school-board',
      seats: 3,
      body_size: 3,
      term_years: 4,
    });
    const pinalRedRock = office('az-pinal-red-rock-esd-board', {
      title: 'Red Rock Elementary District Governing Board',
      jurisdiction_key: 'census:pinal-red-rock',
      district_key: 'tiger:elsd:0402105',
      office_type_id: 'school-board',
      seats: 3,
      body_size: 3,
      term_years: 4,
    });
    const pimaRedRock = office('az-pima-red-rock-esd-board', {
      title: 'Red Rock Elementary District Governing Board',
      jurisdiction_key: 'census:pima-red-rock',
      district_key: 'tiger:elsd:0401905',
      office_type_id: 'school-board',
      seats: 3,
      body_size: 3,
      term_years: 4,
    });

    const writeStateOutput = async (
      targetBucket: DataBucket,
      stage: StageId,
      st: string,
      files: Readonly<Record<string, readonly unknown[]>>,
    ): Promise<void> => {
      const entries = [];
      for (const [name, list] of Object.entries(files)) {
        const bytes = encodeNdjsonGz(list as readonly Readonly<Record<string, unknown>>[]);
        await targetBucket.putBytes(
          bucketKeys.stageOut(stage, st, `${name}.ndjson.gz`),
          bytes,
          'application/gzip',
        );
        entries.push({
          name,
          rows: list.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        });
      }
      await targetBucket.putJson(
        bucketKeys.stageMeta(stage, st),
        {
          stage,
          state: st,
          run_id: 'fixture-run',
          started_at: '2027-01-05T11:59:00.000Z',
          finished_at: '2027-01-05T12:00:00.000Z',
          git_sha: null,
          files: entries,
          checks: [],
          datasets: {},
        },
        StageMetaSchema,
      );
    };

    const janStart: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const azOffices = [coolidgeOffice, pinalRedRock, pimaRedRock];
    const azRefs: OfficeRefRow[] = azOffices.map((o) =>
      OfficeRefRowSchema.parse({
        slug: o.slug,
        identity: `${o.jurisdiction_key}|${o.office_type_id}|${o.district_key}`,
        origin: 's04-expand',
        template_key: 'school-board',
        office_type_id: o.office_type_id,
        jurisdiction_key: o.jurisdiction_key,
        jurisdiction_kind: 'school_district',
        district_key: o.district_key,
        county_geoid: o.slug.includes('pima') ? '04019' : '04021',
        party: null,
        party_selection: null,
        partisan: false,
        schedule: 'az_school_board',
        track_set: 'az_school_board',
        stagger: [],
        stagger_group: null,
        seats: o.seats,
        body_size: o.body_size,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: o.seats,
        population: null,
        term_start: janStart,
      }),
    );

    await writeStateOutput(bucket, 's01-base', azState, { jurisdictions });
    await writeStateOutput(bucket, 's04-expand', azState, {
      offices: azOffices,
      [OFFICE_REFS_FILE]: azRefs,
    });
    await writeStateOutput(bucket, 's09-local', azState, {
      [UNOPPOSED_WINNERS_FILE]: parsed.winners.map((w) => toUnopposedEvidenceRow(w)),
    });

    // Run the REAL production s10Derive export (no test-injected uncontestedWinners mock!)
    const ctx = filingsRunContext({ bucket, now: new Date('2027-01-05T12:00:00Z') });
    expect((await runStage(s10Derive, ctx, [azState], { dryRun: false })).exitCode).toBe(0);

    const seated: ReturnType<typeof BOfficeholderSchema.parse>[] = [];
    for await (const row of readStageRows(
      bucket,
      's10-derive',
      azState,
      'officeholders',
      BOfficeholderSchema,
    )) {
      seated.push(row);
    }

    // Coolidge (3) + Pinal Red Rock (1) = 4 seated; Pima Red Rock = 0 seated!
    expect(seated).toHaveLength(4);
    expect(seated.filter((h) => h.office_key === coolidgeOffice.slug)).toHaveLength(3);
    expect(seated.filter((h) => h.office_key === pinalRedRock.slug)).toHaveLength(1);
    expect(seated.filter((h) => h.office_key === pimaRedRock.slug)).toHaveLength(0);

    // Verify Class C municipal hold through the same production s10Derive export (NC town held until canvass).
    const ncBucket = createMemoryBucket();
    const ncTownOffice = office('nc-bakersville-town-council', {
      title: 'Bakersville Town Council',
      jurisdiction_key: 'census:nc-bakersville',
      district_key: 'tiger:place:3703160',
      office_type_id: 'city-council',
      seats: 1,
      body_size: 1,
      term_years: 4,
    });
    await writeStateOutput(ncBucket, 's01-base', 'NC', {
      jurisdictions: [
        jurisdiction('tiger:county:37121', {
          state: 'NC',
          kind: 'county',
          name: 'Mitchell County',
          parent_key: 'state:NC',
        }),
        jurisdiction('census:nc-bakersville', {
          state: 'NC',
          kind: 'city',
          name: 'Bakersville',
          parent_key: 'tiger:county:37121',
        }),
      ],
    });
    await writeStateOutput(ncBucket, 's04-expand', 'NC', {
      offices: [ncTownOffice],
      [OFFICE_REFS_FILE]: [
        OfficeRefRowSchema.parse({
          slug: ncTownOffice.slug,
          identity: `${ncTownOffice.jurisdiction_key}|${ncTownOffice.office_type_id}|${ncTownOffice.district_key}`,
          origin: 's04-expand',
          template_key: 'city-council',
          office_type_id: ncTownOffice.office_type_id,
          jurisdiction_key: ncTownOffice.jurisdiction_key,
          jurisdiction_kind: 'city',
          district_key: ncTownOffice.district_key,
          county_geoid: '37121',
          party: null,
          party_selection: null,
          partisan: false,
          schedule: 'nc_municipal',
          track_set: 'nc_municipal',
          stagger: [],
          stagger_group: null,
          seats: 1,
          body_size: 1,
          term_years: 4,
          pay_annual_cents: null,
          pay_range: null,
          template_seats: 1,
          population: null,
          term_start: janStart,
        }),
      ],
    });
    await writeStateOutput(ncBucket, 's09-local', 'NC', {
      [UNOPPOSED_WINNERS_FILE]: [
        toUnopposedEvidenceRow({
          path: 'set_subtraction',
          state: 'NC',
          county: 'Mitchell County',
          jurisdiction: 'Bakersville',
          officeTitle: 'Town Council',
          seat: null,
          electionDate: '2025-11-04',
          candidateName: 'Morgan Ellis',
          holder: {
            full: 'Morgan Ellis',
            first: 'Morgan',
            middle: null,
            last: 'Ellis',
            suffix: null,
            nickname: null,
          },
          party: null,
          magnitude: 1,
          statusFlag: 'Sole Filer',
          sourceFormat: 'set-subtraction',
          statutoryBasis: null,
          sourceUrl:
            'https://s3.amazonaws.com/dl.ncsbe.gov/Elections/2025/Candidate_Listing_2025.csv',
          quote: 'Bakersville Town Council | Morgan Ellis',
        }),
      ],
    });
    const ncCtx = filingsRunContext({ bucket: ncBucket, now: new Date('2027-01-05T12:00:00Z') });
    expect((await runStage(s10Derive, ncCtx, ['NC'], { dryRun: false })).exitCode).toBe(0);
    const ncSeated: ReturnType<typeof BOfficeholderSchema.parse>[] = [];
    for await (const row of readStageRows(
      ncBucket,
      's10-derive',
      'NC',
      'officeholders',
      BOfficeholderSchema,
    )) {
      ncSeated.push(row);
    }
    expect(ncSeated).toEqual([]);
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

  it('loads Stage 7 contest_terms sidecar rows and applies printed ballot-title term_end in deriveHolders', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const { known, results } = fixtureRows();
    const janStart: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const shortBoard = 'zz-district-short-term';
    const shortResultKey = `${shortBoard}|2025-11-04|special|`;
    await writeOutput(bucket, 's02-known', {
      ...known,
      offices: [...known.offices, office(shortBoard, { seats: 1, term_years: 4 })],
      [OFFICE_REFS_FILE]: [
        OfficeRefRowSchema.parse({
          slug: shortBoard,
          identity: `census:990001|city-council|tiger:place:99001`,
          origin: 's02-known',
          template_key: null,
          office_type_id: 'city-council',
          jurisdiction_key: 'state:ZZ',
          jurisdiction_kind: 'state',
          district_key: 'tiger:place:99001',
          county_geoid: null,
          party: null,
          party_selection: null,
          partisan: false,
          schedule: 'zz_city_general',
          track_set: 'zz_nonpartisan',
          stagger: [],
          stagger_group: null,
          seats: 1,
          body_size: null,
          term_years: 4,
          pay_annual_cents: null,
          pay_range: null,
          template_seats: null,
          population: null,
          term_start: janStart,
        }),
      ],
    });
    await writeOutput(bucket, 's07-results', {
      results: [
        ...results,
        result(shortBoard, '2025-11-04', {
          source_key: shortResultKey,
          kind: 'special',
          candidates: [{ name: 'Devon Brooks', party: null, votes: 920, winner: true }],
        }),
      ],
      [CONTEST_TERMS]: [
        {
          result_key: shortResultKey,
          kind: 'short',
          years: null,
          start: null,
          end: '2027-12-31',
          end_year: 2027,
        },
      ],
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const derived = await rows(bucket, 'officeholders', BOfficeholderSchema);
    const shortHolder = derived.find((h) => h.office_key === shortBoard);
    expect(shortHolder).toBeDefined();
    expect(shortHolder?.since).toBeNull();
    expect(shortHolder?.term_end).toBe('2027-12-31');
  });

  it('keeps s02-known settings.yml vacancies empty without writing vacant_seats_up_next or auto-filling after vacant_until', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    await writeOutput(bucket, 's02-known', {
      offices: [
        office(HOUSE_1, {
          office_type_id: 'us-house',
          seats: 1,
          seats_up_next: 1,
          term_years: 2,
        }),
      ],
      officeholders: [],
      people: [],
      vacancies: [
        {
          office_key: HOUSE_1,
          source: 'openstates-settings',
          status: 'vacant',
          vacated_on: '2026-12-21',
          vacant_until: '2027-01-03',
          source_url: 'https://github.com/openstates/people/blob/main/settings.yml',
          checked_at: '2026-12-27T12:00:00.000Z',
        },
      ],
    });
    const base = fixtureRows();
    await writeOutput(bucket, 's07-results', {
      results: [
        ...base.results,
        result(HOUSE_1, '2024-11-05', {
          candidates: [{ name: 'Alex Prior', party: null, votes: 85000, winner: true }],
        }),
      ],
    });
    // On 2026-12-27 (before vacant_until): prior winner is NOT re-seated and vacant_seats_up_next is NOT emitted.
    const decCtx = filingsRunContext({ bucket, now: '2026-12-27T12:00:00.000Z' });
    expect((await runStage(module, decCtx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const decHolders = (await rows(bucket, 'officeholders', BOfficeholderSchema)).filter(
      (row) => row.office_key === HOUSE_1,
    );
    expect(decHolders).toEqual([]);
    const decFacts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(decFacts.filter((f) => f.key === HOUSE_1 && f.field === 'vacant_seats_up_next')).toEqual(
      [],
    );
    expect(await counts(bucket)).toMatchObject({ seat_vacant_active: 1, seat_empty: 1 });

    // On 2027-01-04 (after vacant_until passes): opens a review question without auto-filling the seat.
    const janCtx = filingsRunContext({ bucket, now: '2027-01-04T12:00:00.000Z' });
    expect((await runStage(module, janCtx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const janHolders = (await rows(bucket, 'officeholders', BOfficeholderSchema)).filter(
      (row) => row.office_key === HOUSE_1,
    );
    expect(janHolders).toEqual([]);
    expect(await counts(bucket)).toMatchObject({ seat_vacancy_review_due: 1 });
  });

  it('passes s09-local stated vacancies into vacantOffices and persists seat_states without touching vacant_seats_up_next for seat events', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const base = fixtureRows();
    // Add a 2024 certified winner on COUNCIL_4, which has a Legistar stated vacancy from 2027-02-01.
    await writeOutput(bucket, 's07-results', {
      results: [
        ...base.results,
        result(COUNCIL_4, '2024-11-05', {
          candidates: [{ name: 'Jordan Prior', party: null, votes: 900, winner: true }],
        }),
      ],
    });
    const withEvents = makeS10Derive({
      ...DEPS,
      seatEvents: () =>
        Promise.resolve([
          {
            office_key: SHERIFF,
            seat_label: null,
            state: 'leaves_on',
            effective_on: '2027-04-01',
            vacant_until: null,
            vacant_seats_count: null,
            person_key: 'legistar:zz-county:101',
            person_name: 'Alex Morgan',
            source: 'official-act',
            basis: 'announced_resignation',
            source_url: 'https://example.gov/resignations/sheriff',
            quote: 'Sheriff resigns effective April 1, 2027.',
            checked_at: '2027-03-19T12:00:00.000Z',
          },
          {
            office_key: HOUSE_1,
            seat_label: null,
            state: 'suspended',
            effective_on: '2027-03-10',
            vacant_until: null,
            vacant_seats_count: null,
            person_key: 'bioguide:Z000001',
            person_name: 'Pat House',
            source: 'official-act',
            basis: 'suspension_order',
            source_url: 'https://example.gov/orders/suspension',
            quote: 'Suspended effective March 10, 2027.',
            checked_at: '2027-03-19T12:00:00.000Z',
          },
        ]),
    });

    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(withEvents, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);

    // COUNCIL_4 Legistar vacancy blocks prior-winner auto-fill in deriveHolders.
    const derivedHolders = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(derivedHolders.filter((h) => h.office_key === COUNCIL_4)).toEqual([]);

    // All three explicit seat states are stored in seat_states.ndjson.gz with effective day and proof.
    const seatStates = await rows(bucket, S10_DERIVE_FILES.seatStates, SeatStateRowSchema);
    expect(seatStates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          office_key: COUNCIL_4,
          state: 'empty_since',
          effective_on: '2027-02-01',
          vacant_as_of: '2027-02-01',
          source: 'legistar',
        }),
        expect.objectContaining({
          office_key: SHERIFF,
          state: 'leaves_on',
          effective_on: '2027-04-01',
          vacant_as_of: null,
          source_url: 'https://example.gov/resignations/sheriff',
        }),
        expect.objectContaining({
          office_key: HOUSE_1,
          state: 'suspended',
          effective_on: '2027-03-10',
          vacant_as_of: null,
          source_url: 'https://example.gov/orders/suspension',
        }),
      ]),
    );

    // Neither leaves_on nor suspended emits vacant_seats_up_next facts.
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(
      facts.filter(
        (f) => (f.key === SHERIFF || f.key === HOUSE_1) && f.field === 'vacant_seats_up_next',
      ),
    ).toEqual([]);
  });

  it('fills baselineHolderNames and turnoverEvidence from the Dec 31 roster snapshot, replaces unchanged incumbents, keeps new names, and writes turnover_evidence', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const firstMondayJan: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const unchangedSlug = 'zz-a-county-treasurer';
    const updatedSlug = 'zz-a-county-auditor';
    const unchangedUrl = 'https://example.gov/zz/treasurer-roster';
    const updatedUrl = 'https://example.gov/zz/auditor-roster';

    const oldTreasurer = person('roster:zz:old-treasurer', {
      name: 'Bob Prior',
      first_name: 'Bob',
      last_name: 'Prior',
    });
    const newAuditor = person('roster:zz:new-auditor', {
      name: 'Carol Appointee',
      first_name: 'Carol',
      last_name: 'Appointee',
    });

    const makeRef = (slug: string, officeTypeId: string): OfficeRefRow =>
      OfficeRefRowSchema.parse({
        slug,
        identity: `census:990001|${officeTypeId}|tiger:county:99001`,
        origin: 's04-expand',
        template_key: null,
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
        term_start: firstMondayJan,
      });

    await writeOutput(bucket, 's04-expand', {
      offices: [
        office(unchangedSlug, { office_type_id: 'county-treasurer', term_years: 4 }),
        office(updatedSlug, { office_type_id: 'county-row-other', term_years: 4 }),
      ],
      [OFFICE_REFS_FILE]: [
        makeRef(unchangedSlug, 'county-treasurer'),
        makeRef(updatedSlug, 'county-row-other'),
      ],
      elections: [],
    });
    await writeOutput(bucket, 's09-local', {
      people: [oldTreasurer, newAuditor],
      officeholders: [
        holder(unchangedSlug, oldTreasurer.source_key, {
          since: '2023-01-02',
          term_end: '2027-01-04',
          field_meta: {
            person: {
              source_url: unchangedUrl,
              quote: 'Treasurer Bob Prior',
              confidence: 'medium',
              checked_at: '2027-01-18T03:17:00.000Z',
            },
          },
        }),
        holder(updatedSlug, newAuditor.source_key, {
          since: '2023-01-02',
          term_end: '2027-01-04',
          field_meta: {
            person: {
              source_url: updatedUrl,
              quote: 'Auditor Carol Appointee',
              confidence: 'medium',
              checked_at: '2027-01-18T03:17:00.000Z',
            },
          },
        }),
      ],
      vacancies: [],
    });
    await writeOutput(bucket, 's07-results', {
      results: [
        result(unchangedSlug, '2026-11-03', {
          candidates: [{ name: 'Dana Winner', party: null, votes: 3200, winner: true }],
        }),
        result(updatedSlug, '2026-11-03', {
          candidates: [{ name: 'Ellis Winner', party: null, votes: 3100, winner: true }],
        }),
      ],
    });

    const mkDirRow = (
      sourceUrl: string,
      title: string,
      fullName: string,
      first: string,
      last: string,
      readOn: string,
      firstSeenOn?: string,
    ) => ({
      directory: 'zz-counties',
      unit_name: 'Fixture County',
      unit_kind: 'county' as const,
      office_title: title,
      body_name: null,
      seat: null,
      name: fullName,
      first,
      middle: null,
      last,
      suffix: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: sourceUrl,
      quote: `${title} ${fullName}`,
      read_on: readOn,
      ...(firstSeenOn === undefined ? {} : { first_seen_on: firstSeenOn }),
    });

    // Dec 31 baseline snapshot: Bob Prior (treasurer) and Old Auditor (auditor).
    await bucket.putBytes(
      rosterSnapshotKey('2026-12-31', STATE, 'directories'),
      new TextEncoder().encode(
        JSON.stringify({
          state: STATE,
          source: 'directories',
          read_on: '2026-12-31',
          read_at: '2026-12-31T23:17:00.000Z',
          payload: {
            rows: [
              mkDirRow(unchangedUrl, 'Treasurer', 'Bob Prior', 'Bob', 'Prior', '2026-12-31'),
              mkDirRow(updatedUrl, 'Auditor', 'Old Auditor', 'Old', 'Auditor', '2026-12-31'),
            ],
            outcomes: { 'zz-counties': 'ok' },
          },
        }),
      ),
      'application/json',
    );

    // Jan 18 current read: treasurer page is unchanged (still Bob Prior); auditor page changed to Carol Appointee.
    await bucket.putBytes(
      rosterStateKey(STATE, 'directories'),
      new TextEncoder().encode(
        JSON.stringify({
          state: STATE,
          source: 'directories',
          read_on: '2027-01-18',
          read_at: '2027-01-18T03:17:00.000Z',
          payload: {
            rows: [
              mkDirRow(unchangedUrl, 'Treasurer', 'Bob Prior', 'Bob', 'Prior', '2027-01-18'),
              mkDirRow(
                updatedUrl,
                'Auditor',
                'Carol Appointee',
                'Carol',
                'Appointee',
                '2027-01-18',
                '2027-01-12',
              ),
            ],
            outcomes: { 'zz-counties': 'ok' },
          },
        }),
      ),
      'application/json',
    );

    const ctx = filingsRunContext({ bucket, now: '2027-01-18T12:00:00.000Z' });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);

    const derived = await rows(bucket, 'officeholders', BOfficeholderSchema);
    // Unchanged Dec 31 incumbent Bob Prior IS replaced by certified winner Dana Winner.
    expect(derived.map((h) => h.office_key)).toEqual([unchangedSlug]);
    // Genuinely new post-turnover name Carol Appointee is NOT replaced!
    expect(derived.filter((h) => h.office_key === updatedSlug)).toEqual([]);

    // Turnover evidence rows are persisted for the assembler.
    const evidenceRows = await rows(
      bucket,
      S10_DERIVE_FILES.turnoverEvidence,
      TurnoverEvidenceRowSchema,
    );
    const unchangedEv = evidenceRows.find((r) => r.office_key === unchangedSlug);
    const updatedEv = evidenceRows.find((r) => r.office_key === updatedSlug);
    expect(unchangedEv).toMatchObject({
      office_key: unchangedSlug,
      baseline_captured_on: '2026-12-31',
      text_changed_on: null,
    });
    expect(unchangedEv?.baseline_text_hash).toBe(unchangedEv?.current_text_hash);
    expect(unchangedEv?.baseline_holder_names).toContain('bob prior');
    expect(updatedEv).toMatchObject({
      office_key: updatedSlug,
      text_changed_on: '2027-01-12',
    });
    expect(updatedEv?.baseline_text_hash).not.toBe(updatedEv?.current_text_hash);
  });

  it('indexes a 5,000-row statewide multi-unit workbook in under 1s without leaking unrelated municipalities into baseline_holder_names', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const sharedWorkbookUrl = 'https://example.gov/zz/statewide-municipal-report';
    const muniCount = 1_000;
    const rowsPerMuni = 5;

    const mkWorkbookRow = (
      unitName: string,
      title: string,
      fullName: string,
      first: string,
      last: string,
      readOn: string,
      firstSeenOn?: string,
    ) => ({
      directory: 'zz-statewide-munis',
      unit_name: unitName,
      unit_kind: 'municipality' as const,
      office_title: title,
      body_name: null,
      seat: null,
      name: fullName,
      first,
      middle: null,
      last,
      suffix: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: sharedWorkbookUrl,
      quote: `${unitName} ${title} ${fullName}`,
      read_on: readOn,
      ...(firstSeenOn === undefined ? {} : { first_seen_on: firstSeenOn }),
    });

    const baselineRows = [];
    const currentRows = [];
    const offices = [];
    const people = [];
    const holders = [];

    for (let m = 1; m <= muniCount; m += 1) {
      const tag = String(m).padStart(4, '0');
      const unitName = `Muni ${tag}`;
      const slug = `zz-muni-${tag}-mayor`;
      offices.push(office(slug, { office_type_id: 'mayor', term_years: 4 }));

      for (let r = 1; r <= rowsPerMuni; r += 1) {
        const title = r === 1 ? 'Mayor' : `Official ${String(r)}`;
        const baseFirst = m === 1 && r === 1 ? 'Robert' : `First${tag}r${String(r)}`;
        const baseLast = m === 1 && r === 1 ? 'Prior' : `Last${tag}r${String(r)}`;
        const baseFull = `${baseFirst} ${baseLast}`;
        baselineRows.push(
          mkWorkbookRow(unitName, title, baseFull, baseFirst, baseLast, '2026-12-31'),
        );

        let curFirst = baseFirst;
        let curLast = baseLast;
        let firstSeenOn: string | undefined;
        if (m === 1 && r === 1) {
          // Nickname variant of Dec 31 baseline Robert Prior.
          curFirst = 'Bob';
          curLast = 'Prior';
        } else if (m === 2 && r === 1) {
          // Genuinely new post-turnover official replacing Muni 0002's Dec 31 mayor.
          curFirst = 'Carol';
          curLast = 'Appointee';
          firstSeenOn = '2027-01-12';
        }
        const curFull = `${curFirst} ${curLast}`;
        currentRows.push(
          mkWorkbookRow(unitName, title, curFull, curFirst, curLast, '2027-01-18', firstSeenOn),
        );

        if (r === 1) {
          const p = person(`roster:zz:muni-${tag}`, {
            name: curFull,
            first_name: curFirst,
            last_name: curLast,
          });
          people.push(p);
          holders.push(
            holder(slug, p.source_key, {
              since: '2023-01-02',
              term_end: '2027-01-04',
              field_meta: {
                person: {
                  source_url: sharedWorkbookUrl,
                  quote: `${unitName} Mayor ${curFull}`,
                  confidence: 'medium',
                  checked_at: '2027-01-18T03:17:00.000Z',
                },
              },
            }),
          );
        }
      }
    }

    await writeOutput(bucket, 's04-expand', {
      offices,
      elections: [],
    });
    await writeOutput(bucket, 's09-local', {
      people,
      officeholders: holders,
      vacancies: [],
    });
    await writeOutput(bucket, 's07-results', { results: [] });

    await bucket.putBytes(
      rosterSnapshotKey('2026-12-31', STATE, 'directories'),
      new TextEncoder().encode(
        JSON.stringify({
          state: STATE,
          source: 'directories',
          read_on: '2026-12-31',
          read_at: '2026-12-31T23:17:00.000Z',
          payload: {
            rows: baselineRows,
            outcomes: { 'zz-statewide-munis': 'ok' },
          },
        }),
      ),
      'application/json',
    );
    await bucket.putBytes(
      rosterStateKey(STATE, 'directories'),
      new TextEncoder().encode(
        JSON.stringify({
          state: STATE,
          source: 'directories',
          read_on: '2027-01-18',
          read_at: '2027-01-18T03:17:00.000Z',
          payload: {
            rows: currentRows,
            outcomes: { 'zz-statewide-munis': 'ok' },
          },
        }),
      ),
      'application/json',
    );

    const ctx = filingsRunContext({ bucket, now: '2027-01-18T12:00:00.000Z' });
    const startedMs = performance.now();
    const res = await runStage(module, ctx, [STATE], { dryRun: false });
    const elapsedMs = performance.now() - startedMs;

    expect(res.exitCode).toBe(0);
    expect(elapsedMs).toBeLessThan(1_000);

    const evidenceRows = await rows(
      bucket,
      S10_DERIVE_FILES.turnoverEvidence,
      TurnoverEvidenceRowSchema,
    );
    expect(evidenceRows).toHaveLength(muniCount);

    const muni1Ev = evidenceRows.find((r) => r.office_key === 'zz-muni-0001-mayor');
    const muni2Ev = evidenceRows.find((r) => r.office_key === 'zz-muni-0002-mayor');
    const muni3Ev = evidenceRows.find((r) => r.office_key === 'zz-muni-0003-mayor');

    // Nickname match (Bob Prior -> Robert Prior) is detected in baseline and scoped only to that row.
    expect(muni1Ev).toMatchObject({
      office_key: 'zz-muni-0001-mayor',
      text_changed_on: null,
      baseline_holder_names: ['robert prior'],
    });
    // New appointee does not inherit unrelated municipalities' baseline names.
    expect(muni2Ev).toMatchObject({
      office_key: 'zz-muni-0002-mayor',
      text_changed_on: '2027-01-12',
      baseline_holder_names: [],
    });
    // Unchanged exact-match official only carries its own baseline reading, never other municipalities.
    expect(muni3Ev).toMatchObject({
      office_key: 'zz-muni-0003-mayor',
      text_changed_on: null,
      baseline_holder_names: ['first0003r1 last0003r1'],
    });
  });

  it('lets a 2026 newly elected winner take office on term start when s02-known vacancy proof predates term start', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    await writeOutput(bucket, 's02-known', {
      offices: [
        office(HOUSE_1, {
          office_type_id: 'us-house',
          seats: 1,
          seats_up_next: 1,
          term_years: 2,
        }),
      ],
      officeholders: [],
      people: [],
      vacancies: [
        {
          office_key: HOUSE_1,
          source: 'openstates-settings',
          status: 'vacant',
          vacated_on: '2026-12-21',
          vacant_until: '2027-01-03',
          source_url: 'https://github.com/openstates/people/blob/main/settings.yml',
          checked_at: '2026-12-27T12:00:00.000Z',
        },
      ],
    });
    const base = fixtureRows();
    await writeOutput(bucket, 's07-results', {
      results: [
        ...base.results,
        result(HOUSE_1, '2024-11-05', {
          candidates: [{ name: 'Alex Prior', party: null, votes: 85000, winner: true }],
        }),
        result(HOUSE_1, '2026-11-03', {
          candidates: [{ name: 'Morgan Winner', party: null, votes: 91000, winner: true }],
        }),
      ],
    });

    // On 2026-12-27: 2024 prior winner is blocked; 2026 winner stays elect.
    const decCtx = filingsRunContext({ bucket, now: '2026-12-27T12:00:00.000Z' });
    expect((await runStage(module, decCtx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).filter(
        (h) => h.office_key === HOUSE_1,
      ),
    ).toEqual([]);

    // On 2027-01-04: newly elected 2026 winner takes office cleanly on term start (2027-01-03).
    const janCtx = filingsRunContext({ bucket, now: '2027-01-04T12:00:00.000Z' });
    expect((await runStage(module, janCtx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const janHouse = (await rows(bucket, 'officeholders', BOfficeholderSchema)).filter(
      (h) => h.office_key === HOUSE_1,
    );
    expect(janHouse).toHaveLength(1);
    expect(janHouse[0]).toMatchObject({
      office_key: HOUSE_1,
      since: '2027-01-03',
      term_end: '2029-01-03',
    });
  });

  it('resolveTermStarts gives exact January 4 to 18 statutory start days from loaded state templates', async () => {
    const cases: readonly {
      readonly state: string;
      readonly templatePath: string;
      readonly templateKey: string;
      readonly slug: string;
      readonly officeTypeId: string;
      readonly expected2027: string;
    }[] = [
      {
        state: 'CA',
        templatePath: 'ca',
        templateKey: 'attorney-general',
        slug: 'ca-attorney-general',
        officeTypeId: 'attorney-general',
        expected2027: '2027-01-04',
      },
      {
        state: 'CA',
        templatePath: 'ca',
        templateKey: 'board-of-equalization',
        slug: 'ca-board-of-equalization-district-1',
        officeTypeId: 'statewide-executive-other',
        expected2027: '2027-01-04',
      },
      {
        state: 'CA',
        templatePath: 'ca',
        templateKey: 'supreme-court',
        slug: 'ca-supreme-court-justice',
        officeTypeId: 'supreme-court',
        expected2027: '2027-01-04',
      },
      {
        state: 'AZ',
        templatePath: 'az',
        templateKey: 'corporation-commission',
        slug: 'az-corporation-commission',
        officeTypeId: 'statewide-executive-other',
        expected2027: '2027-01-04',
      },
      {
        state: 'MN',
        templatePath: 'mn',
        templateKey: 'chief-justice-of-the-supreme-court',
        slug: 'mn-chief-justice',
        officeTypeId: 'supreme-court',
        expected2027: '2027-01-04',
      },
      {
        state: 'NV',
        templatePath: 'nv',
        templateKey: 'secretary-of-state',
        slug: 'nv-secretary-of-state',
        officeTypeId: 'secretary-of-state',
        expected2027: '2027-01-04',
      },
      {
        state: 'FL',
        templatePath: 'fl',
        templateKey: 'state-attorney-circuit-1',
        slug: 'fl-state-attorney-circuit-1',
        officeTypeId: 'district-attorney',
        expected2027: '2027-01-05',
      },
      {
        state: 'FL',
        templatePath: 'fl',
        templateKey: 'county-court-judge-hendry',
        slug: 'fl-county-court-judge-hendry-county',
        officeTypeId: 'trial-judge',
        expected2027: '2027-01-05',
      },
      {
        state: 'SD',
        templatePath: 'sd',
        templateKey: 'public-utilities-commissioner',
        slug: 'sd-public-utilities-commissioner',
        officeTypeId: 'statewide-executive-other',
        expected2027: '2027-01-05',
      },
      {
        state: 'SC',
        templatePath: 'sc',
        templateKey: 'berkeley-county-supervisor',
        slug: 'sc-berkeley-county-supervisor',
        officeTypeId: 'county-executive',
        expected2027: '2027-01-05',
      },
      {
        state: 'NE',
        templatePath: 'ne',
        templateKey: 'attorney-general',
        slug: 'ne-attorney-general',
        officeTypeId: 'attorney-general',
        expected2027: '2027-01-07',
      },
      {
        state: 'VT',
        templatePath: 'vt',
        templateKey: 'attorney-general',
        slug: 'vt-attorney-general',
        officeTypeId: 'attorney-general',
        expected2027: '2027-01-07',
      },
      {
        state: 'LA',
        templatePath: 'la.yaml',
        templateKey: 'district-attorney-1',
        slug: 'la-louisiana-district-attorney-1st-judicial-district',
        officeTypeId: 'district-attorney',
        expected2027: '2027-01-11',
      },
      {
        state: 'CO',
        templatePath: 'co',
        templateKey: 'cu-regent-at-large',
        slug: 'co-cu-regent-at-large',
        officeTypeId: 'statewide-executive-other',
        expected2027: '2027-01-12',
      },
      {
        state: 'SC',
        templatePath: 'sc',
        templateKey: 'attorney-general',
        slug: 'sc-attorney-general',
        officeTypeId: 'attorney-general',
        expected2027: '2027-01-13',
      },
      {
        state: 'AL',
        templatePath: 'al',
        templateKey: 'supreme-court-chief-justice',
        slug: 'al-supreme-court-chief-justice',
        officeTypeId: 'supreme-court',
        expected2027: '2027-01-18',
      },
      {
        state: 'AL',
        templatePath: 'al',
        templateKey: 'district-attorney-circuit-1',
        slug: 'al-district-attorney-circuit-1',
        officeTypeId: 'district-attorney',
        expected2027: '2027-01-18',
      },
      {
        state: 'MD',
        templatePath: 'md',
        templateKey: 'comptroller',
        slug: 'md-comptroller',
        officeTypeId: 'state-treasurer',
        expected2027: '2027-01-18',
      },
    ];
    const cache = new Map<string, StateTemplate>();
    for (const c of cases) {
      let template = cache.get(c.templatePath);
      if (template === undefined) {
        const fullPath = join(repoRoot(), 'data', 'templates', c.templatePath);
        const text = await readTemplateFile(fullPath);
        template = parseYamlWith(text, fullPath, StateTemplateSchema);
        cache.set(c.templatePath, template);
      }
      const ref = OfficeRefRowSchema.parse({
        slug: c.slug,
        identity: `state:${c.state}|${c.officeTypeId}|tiger:state:00`,
        origin: 's04-expand',
        template_key: c.templateKey,
        office_type_id: c.officeTypeId,
        jurisdiction_key: `state:${c.state}`,
        jurisdiction_kind: 'state',
        district_key: 'tiger:state:00',
        county_geoid: null,
        party: null,
        party_selection: null,
        partisan: true,
        schedule: null,
        track_set: null,
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: 1,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 1,
        population: null,
      });
      const resolved = resolveTermStarts(
        [office(c.slug, { office_type_id: c.officeTypeId, term_years: 4 })],
        [ref],
        template,
      );
      const rule = resolved.get(c.slug);
      expect(rule, `${c.state}:${c.templateKey}`).toBeDefined();
      if (rule === undefined) throw new Error(`missing term_start rule for ${c.slug}`);
      const evaluated = evaluateTermStart(rule, 2026, { electionDate: '2026-11-03' });
      expect(evaluated, `${c.state}:${c.templateKey}`).toEqual({
        kind: 'exact',
        date: c.expected2027,
      });
    }
  });

  it('opens a promoted incumbent old seat strictly on/after Office B start date with county/unit corroboration', async () => {
    const cityA = 'place:9900100';
    const cityB = 'place:9900200';
    const countyA = 'county:99001';
    const councilWard1 = office('zz-alpha-city-council-ward-1', {
      title: 'Alpha City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: cityA,
      seats: 1,
      term_years: 4,
    });
    const mayorA = office('zz-alpha-mayor', {
      title: 'Mayor of Alpha',
      office_type_id: 'mayor',
      jurisdiction_key: cityA,
      seats: 1,
      term_years: 2,
    });
    const councilCityB = office('zz-beta-city-council-ward-1', {
      title: 'Beta City Council Ward 1',
      office_type_id: 'city-council',
      jurisdiction_key: cityB,
      seats: 1,
      term_years: 4,
    });
    const stateHouse = office('zz-state-house-district-8', {
      title: 'ZZ State House District 8',
      office_type_id: 'state-house',
      jurisdiction_key: 'state:ZZ',
      seats: 1,
      term_years: 2,
    });
    const stateSen = office('zz-state-senate-district-4', {
      title: 'ZZ State Senate District 4',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
      seats: 1,
      term_years: 4,
    });
    const stateSenOther = office('zz-state-senate-district-9', {
      title: 'ZZ State Senate District 9',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:ZZ',
      seats: 1,
      term_years: 4,
    });
    const governor = office('zz-governor', {
      title: 'Governor of ZZ',
      office_type_id: 'governor',
      jurisdiction_key: 'state:ZZ',
      seats: 1,
      term_years: 4,
    });
    const jan4Start: TermStartRule = { month: 1, day: 4, nth_weekday: null, year_offset: 1 };
    const makeRef = (
      o: typeof councilWard1,
      origin: 's02-known' | 's04-expand',
      jurisdictionKind: 'state' | 'city',
      countyGeoid: string | null,
    ): OfficeRefRow =>
      OfficeRefRowSchema.parse({
        slug: o.slug,
        identity: `${o.jurisdiction_key}|${o.office_type_id}|${o.slug}`,
        origin,
        template_key: null,
        office_type_id: o.office_type_id,
        jurisdiction_key: o.jurisdiction_key,
        jurisdiction_kind: jurisdictionKind,
        district_key: o.district_key,
        county_geoid: countyGeoid,
        party: null,
        party_selection: null,
        partisan: false,
        schedule: 'general',
        track_set: 'general',
        stagger: [],
        stagger_group: null,
        term_years: o.term_years,
        seats: o.seats,
        body_size: null,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: null,
        term_start: jan4Start,
      });

    const runOn = async (nowIso: string) => {
      const bucket = createMemoryBucket();
      await writeOutput(bucket, 's01-base', {
        jurisdictions: [
          jurisdiction(countyA, { kind: 'county', name: 'Alpha County', state: STATE }),
          jurisdiction(cityA, {
            kind: 'city',
            name: 'Alpha',
            state: STATE,
            parent_key: countyA,
          }),
          jurisdiction(cityB, {
            kind: 'city',
            name: 'Beta',
            state: STATE,
            parent_key: countyA,
          }),
        ],
      });
      const repPerson = person('openstates:ocd-person/zz-rep-8', {
        name: 'Morgan Reyes',
        first_name: 'Morgan',
        last_name: 'Reyes',
        party: 'democratic',
      });
      const senPerson = person('openstates:ocd-person/zz-sen-9', {
        name: 'Devon Brooks',
        first_name: 'Devon',
        last_name: 'Brooks',
        party: 'republican',
      });
      await writeOutput(bucket, 's02-known', {
        offices: [stateHouse, stateSen, stateSenOther, governor],
        [OFFICE_REFS_FILE]: [
          makeRef(stateHouse, 's02-known', 'state', null),
          makeRef(stateSen, 's02-known', 'state', null),
          makeRef(stateSenOther, 's02-known', 'state', null),
          makeRef(governor, 's02-known', 'state', null),
        ],
        people: [repPerson, senPerson],
        officeholders: [
          holder(stateHouse.slug, repPerson.source_key, {
            since: '2025-01-06',
            term_end: '2029-01-01',
          }),
          holder(stateSenOther.slug, senPerson.source_key, {
            since: '2025-01-06',
            term_end: '2029-01-01',
          }),
        ],
        elections: [election(stateSen.slug, '2026-11-03'), election(governor.slug, '2026-11-03')],
      });
      await writeOutput(bucket, 's04-expand', {
        offices: [councilWard1, mayorA, councilCityB],
        [OFFICE_REFS_FILE]: [
          makeRef(councilWard1, 's04-expand', 'city', '99001'),
          makeRef(mayorA, 's04-expand', 'city', '99001'),
          makeRef(councilCityB, 's04-expand', 'city', '99001'),
        ],
        elections: [election(mayorA.slug, '2026-11-03')],
      });
      await writeOutput(bucket, 's07-results', {
        results: [
          result(councilWard1.slug, '2024-11-05', {
            candidates: [{ name: 'Avery Morales', party: null, votes: 900, winner: true }],
          }),
          result(councilCityB.slug, '2024-11-05', {
            candidates: [{ name: 'Avery Morales', party: null, votes: 850, winner: true }],
          }),
          result(mayorA.slug, '2026-11-03', {
            candidates: [{ name: 'Avery Morales', party: null, votes: 1400, winner: true }],
          }),
          result(stateSen.slug, '2026-11-03', {
            candidates: [
              { name: 'Morgan Reyes', party: 'democratic', votes: 42_000, winner: true },
            ],
          }),
          result(governor.slug, '2026-11-03', {
            candidates: [
              { name: 'Devon Brooks', party: 'republican', votes: 500_000, winner: true },
            ],
          }),
        ],
      });
      const ctx = filingsRunContext({ bucket, now: nowIso });
      expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
      return {
        officeholders: await rows(bucket, 'officeholders', BOfficeholderSchema),
        elects: await rows(bucket, 'elects', ElectRowSchema),
        facts: await rows(bucket, 'facts', DerivedFactSchema),
        promotedReview: await rows(bucket, 'promoted_review', PromotedReviewRowSchema),
        stageCounts: await counts(bucket),
      };
    };

    // Before Jan 4 start date: both Alpha councilor and State Rep remain seated in old seats.
    const beforeStart = await runOn('2027-01-03T12:00:00.000Z');
    expect(beforeStart.officeholders.map((h) => h.office_key).sort()).toEqual([
      councilWard1.slug,
      councilCityB.slug,
    ]);
    expect(beforeStart.facts.filter((f) => f.field === 'until')).toEqual([]);
    expect(beforeStart.elects.map((e) => e.office_key).sort()).toEqual([
      mayorA.slug,
      governor.slug,
      stateSen.slug,
    ]);
    expect(beforeStart.stageCounts['promoted_pending_start']).toBe(2);
    expect(beforeStart.stageCounts['promoted_review_needed']).toBe(1);

    // On Jan 4 start date: Alpha Ward 1 opens (no derived holder), Beta namesake stays seated,
    // Alpha Mayor, State Senate, and Governor seat; sourced State House gets `until = '2027-01-04'`,
    // while unverified State Senate -> Governor in ZZ keeps both seats and writes to promoted_review.
    const onStart = await runOn('2027-01-04T12:00:00.000Z');
    expect(onStart.officeholders.map((h) => h.office_key).sort()).toEqual([
      mayorA.slug,
      councilCityB.slug,
      governor.slug,
      stateSen.slug,
    ]);
    const untilFacts = onStart.facts.filter((f) => f.field === 'until');
    expect(untilFacts).toHaveLength(1);
    expect(untilFacts[0]).toMatchObject({
      table: 'officeholders',
      key: `${stateHouse.slug}|openstates:ocd-person/zz-rep-8|`,
      field: 'until',
      value: '2027-01-04',
      origin: 's10-derive',
      meta: {
        rule_citation: expect.stringContaining('same legislature'),
        quote: expect.stringContaining('ZZ State Senate District 4'),
      },
    });
    expect(onStart.promotedReview).toEqual([
      expect.objectContaining({
        old_office_key: stateSenOther.slug,
        new_office_key: governor.slug,
        person_name: 'Devon Brooks',
        reason: 'unverified_pair_review',
      }),
    ]);
    expect(onStart.stageCounts['promoted_old_seat_opened']).toBe(2);
    expect(onStart.stageCounts['promoted_review_needed']).toBe(1);
  });
});
