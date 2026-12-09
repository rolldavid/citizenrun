// Made-up roll-call rows for the records method's unit tests; every value is a fixture value.
import { yesRelationOf, contestOf } from './motion-rules.ts';
import type { ClassifiedRollCall, IngestRollCall, VersionMapRow } from './types.ts';

/** An ingest row of a House roll call on a fixture measure; fields given replace the defaults. */
export function ingestRow(partial: Partial<IngestRollCall> = {}): IngestRollCall {
  const question = partial.question ?? 'On Passage';
  return {
    source_key: 'house:119:1:1',
    body_key: 'us-house',
    session: '119-1',
    roll_number: '1',
    vote_date: '2025-03-01',
    motion_text: question,
    question,
    procedure: [],
    measure_key: 'congress:119:hr:1',
    measure_type: 'bill',
    measure_title: 'Fixture bill',
    yes_count: 220,
    no_count: 200,
    present_count: null,
    not_voting_count: null,
    party_tallies: null,
    tally_only: false,
    result: 'Fixture result',
    passed: null,
    source_url: 'https://example.org/fixture',
    cross_check: 'voteview_only',
    checked_at: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

/** A classified row: the kind given (default `passage`), its relation and its contest. */
export function classifiedRow(partial: Partial<ClassifiedRollCall> = {}): ClassifiedRollCall {
  const row = ingestRow(partial);
  const kind = partial.kind ?? 'passage';
  return {
    ...row,
    kind,
    yes_relation: partial.yes_relation ?? yesRelationOf(kind),
    fast_track_statute: partial.fast_track_statute ?? null,
    rule_id: partial.rule_id ?? null,
    contest: partial.contest ?? contestOf(row.yes_count, row.no_count),
  };
}

/** A version-map row tying `rollCall` to `versionKey`, or to none. */
export function mapRow(
  rollCall: string,
  versionKey: string | null,
  reason: VersionMapRow['reason'] = versionKey === null ? 'no_version' : null,
  measureKey: string | null = 'congress:119:hr:1',
): VersionMapRow {
  return {
    roll_call_key: rollCall,
    measure_key: measureKey,
    version_key: versionKey,
    text_basis: null,
    text_sha256: null,
    division_text_sha256: [],
    full_text_sha256: null,
    raw_sha256: null,
    reason,
  };
}
