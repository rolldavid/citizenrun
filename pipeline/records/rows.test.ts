import { BMeasureSponsorSchema, BMemberVoteSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  RECORDS_INGEST_ROW_SCHEMAS,
  RecordsIngestReportSchema,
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
