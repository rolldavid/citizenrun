import { ISSUE_IDS } from '@citizenrun/shared';
import { RECORDS_ROW_SCHEMAS } from '@citizenrun/shared/kinds';
import type { RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_HOUSE,
  FIXTURE_LOCAL_BODY,
  addLocalBody,
  baseRecordsRows,
  claimRow,
  familyOf,
  localLabelRow,
  localMeasureKeyOf,
  localMeasureRow,
  localMemberRow,
  localMemberVoteRow,
  localRollCallKeyOf,
  localRollCallRow,
  localVersionKeyOf,
  localVersionRow,
  voteEvidence,
  withRecordsChange,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureRows } from './__fixtures__/records/build.ts';
import { recordsRowKeyMatches } from './load-records-stage.ts';

// The key check of PIPE-records-loader step 3 on a local body's rows (12a section 1.3:
// `legistar:<client>`, `legistar:<client>:<matter id>`, `legistar:<client>:<event item id>`), and
// on the state chambers' rows, which it reads as before.

const ISSUE = ISSUE_IDS[0];
const WORLD = {
  personA: 'fixture:person-a',
  personB: 'fixture:person-b',
  issueId: ISSUE,
};
const MEMBERS = ['fixture:council-member-c', 'fixture:council-member-d'] as const;

/** The base bundle with the fixture city's council added. */
const withLocalBody = (): RecordsFixtureRows =>
  withRecordsChange(WORLD, (rows) => {
    addLocalBody(rows, { issueId: ISSUE, jurisdictionKey: 'fixture-city-zz', members: MEMBERS });
  });

/** Every row of `rows` as `[file, part, row]`, the rows a records bundle's files carry. */
function entriesOf(
  rows: RecordsFixtureRows,
): [RecordsLoadFileName, string, Record<string, unknown>][] {
  return (
    Object.entries(rows) as [RecordsLoadFileName, RecordsFixtureRows[RecordsLoadFileName]][]
  ).flatMap(([file, entries]) =>
    (entries ?? []).map((entry): [RecordsLoadFileName, string, Record<string, unknown>] => [
      file,
      entry.part,
      entry.row,
    ]),
  );
}

const isLocal = (part: string, row: Record<string, unknown>): boolean =>
  part === FIXTURE_LOCAL_BODY || row.source_key === FIXTURE_LOCAL_BODY;

/** The row after its strict schema, as the loader checks its key. */
function parsed(file: RecordsLoadFileName, row: Record<string, unknown>): Record<string, unknown> {
  const result = RECORDS_ROW_SCHEMAS[file].safeParse(row);
  expect(result.success, `${file} ${String(row.source_key)}`).toBe(true);
  return result.data as Record<string, unknown>;
}

describe('recordsRowKeyMatches on a local body', () => {
  it('every row the pipeline writes for a local body parses and its key matches', () => {
    const local = entriesOf(withLocalBody()).filter(([, part, row]) => isLocal(part, row));
    const files = new Set(local.map(([file]) => file));
    expect([...files].sort()).toEqual(
      [
        'measure_labels',
        'measure_versions',
        'measures',
        'member_votes',
        'record_bodies',
        'record_body_members',
        'roll_calls',
      ].sort(),
    );
    for (const [file, , row] of local) {
      expect(
        recordsRowKeyMatches(file, parsed(file, row)),
        `${file} ${String(row.source_key)}`,
      ).toBe(true);
    }
  });

  it('a version titled only, a label on a family and a sponsor of a local matter match', () => {
    const title = localVersionRow(1, {
      source_key: `${localMeasureKeyOf(1)}@title`,
      version_code: 'title',
      text_basis: 'title',
      text_sha256: null,
      text_chars: null,
    });
    expect(recordsRowKeyMatches('measure_versions', parsed('measure_versions', title))).toBe(true);
    const family = familyOf(ISSUE);
    const label = localLabelRow(1, ISSUE, {
      source_key: `${localVersionKeyOf(1)}|${ISSUE}|${family}`,
      family_id: family,
      yes_means: 'advances',
      clean: 'clean',
      binding: true,
      method: 'two_pass',
      rubric_version: '2026.1',
    });
    expect(recordsRowKeyMatches('measure_labels', parsed('measure_labels', label))).toBe(true);
    const sponsor = {
      source_key: `${localMeasureKeyOf(1)}|${MEMBERS[0]}`,
      measure_key: localMeasureKeyOf(1),
      person_key: MEMBERS[0],
      role: 'primary',
    };
    expect(recordsRowKeyMatches('measure_sponsors', parsed('measure_sponsors', sponsor))).toBe(
      true,
    );
  });

  it('a malformed local key is still refused', () => {
    const refused: [string, RecordsLoadFileName, Record<string, unknown>][] = [
      [
        'a body key with a matter id',
        'record_bodies',
        { source_key: `${FIXTURE_LOCAL_BODY}:81001` },
      ],
      ['a body key with no client', 'record_bodies', { source_key: 'legistar:' }],
      [
        'a matter id that is not digits',
        'measures',
        localMeasureRow(1, { source_key: `${FIXTURE_LOCAL_BODY}:8100a` }),
      ],
      [
        'a matter of a 16-digit id',
        'measures',
        localMeasureRow(1, { source_key: `${FIXTURE_LOCAL_BODY}:${'1'.repeat(16)}` }),
      ],
      [
        'a matter whose slug is not its key’s',
        'measures',
        localMeasureRow(1, { slug: 'zz-2025-ord-1-00000000' }),
      ],
      [
        'a Congress version code on a local matter',
        'measure_versions',
        localVersionRow(1, { source_key: `${localMeasureKeyOf(1)}@eh`, version_code: 'eh' }),
      ],
      [
        'a version whose key is not its matter and code',
        'measure_versions',
        localVersionRow(1, { measure_key: localMeasureKeyOf(2) }),
      ],
      [
        'a label on a family of another issue',
        'measure_labels',
        localLabelRow(1, ISSUE, {
          source_key: `${localVersionKeyOf(1)}|${ISSUE}|${familyOf(ISSUE_IDS[1])}`,
          family_id: familyOf(ISSUE_IDS[1]),
        }),
      ],
      [
        'a label on an issue that does not exist',
        'measure_labels',
        localLabelRow(1, 'fixture-no-issue'),
      ],
      [
        'an event item that is not digits',
        'roll_calls',
        localRollCallRow(1, { source_key: `${FIXTURE_LOCAL_BODY}:x1` }),
      ],
      [
        'a member vote on a body key',
        'member_votes',
        {
          ...localMemberVoteRow(1, MEMBERS[0], 'yes'),
          source_key: `${FIXTURE_LOCAL_BODY}|${MEMBERS[0]}`,
          roll_call_key: FIXTURE_LOCAL_BODY,
        },
      ],
      [
        'a member vote whose key is not its roll call and person',
        'member_votes',
        { ...localMemberVoteRow(1, MEMBERS[0], 'yes'), person_key: MEMBERS[1] },
      ],
      [
        'a member of an event item',
        'record_body_members',
        localMemberRow(MEMBERS[0], {
          source_key: `${localRollCallKeyOf(1)}|${MEMBERS[0]}`,
          body_key: localRollCallKeyOf(1),
        }),
      ],
    ];
    for (const [name, file, row] of refused) {
      expect(recordsRowKeyMatches(file, row), name).toBe(false);
    }
  });

  it('a claim on a local body is refused, as before', () => {
    const rows = withLocalBody();
    const claim = claimRow(rows, {
      personKey: MEMBERS[0],
      bodyKey: FIXTURE_HOUSE,
      issueId: ISSUE,
      familyId: familyOf(ISSUE),
      evidence: [voteEvidence(1, `${localVersionKeyOf(1)}|${ISSUE}|`, 'yes')],
    });
    const local = {
      ...claim,
      source_key: `${MEMBERS[0]}|${FIXTURE_LOCAL_BODY}|${familyOf(ISSUE)}|votes`,
      body_key: FIXTURE_LOCAL_BODY,
    };
    expect(recordsRowKeyMatches('position_claims', local)).toBe(false);
  });
});

describe('recordsRowKeyMatches on the state chambers', () => {
  it('every row of the base bundle matches, with or without a local body beside it', () => {
    for (const rows of [baseRecordsRows(WORLD), withLocalBody()]) {
      for (const [file, part, row] of entriesOf(rows)) {
        if (!isLocal(part, row)) {
          expect(
            recordsRowKeyMatches(file, parsed(file, row)),
            `${file} ${String(row.source_key)}`,
          ).toBe(true);
        }
      }
    }
  });

  it('a state claim citing a local roll call is refused, as before', () => {
    const rows = withLocalBody();
    const claim = claimRow(rows, {
      personKey: WORLD.personA,
      bodyKey: FIXTURE_HOUSE,
      issueId: ISSUE,
      familyId: familyOf(ISSUE),
      evidence: [voteEvidence(1, `${localVersionKeyOf(1)}|${ISSUE}|`, 'yes')],
    });
    const evidence = (claim.evidence as Record<string, unknown>[]).map((entry) => ({
      ...entry,
      key: localRollCallKeyOf(1),
    }));
    expect(recordsRowKeyMatches('position_claims', { ...claim, evidence })).toBe(false);
  });
});
