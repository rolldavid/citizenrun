import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import {
  EXECUTIVE_FULL_VERSION,
  GOVERNOR_1,
  GOVERNOR_2,
  GOVERNOR_NC_OFFICE,
  MAYOR_DURHAM,
  MAYOR_DURHAM_OFFICE,
  PRESIDENT_1,
  PRESIDENT_2,
  PRESIDENT_OFFICE,
  SHERIFF_COLLIER_OFFICE,
  SHERIFF_DURHAM_OFFICE,
  SHERIFF_LAFOURCHE,
  SHERIFF_LAFOURCHE_OFFICE,
  VICE_PRESIDENT_OFFICE,
  executiveFullRows,
  fixtureHolderIndex,
  publishExecutiveFullBundle,
} from './__fixtures__/executive/full/zz-full.ts';
import {
  ExecutiveDraftError,
  HolderJurisdictionRowSchema,
  HolderOfficeRowSchema,
  HolderOfficeholderRowSchema,
  HolderPersonRowSchema,
  FullBundleMissingError,
  buildExecutiveOutput,
  buildHolderIndex,
  cutAtSpace,
  findOffices,
  loadHolderIndex,
  mergeExecutiveOutputs,
  placeKey,
  resolveHolder,
} from './executive-holders.ts';
import type { ExecutiveDraft } from './executive-types.ts';
import { TEST_ENV } from './own-words.fixtures.ts';

const index = fixtureHolderIndex();
const CHECKED_AT = '2026-12-13T06:00:00.000Z';

function draft(over: Partial<ExecutiveDraft> = {}): ExecutiveDraft {
  return {
    scope: 'US',
    kind: 'executive_order',
    ref: '14001',
    officeKey: PRESIDENT_OFFICE,
    namedActor: null,
    measureKey: null,
    identifier: 'E.O. 14001',
    title: 'A fixture order',
    date: '2023-06-01',
    actionText: 'Executive Order 14001',
    number: '14001',
    agreementModel: null,
    sourceUrl: 'https://www.federalregister.example.test/d/2023-00001',
    documentUrl: null,
    ...over,
  };
}

describe('the holder rule (R1)', () => {
  it('gives the holder on a date inside a term', () => {
    expect(resolveHolder(index, PRESIDENT_OFFICE, '2023-06-01', null)).toEqual({
      personKey: PRESIDENT_1,
      basis: 'term_dates',
      conflict: null,
      reason: 'resolved',
    });
    expect(resolveHolder(index, GOVERNOR_NC_OFFICE, '2025-03-01', null).personKey).toBe(GOVERNOR_2);
    expect(resolveHolder(index, SHERIFF_LAFOURCHE_OFFICE, '2024-01-01', null).personKey).toBe(
      SHERIFF_LAFOURCHE,
    );
  });

  it('gives the incoming holder only on an inauguration day when the rows do not overlap', () => {
    // The outgoing row ends 2025-01-19 and the incoming one starts 2025-01-20.
    expect(resolveHolder(index, PRESIDENT_OFFICE, '2025-01-20', null)).toEqual({
      personKey: PRESIDENT_2,
      basis: 'term_dates',
      conflict: null,
      reason: 'resolved',
    });
    expect(resolveHolder(index, PRESIDENT_OFFICE, '2025-01-19', null).personKey).toBe(PRESIDENT_1);
  });

  it('gives several_rows on an inauguration day when the rows overlap', () => {
    // Both Vice President rows hold 2025-01-20; the dates are never adjusted to break the tie.
    expect(resolveHolder(index, VICE_PRESIDENT_OFFICE, '2025-01-20', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'several_rows',
    });
  });

  it('gives no_row in a vacancy gap and for an office with no row', () => {
    expect(resolveHolder(index, GOVERNOR_NC_OFFICE, '2024-12-25', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'no_row',
    });
    expect(resolveHolder(index, GOVERNOR_NC_OFFICE, '2024-12-20', null).personKey).toBe(GOVERNOR_1);
    expect(resolveHolder(index, 'no-such-office', '2024-12-25', null).reason).toBe('no_row');
  });

  it('gives since_unknown for a row with a null since', () => {
    expect(resolveHolder(index, SHERIFF_COLLIER_OFFICE, '2024-05-01', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'since_unknown',
    });
  });

  it('treats a person whose two rows meet on a day as one holder', () => {
    const terms = buildHolderIndex({
      fullVersion: EXECUTIVE_FULL_VERSION,
      people: [{ source_key: 'bioguide:Z910009', name: 'Jory Fixture' }],
      officeholders: [
        {
          office_key: 'governor-of-north-carolina',
          person_key: 'bioguide:Z910009',
          since: '2017-01-01',
          until: '2021-01-09',
        },
        {
          office_key: 'governor-of-north-carolina',
          person_key: 'bioguide:Z910009',
          since: '2021-01-09',
          until: null,
        },
      ],
      offices: [],
      jurisdictions: [],
    });
    expect(resolveHolder(terms, GOVERNOR_NC_OFFICE, '2021-01-09', null).personKey).toBe(
      'bioguide:Z910009',
    );
  });

  it('gives term_dates_and_source when a named actor matches the holder by name key', () => {
    for (const named of ['Alden Q. Fixture', 'Alden Fixture', 'ALDEN Q. FIXTURE JR.']) {
      expect(resolveHolder(index, PRESIDENT_OFFICE, '2023-06-01', named)).toEqual({
        personKey: PRESIDENT_1,
        basis: 'term_dates_and_source',
        conflict: null,
        reason: 'resolved',
      });
    }
  });

  it('gives named_differs, no person and a conflict when the named actor differs', () => {
    expect(resolveHolder(index, PRESIDENT_OFFICE, '2023-06-01', 'Briar T. Fixture')).toEqual({
      personKey: null,
      basis: null,
      conflict: { named: 'Briar T. Fixture', byDates: 'Alden Q. Fixture Jr.' },
      reason: 'named_differs',
    });
  });

  it('never links by a name when the dates place no one person', () => {
    // One of the overlapping holders: no conflict, and still no person.
    expect(resolveHolder(index, VICE_PRESIDENT_OFFICE, '2025-01-20', 'Dale Fixture')).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'several_rows',
    });
    // A name in a vacancy gap: kept as a conflict with no holder by the dates.
    expect(resolveHolder(index, GOVERNOR_NC_OFFICE, '2024-12-25', 'Fern Fixture')).toEqual({
      personKey: null,
      basis: null,
      conflict: { named: 'Fern Fixture', byDates: null },
      reason: 'no_row',
    });
  });
});

describe('findOffices', () => {
  it('finds an office by type, state and the place name with or without its kind word', () => {
    expect(findOffices(index, { officeTypeId: 'us-president', state: 'US' })).toEqual([
      PRESIDENT_OFFICE,
    ]);
    expect(findOffices(index, { officeTypeId: 'governor', state: 'NC' })).toEqual([
      GOVERNOR_NC_OFFICE,
    ]);
    for (const name of ['Collier', 'Collier County', 'collier county']) {
      expect(
        findOffices(index, { officeTypeId: 'sheriff', state: 'FL', jurisdictionName: name }),
      ).toEqual([SHERIFF_COLLIER_OFFICE]);
    }
    expect(
      findOffices(index, { officeTypeId: 'sheriff', state: 'LA', jurisdictionName: 'Lafourche' }),
    ).toEqual([SHERIFF_LAFOURCHE_OFFICE]);
    expect(
      findOffices(index, { officeTypeId: 'sheriff', state: 'NC', jurisdictionName: 'Durham' }),
    ).toEqual([SHERIFF_DURHAM_OFFICE]);
    expect(
      findOffices(index, {
        officeTypeId: 'mayor',
        state: 'NC',
        jurisdictionName: 'City of Durham',
        jurisdictionKinds: ['city'],
      }),
    ).toEqual([MAYOR_DURHAM_OFFICE]);
    expect(resolveHolder(index, MAYOR_DURHAM_OFFICE, '2024-01-01', null).personKey).toBe(
      MAYOR_DURHAM,
    );
  });

  it('finds nothing in another state, of another type or of another place', () => {
    expect(
      findOffices(index, { officeTypeId: 'sheriff', state: 'NC', jurisdictionName: 'Collier' }),
    ).toEqual([]);
    expect(
      findOffices(index, { officeTypeId: 'mayor', state: 'FL', jurisdictionName: 'Collier' }),
    ).toEqual([]);
    expect(
      findOffices(index, {
        officeTypeId: 'mayor',
        state: 'NC',
        jurisdictionName: 'Durham',
        jurisdictionKinds: ['county'],
      }),
    ).toEqual([]);
    expect(
      findOffices(index, { officeTypeId: 'sheriff', state: 'FL', jurisdictionName: '' }),
    ).toEqual([]);
  });

  it('place keys drop the kind word only', () => {
    expect(placeKey('Lafourche Parish')).toBe('lafourche');
    expect(placeKey('Durham city')).toBe('durham');
    expect(placeKey('County')).toBe('county');
  });
});

describe('loadHolderIndex', () => {
  function context() {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: { ...TEST_ENV, PIPELINE_RUN_ID: 'executive-test' },
      now: new Date(CHECKED_AT),
      bucket,
      fetcher: NO_FETCHER,
      log: captureLogger().log,
    });
    return { bucket, ctx };
  }

  it('reads the newest published full bundle', async () => {
    const { bucket, ctx } = context();
    await publishExecutiveFullBundle(bucket);
    const loaded = await loadHolderIndex(ctx);
    expect(loaded).toEqual({ ...index, publishedAt: '2026-12-01T02:10:00.000Z' });
    expect(loaded.fullVersion).toBe(EXECUTIVE_FULL_VERSION);
  });

  it('throws FullBundleMissingError with no pointer', async () => {
    const { ctx } = context();
    await expect(loadHolderIndex(ctx)).rejects.toBeInstanceOf(FullBundleMissingError);
  });

  it('refuses a file that differs from its manifest entry', async () => {
    const { bucket, ctx } = context();
    await publishExecutiveFullBundle(bucket);
    await bucket.putBytes(
      `bundles/${EXECUTIVE_FULL_VERSION}/officeholders.ndjson.gz`,
      new Uint8Array([1, 2, 3]),
      'application/gzip',
    );
    await expect(loadHolderIndex(ctx)).rejects.toThrow(/differs from its manifest entry/);
  });
});

describe('buildExecutiveOutput', () => {
  it('gives rows sorted by key with their holders, the conflicts queue and the counts', () => {
    const output = buildExecutiveOutput(index, {
      scope: 'US',
      checkedAt: CHECKED_AT,
      dropped: { unknown_president_action: 2 },
      drafts: [
        draft({ ref: '14003', date: '2023-06-01', namedActor: 'Briar T. Fixture' }),
        draft({ ref: '14002', date: '2023-06-01', namedActor: 'Alden Q. Fixture' }),
        draft({
          kind: 'bill_signed',
          ref: 'congress:118:hr:9001',
          measureKey: 'congress:118:hr:9001',
          identifier: 'H.R. 9001',
          number: null,
          date: '2025-01-20',
          actionText: 'Signed by President.',
        }),
        draft({ ref: '14002' }), // a second draft with a key already written
        draft({ ref: 'bad ref' }), // no valid key
        draft({ kind: 'bill_vetoed', ref: 'congress:118:hr:9002', measureKey: null }), // no measure key
      ],
    });
    expect(output.rows.map((row) => row.key)).toEqual([
      'exec:US:bill_signed:congress:118:hr:9001',
      'exec:US:executive_order:14002',
      'exec:US:executive_order:14003',
    ]);
    const [signed, agreed, differs] = output.rows;
    expect(signed).toMatchObject({
      person_key: PRESIDENT_2,
      holder_basis: 'term_dates',
      holder_conflict: false,
      measure_key: 'congress:118:hr:9001',
      checked_at: CHECKED_AT,
    });
    expect(agreed).toMatchObject({
      person_key: PRESIDENT_1,
      holder_basis: 'term_dates_and_source',
      holder_conflict: false,
    });
    expect(differs).toMatchObject({ person_key: null, holder_basis: null, holder_conflict: true });
    expect(output.queues.holderConflicts).toEqual([
      {
        key: 'exec:US:executive_order:14003',
        kind: 'executive_order',
        office_key: PRESIDENT_OFFICE,
        action_date: '2023-06-01',
        named: 'Briar T. Fixture',
        by_dates: 'Alden Q. Fixture Jr.',
        by_dates_person_key: PRESIDENT_1,
      },
    ]);
    expect(output.report).toEqual({
      scope: 'US',
      rows: 3,
      by_kind: {
        bill_signed: 1,
        bill_vetoed: 0,
        bill_line_item_veto: 0,
        bill_pocket_veto: 0,
        bill_became_law_unsigned: 0,
        veto_overridden: 0,
        executive_order: 2,
        tie_breaking_vote: 0,
        agreement_287g: 0,
        matter_vetoed: 0,
      },
      holder: { resolved: 2, no_row: 0, several_rows: 0, since_unknown: 0, named_differs: 1 },
      single_source: 1,
      source_agreed: 1,
      holder_conflicts: 1,
      agencies_unmatched: 0,
      dropped: { duplicate_key: 1, invalid_row: 2, unknown_president_action: 2 },
    });
  });

  it('cuts a long title as T-measures does and keeps the source words otherwise', () => {
    const long = `${'word '.repeat(500)}end`;
    const output = buildExecutiveOutput(index, {
      scope: 'US',
      checkedAt: CHECKED_AT,
      drafts: [draft({ title: long, actionText: 'Executive\nOrder 14001' })],
    });
    const row = output.rows[0];
    expect(Array.from(row?.title ?? '').length).toBeLessThanOrEqual(2000);
    expect(row?.title.endsWith('word…')).toBe(true);
    expect(row?.action_text).toBe('Executive Order 14001');
    expect(cutAtSpace('short', 10)).toBe('short');
    expect(cutAtSpace('aaaa bbbb cccc', 10)).toBe('aaaa…');
  });

  it('refuses a draft of another scope', () => {
    expect(() =>
      buildExecutiveOutput(index, {
        scope: 'NC',
        checkedAt: CHECKED_AT,
        drafts: [draft()],
      }),
    ).toThrow(ExecutiveDraftError);
  });

  it('merges the outputs of one scope and refuses a key two outputs share', () => {
    const governors = buildExecutiveOutput(index, {
      scope: 'NC',
      checkedAt: CHECKED_AT,
      drafts: [
        draft({
          scope: 'NC',
          kind: 'bill_vetoed',
          ref: 'openstates:ocd-bill/00000000-0000-4000-8000-000000000201',
          measureKey: 'openstates:ocd-bill/00000000-0000-4000-8000-000000000201',
          officeKey: GOVERNOR_NC_OFFICE,
          date: '2024-12-25',
          number: null,
        }),
      ],
    });
    const sheriffs = buildExecutiveOutput(index, {
      scope: 'NC',
      checkedAt: CHECKED_AT,
      agenciesUnmatched: [{ state: 'NC', agency: 'Fixture County Sheriff', reason: 'no_office' }],
      dropped: { 'agency_type:police': 3 },
      drafts: [
        draft({
          scope: 'NC',
          kind: 'agreement_287g',
          ref: `${SHERIFF_DURHAM_OFFICE}@2024-02-01`,
          officeKey: SHERIFF_DURHAM_OFFICE,
          agreementModel: 'task_force',
          date: '2024-02-01',
          number: null,
          identifier: null,
        }),
      ],
    });
    const merged = mergeExecutiveOutputs('NC', [sheriffs, governors]);
    expect(merged.rows.map((row) => row.kind)).toEqual(['agreement_287g', 'bill_vetoed']);
    expect(merged.queues.agenciesUnmatched).toHaveLength(1);
    expect(merged.report.holder).toEqual({
      resolved: 0,
      no_row: 2,
      several_rows: 0,
      since_unknown: 0,
      named_differs: 0,
    });
    expect(merged.report.single_source).toBe(2);
    expect(merged.report.agencies_unmatched).toBe(1);
    expect(merged.report.dropped).toEqual({ 'agency_type:police': 3 });
    expect(() => mergeExecutiveOutputs('NC', [governors, governors])).toThrow(ExecutiveDraftError);
    expect(() => mergeExecutiveOutputs('US', [governors])).toThrow(ExecutiveDraftError);
  });
});

describe('past holders since 2017', () => {
  // The fixture bundle with a past President's term added as the past-holder rows give it: one row
  // per term, with its `until`. No row covers the days before 2017-01-20.
  const PRESIDENT_0 = 'bioguide:Z910010';
  const withPast = buildHolderIndex({
    fullVersion: EXECUTIVE_FULL_VERSION,
    people: [
      ...executiveFullRows('people'),
      {
        source_key: PRESIDENT_0,
        name: 'Ezra L. Fixture',
        first_name: 'Ezra',
        last_name: 'Fixture',
      },
    ].map((row) => HolderPersonRowSchema.parse(row)),
    officeholders: [
      ...executiveFullRows('officeholders'),
      {
        source_key: `${PRESIDENT_OFFICE}|${PRESIDENT_0}|`,
        office_key: PRESIDENT_OFFICE,
        person_key: PRESIDENT_0,
        since: '2017-01-20',
        until: '2021-01-20',
      },
    ].map((row) => HolderOfficeholderRowSchema.parse(row)),
    offices: executiveFullRows('offices').map((row) => HolderOfficeRowSchema.parse(row)),
    jurisdictions: executiveFullRows('jurisdictions').map((row) =>
      HolderJurisdictionRowSchema.parse(row),
    ),
  });

  it('attributes an order of 2017 to the past President and one of 2025 to the current one', () => {
    const output = buildExecutiveOutput(withPast, {
      scope: 'US',
      checkedAt: CHECKED_AT,
      drafts: [
        draft({ ref: '13780', date: '2017-03-01', namedActor: 'Ezra L. Fixture' }),
        draft({ ref: '14001', date: '2023-06-01', namedActor: 'Alden Q. Fixture Jr.' }),
        draft({ ref: '14200', date: '2025-02-01', namedActor: 'Briar T. Fixture' }),
      ],
    });
    const byRef = new Map(output.rows.map((row) => [row.key.split(':').at(-1), row]));
    expect(byRef.get('13780')).toMatchObject({
      action_date: '2017-03-01',
      person_key: PRESIDENT_0,
      holder_basis: 'term_dates_and_source',
      holder_conflict: false,
    });
    expect(byRef.get('14001')?.person_key).toBe(PRESIDENT_1);
    expect(byRef.get('14200')).toMatchObject({
      action_date: '2025-02-01',
      person_key: PRESIDENT_2,
      holder_basis: 'term_dates_and_source',
    });
    expect(output.report.holder).toMatchObject({ resolved: 3, no_row: 0 });
    expect(output.queues.holderConflicts).toEqual([]);
    // Without the past row the 2017 order has no holder: the dates alone decide.
    expect(resolveHolder(index, PRESIDENT_OFFICE, '2017-03-01', null).reason).toBe('no_row');
  });

  it('leaves an act before every holder row with no person', () => {
    expect(resolveHolder(withPast, PRESIDENT_OFFICE, '2017-01-10', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'no_row',
    });
    // The source's name of a President with no row is kept as a conflict and links no one.
    const output = buildExecutiveOutput(withPast, {
      scope: 'US',
      checkedAt: CHECKED_AT,
      drafts: [draft({ ref: '13764', date: '2017-01-10', namedActor: 'Jun Fixture' })],
    });
    expect(output.rows[0]).toMatchObject({ person_key: null, holder_basis: null });
    expect(output.report.holder.no_row).toBe(1);
    expect(output.queues.holderConflicts).toMatchObject([
      { named: 'Jun Fixture', by_dates: null, by_dates_person_key: null },
    ]);
  });

  it('keeps leaving governor attribution across Jan 1 and Jan 4 handovers and leaves handover-day acts empty', () => {
    const miLeaving = 'openstates:ocd-person/9b425a88-36ae-439c-b2f9-8da167b9ff27';
    const miIncoming = 'openstates:ocd-person/00000000-0000-4000-8000-000000009001';
    const caLeaving = 'openstates:ocd-person/19e0dbe3-0e2d-4dec-b5dd-c34618cdc2c3';
    const caIncoming = 'openstates:ocd-person/00000000-0000-4000-8000-000000009002';
    const handoverIndex = buildHolderIndex({
      fullVersion: '2027-01-05',
      people: [
        { source_key: miLeaving, name: 'Fixture Outgoing Michigan' },
        { source_key: miIncoming, name: 'Fixture Incoming Michigan' },
        { source_key: caLeaving, name: 'Fixture Outgoing California' },
        { source_key: caIncoming, name: 'Fixture Incoming California' },
      ].map((row) => HolderPersonRowSchema.parse(row)),
      officeholders: [
        {
          office_key: 'mi-governor',
          person_key: miLeaving,
          since: '2019-01-01',
          until: '2027-01-01',
        },
        { office_key: 'mi-governor', person_key: miIncoming, since: '2027-01-01', until: null },
        {
          office_key: 'ca-governor',
          person_key: caLeaving,
          since: '2019-01-07',
          until: '2027-01-04',
        },
        { office_key: 'ca-governor', person_key: caIncoming, since: '2027-01-04', until: null },
      ].map((row) => HolderOfficeholderRowSchema.parse(row)),
      offices: [
        { source_key: 'mi-governor', office_type_id: 'governor', jurisdiction_key: 'state:MI' },
        { source_key: 'ca-governor', office_type_id: 'governor', jurisdiction_key: 'state:CA' },
      ].map((row) => HolderOfficeRowSchema.parse(row)),
      jurisdictions: [
        { source_key: 'state:MI', kind: 'state', name: 'Michigan', state: 'MI' },
        { source_key: 'state:CA', kind: 'state', name: 'California', state: 'CA' },
      ].map((row) => HolderJurisdictionRowSchema.parse(row)),
    });

    // Michigan Jan 1 handover
    expect(resolveHolder(handoverIndex, 'mi-governor', '2026-12-31', null).personKey).toBe(
      miLeaving,
    );
    expect(resolveHolder(handoverIndex, 'mi-governor', '2027-01-01', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'several_rows',
    });
    expect(resolveHolder(handoverIndex, 'mi-governor', '2027-01-02', null).personKey).toBe(
      miIncoming,
    );

    // California Jan 4 handover
    expect(resolveHolder(handoverIndex, 'ca-governor', '2027-01-03', null).personKey).toBe(
      caLeaving,
    );
    expect(resolveHolder(handoverIndex, 'ca-governor', '2027-01-04', null)).toEqual({
      personKey: null,
      basis: null,
      conflict: null,
      reason: 'several_rows',
    });
    expect(resolveHolder(handoverIndex, 'ca-governor', '2027-01-05', null).personKey).toBe(
      caIncoming,
    );
  });
});
