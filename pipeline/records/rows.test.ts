import { BMeasureSponsorSchema, BMemberVoteSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  harness,
  clientInput,
  fromReplies,
  seattleReplies,
} from './__fixtures__/local/zz-local.ts';
import { runClientHead } from './local-client.ts';
import {
  DIVISION_TEXTS_MAX,
  LocalBodyStatusRowSchema,
  LocalSourceItemRowSchema,
  LocalSourceMatterRowSchema,
  LocalSourceVoteRowSchema,
  PersonMatchProposalRowSchema,
  RECORDS_INGEST_FILES,
  RecordsMemberServiceRowSchema,
  SelectionRowSchema,
  localMeasureKey,
  localRollCallKey,
  localVersionKey,
  RECORDS_INGEST_ROW_SCHEMAS,
  RecordsIngestReportSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';

const HEX = 'a'.repeat(64);

const ROLL_CALL = {
  source_key: 'house:119:1:17',
  body_key: 'us-house',
  session: '119-1',
  roll_number: '17',
  vote_date: '2025-01-16',
  motion_text: 'On Passage: fixture description',
  question: 'On Passage',
  procedure: [],
  measure_key: 'congress:119:hr:23',
  measure_type: 'bill',
  measure_title: 'A fixture title',
  yes_count: 243,
  no_count: 140,
  present_count: 0,
  not_voting_count: 50,
  party_tallies: [
    { party: 'democratic', yes: 45, no: 140, other: 20 },
    { party: 'republican', yes: 198, no: 0, other: 30 },
  ],
  tally_only: false,
  result: 'Passed',
  passed: true,
  source_url: 'https://voteview.com/rollcall/RH1190017',
  cross_check: 'clerk',
  checked_at: '2026-12-08T12:00:00.000Z',
  kind: 'passage',
  yes_relation: 'for_measure',
  fast_track_statute: null,
  rule_id: 'house-passage',
  contest: 'contested',
  version_key: 'congress:119:hr:23@eh',
  not_counted_reason: null,
};

const VERSION = {
  source_key: 'openstates:ocd-bill/00000000-0000-4000-8000-000000000001@t0123456789ab',
  measure_key: 'openstates:ocd-bill/00000000-0000-4000-8000-000000000001',
  version_code: 't0123456789ab',
  version_date: '2023-04-20',
  dated_versions: [
    { date: '2023-02-01', note: 'Introduced' },
    { date: '2023-04-20', note: 'Enrolled' },
  ],
  source_url: 'https://www.ncleg.gov/fixture.pdf',
  raw_sha256: null,
  full_text_sha256: HEX,
  full_text_chars: 1200,
  text_basis: null,
  text_sha256: null,
  text_chars: null,
  division_text_sha256: [],
  units_from_summary: false,
  code_half: null,
};

const MAP_ROW = {
  roll_call_key: 'house:119:1:17',
  measure_key: 'congress:119:hr:23',
  version_key: 'congress:119:hr:23@eh',
  text_basis: 'whole',
  text_sha256: HEX,
  division_text_sha256: [],
  full_text_sha256: HEX,
  raw_sha256: HEX,
  reason: null,
};

const REPORT = {
  stage: 's13-records-congress',
  scope: 'US',
  run_id: 'local-fixture',
  transport: 'fetch',
  counts: { roll_calls: 10 },
  rates: { link_rate: 0.98 },
  source_hosts: ['voteview.com', 'clerk.house.gov'],
  fallbacks: [],
  senate_lis: null,
};

function roundTrips(schema: { parse(value: unknown): unknown }, row: unknown): void {
  expect(JSON.stringify(schema.parse(row))).toBe(JSON.stringify(row));
}

describe('the ingest rows', () => {
  it('roll call row round-trips', () => {
    roundTrips(RecordsRollCallRowSchema, ROLL_CALL);
  });

  it('measure row carries optional latest action, passage, introduction, committees, and laws verbatim', () => {
    const base = {
      source_key: 'congress:119:hr:6500',
      scope: 'US',
      body_key: 'us-house',
      session: '119',
      identifier: 'H.R. 6500',
      measure_type: 'bill',
      title: 'Fixture Bill',
      source_url: 'https://www.congress.gov/bill/119th-congress/house-bill/6500',
      policy_area: 'Economics and Public Finance',
      subjects: ['Trade'],
      summary_source: null,
      summary_sha256: null,
      checked_at: '2026-12-08T12:00:00.000Z',
    };
    roundTrips(RecordsMeasureRowSchema, base);
    roundTrips(RecordsMeasureRowSchema, {
      ...base,
      latest_action_description: 'Became Public Law No: 119-103.',
      latest_action_date: '2026-09-02',
      latest_passage_date: '2026-08-08',
      introduced_date: '2025-12-09',
      committees: ['Ways and Means Committee'],
      laws: ['Public Law 119-103'],
    });
  });

  it('rejects an unknown key', () => {
    expect(RecordsRollCallRowSchema.safeParse({ ...ROLL_CALL, voter_name: 'x' }).success).toBe(
      false,
    );
  });

  it('rejects a contest that is not one of the three', () => {
    expect(RecordsRollCallRowSchema.safeParse({ ...ROLL_CALL, contest: 'close' }).success).toBe(
      false,
    );
  });

  it('tally_only is required', () => {
    const tallyOnly = { ...ROLL_CALL, tally_only: true, party_tallies: null };
    roundTrips(RecordsRollCallRowSchema, tallyOnly);
    const without: Record<string, unknown> = { ...tallyOnly };
    delete without['tally_only'];
    expect(RecordsRollCallRowSchema.safeParse(without).success).toBe(false);
  });

  it('procedure is a list of values', () => {
    for (const procedure of [
      [],
      ['Providing for consideration of the bill (H.R. 1) to provide for reconciliation'],
      ['passage', 'committee-passage'],
    ]) {
      roundTrips(RecordsRollCallRowSchema, { ...ROLL_CALL, procedure });
    }
    for (const procedure of [null, 'passage,committee-passage', ['']]) {
      expect(RecordsRollCallRowSchema.safeParse({ ...ROLL_CALL, procedure }).success).toBe(false);
    }
  });

  it('checks keys with the record-key parsers', () => {
    expect(
      RecordsRollCallRowSchema.safeParse({ ...ROLL_CALL, source_key: 'house:119:9:17' }).success,
    ).toBe(false);
    expect(
      RecordsRollCallRowSchema.safeParse({ ...ROLL_CALL, body_key: 'zz-chamber' }).success,
    ).toBe(false);
  });

  it('version map reason and version key', () => {
    const changed = { ...MAP_ROW, reason: 'text_changed' };
    expect(VersionMapRowSchema.safeParse(changed).success).toBe(true);
    expect(VersionMapRowSchema.safeParse({ ...changed, version_key: null }).success).toBe(false);
    for (const reason of ['no_version', 'awaiting_text']) {
      expect(VersionMapRowSchema.safeParse({ ...MAP_ROW, reason }).success).toBe(false);
      expect(VersionMapRowSchema.safeParse({ ...MAP_ROW, reason, version_key: null }).success).toBe(
        true,
      );
    }
    expect(VersionMapRowSchema.safeParse({ ...MAP_ROW, reason: null }).success).toBe(true);
    expect(
      VersionMapRowSchema.safeParse({ ...MAP_ROW, reason: null, version_key: null }).success,
    ).toBe(true);
  });

  it('member vote row is BMemberVoteSchema', () => {
    expect(RecordsMemberVoteRowSchema).toBe(BMemberVoteSchema);
    expect(RecordsSponsorRowSchema).toBe(BMeasureSponsorSchema);
    expect(RECORDS_INGEST_ROW_SCHEMAS.member_votes).toBe(BMemberVoteSchema);
    expect(RECORDS_INGEST_ROW_SCHEMAS.measure_sponsors).toBe(BMeasureSponsorSchema);
  });

  it('report holds no free text', () => {
    roundTrips(RecordsIngestReportSchema, REPORT);
    expect(RecordsIngestReportSchema.safeParse({ ...REPORT, notes: 'free text' }).success).toBe(
      false,
    );
    expect(
      RecordsIngestReportSchema.safeParse({ ...REPORT, source_hosts: ['voteview.com/rollcall'] })
        .success,
    ).toBe(false);
  });

  it('version row carries dated versions', () => {
    roundTrips(RecordsVersionRowSchema, VERSION);
    roundTrips(RecordsVersionRowSchema, {
      ...VERSION,
      source_key: 'congress:119:hr:23@ih',
      measure_key: 'congress:119:hr:23',
      version_code: 'ih',
      dated_versions: [],
    });
    expect(
      RecordsVersionRowSchema.safeParse({
        ...VERSION,
        dated_versions: [{ date: '2023-04', note: null }],
      }).success,
    ).toBe(false);
    const many = Array.from({ length: 101 }, () => ({ date: '2023-02-01', note: null }));
    expect(RecordsVersionRowSchema.safeParse({ ...VERSION, dated_versions: many }).success).toBe(
      false,
    );
    expect(
      RecordsVersionRowSchema.safeParse({
        ...VERSION,
        dated_versions: [{ date: '2023-02-01', note: 'x'.repeat(201) }],
      }).success,
    ).toBe(false);
  });

  it('a version and its map entry keep every division hash up to the bound, and refuse one more', () => {
    // Made-up hashes, one per division: 42 is the largest bill read (A to MM with three quoted
    // division headings), well past the old bound of 40.
    const hashes = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        createHash('sha256')
          .update(`division ${String(i)}`)
          .digest('hex'),
      );
    const version = {
      ...VERSION,
      source_key: 'congress:117:hr:9999@enr',
      measure_key: 'congress:117:hr:9999',
      version_code: 'enr',
      dated_versions: [],
      text_basis: 'capped',
      text_sha256: HEX,
      text_chars: 4_000_000,
    };
    for (const n of [42, DIVISION_TEXTS_MAX]) {
      roundTrips(RecordsVersionRowSchema, { ...version, division_text_sha256: hashes(n) });
      roundTrips(VersionMapRowSchema, { ...MAP_ROW, division_text_sha256: hashes(n) });
    }
    const over = hashes(DIVISION_TEXTS_MAX + 1);
    expect(
      RecordsVersionRowSchema.safeParse({ ...version, division_text_sha256: over }).success,
    ).toBe(false);
    expect(VersionMapRowSchema.safeParse({ ...MAP_ROW, division_text_sha256: over }).success).toBe(
      false,
    );
  });

  it("report's Senate block", () => {
    const ok = {
      ...REPORT,
      senate_lis: {
        status: 'ok',
        http_status: 200,
        roll_call_key: 'senate:119:2:262',
        xml_sha256: HEX,
      },
    };
    roundTrips(RecordsIngestReportSchema, ok);
    expect(
      RecordsIngestReportSchema.safeParse({
        ...ok,
        senate_lis: { ...ok.senate_lis, xml_sha256: 'a'.repeat(63) },
      }).success,
    ).toBe(false);
    roundTrips(RecordsIngestReportSchema, {
      ...REPORT,
      senate_lis: { status: 'refused', http_status: 403, roll_call_key: null, xml_sha256: null },
    });
  });
});

describe('the local rows', () => {
  const STATUS = {
    body_key: 'legistar:fixture-city',
    client: 'fixture-city',
    source: 'legistar',
    status: 'ok',
    reason: null,
    main_body_id: '1',
    last_event_on: '2025-12-02',
    processed_on: '2025-12-20',
    backfill_before: null,
    backfill_done: false,
    counts: { roll_calls: 2 },
    unknown_values: ['Fixture Value'],
  } as const;

  it('a failed status row needs a reason and an ok one has none', () => {
    expect(LocalBodyStatusRowSchema.safeParse(STATUS).success).toBe(true);
    expect(LocalBodyStatusRowSchema.safeParse({ ...STATUS, reason: 'adapter_error' }).success).toBe(
      false,
    );
    expect(LocalBodyStatusRowSchema.safeParse({ ...STATUS, status: 'failed' }).success).toBe(false);
    expect(
      LocalBodyStatusRowSchema.safeParse({ ...STATUS, status: 'failed', reason: 'not_refreshed' })
        .success,
    ).toBe(true);
    expect(
      LocalBodyStatusRowSchema.safeParse({ ...STATUS, status: 'failed', reason: 'stale' }).success,
    ).toBe(false);
  });

  it('the local rows parse', async () => {
    const { ctx } = harness(fromReplies(await seattleReplies()));
    const run = await runClientHead(
      ctx,
      clientInput('seattle', {
        state: {
          main_body_id: '138',
          had_events: false,
          last_event_on: null,
          processed_on: null,
          backfill_before: null,
          backfill_done: false,
          head_marks: [],
        },
      }),
    );
    const item = run.snapshot.items[0];
    const vote = run.snapshot.votes[0];
    expect(LocalSourceItemRowSchema.safeParse(item).success).toBe(true);
    expect(LocalSourceVoteRowSchema.safeParse(vote).success).toBe(true);
    expect(
      LocalSourceMatterRowSchema.safeParse({
        client: 'seattle',
        matter_id: '17002',
        version: '2',
        full_text_sha256: createHash('sha256').update('x').digest('hex'),
        full_text_chars: 1,
        source_url: 'https://webapi.legistar.com/v1/seattle/Matters/17002/Texts/33002',
        fetched_at: '2025-12-20T12:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      LocalBodyStatusRowSchema.safeParse({
        ...STATUS,
        body_key: 'legistar:seattle',
        client: 'seattle',
      }).success,
    ).toBe(true);
    expect(
      PersonMatchProposalRowSchema.safeParse({
        body_key: 'legistar:seattle',
        source_name: vote?.person_name,
        source_person_id: vote?.person_id,
        service: { from: '2025-12-02', to: null },
        votes: 2,
        candidates: [],
      }).success,
    ).toBe(true);
    expect(RECORDS_INGEST_FILES).toMatchObject({
      sourceItems: 'source_items',
      sourceVotes: 'source_votes',
      sourceMatters: 'source_matters',
      bodyStatus: 'body_status',
      personMatches: 'person_matches',
    });
    expect(RECORDS_INGEST_ROW_SCHEMAS.body_status).toBe(LocalBodyStatusRowSchema);
  });

  it('a blank vote value is kept as written, and a client slug and ids are checked', () => {
    const vote = {
      client: 'fixture-city',
      item_id: '1',
      person_id: null,
      person_name: 'Fixture Member 1',
    };
    expect(LocalSourceVoteRowSchema.safeParse({ ...vote, value: '' }).success).toBe(true);
    expect(
      LocalSourceVoteRowSchema.safeParse({ ...vote, client: 'Fixture City', value: 'Aye' }).success,
    ).toBe(false);
    expect(
      LocalSourceVoteRowSchema.safeParse({ ...vote, item_id: '1a', value: 'Aye' }).success,
    ).toBe(false);
  });

  it('the frame takes the local keys, bases and checks', () => {
    expect(localRollCallKey('fixture-city', '81003')).toBe('legistar:fixture-city:81003');
    expect(localMeasureKey('fixture-city', '17002')).toBe('legistar:fixture-city:17002');
    expect(localVersionKey('legistar:fixture-city:17002', 't0123456789ab')).toBe(
      'legistar:fixture-city:17002@t0123456789ab',
    );
    expect(() => localRollCallKey('Fixture', '1')).toThrow(RangeError);
    expect(() => localMeasureKey('fixture-city', '01a')).toThrow(RangeError);
    expect(() => localVersionKey('legistar:fixture-city:1', 'eh')).toThrow(RangeError);
    const local = {
      ...ROLL_CALL,
      source_key: 'legistar:fixture-city:81003',
      body_key: 'legistar:fixture-city',
      measure_key: 'legistar:fixture-city:17002',
      measure_type: 'local_matter',
      party_tallies: null,
      cross_check: 'legistar',
      kind: 'unknown',
      yes_relation: 'none',
      rule_id: null,
      version_key: 'legistar:fixture-city:17002@t0123456789ab',
      not_counted_reason: 'motion_kind',
    };
    expect(RecordsRollCallRowSchema.safeParse(local).success).toBe(true);
    expect(
      RecordsRollCallRowSchema.safeParse({ ...local, body_key: 'legistar:Fixture' }).success,
    ).toBe(false);
    expect(
      RecordsRollCallRowSchema.safeParse({ ...local, source_key: 'legistar:fixture-city:x' })
        .success,
    ).toBe(false);
    expect(
      RecordsMemberServiceRowSchema.safeParse({
        body_key: 'legistar:fixture-city',
        person_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        first_day: '2024-01-01',
        last_day: null,
        basis: 'office_records',
      }).success,
    ).toBe(true);
    expect(
      SelectionRowSchema.safeParse({
        body_key: 'legistar:fixture-city',
        measure_key: 'legistar:fixture-city:17002',
        selected: true,
        basis: 'local_salience',
        lopsided_only: false,
        screen: null,
      }).success,
    ).toBe(true);
    expect(RecordsIngestReportSchema.shape.stage.safeParse('s13-records-local').success).toBe(true);
  });
});
