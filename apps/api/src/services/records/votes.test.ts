import type { LabelledVoteRow } from '@citizenrun/db/records';
import { describe, expect, it } from 'vitest';
import { chooseOneRow, chooseRows, localLineOf, rowGroup, sourceLineOf } from './votes.ts';

// The row chooser of E-REC-02 step 2: which label of an issue a roll call's row shows.

const ISSUE = 'housing';

function labelled(overrides: Partial<LabelledVoteRow> = {}): LabelledVoteRow {
  return {
    option: 'yes',
    voteBasis: 'named',
    tallyBasis: 'named',
    rollCallId: 'rc-1',
    rollCallKey: 'house:200:1:1',
    bodyId: 'body-1',
    voteDate: '2025-03-10',
    motionText: 'On passage',
    kind: 'passage',
    yesRelation: 'for_measure',
    fastTrackStatute: null,
    contest: 'contested',
    yesCount: 60,
    noCount: 40,
    presentCount: null,
    notVotingCount: null,
    partyTallies: null,
    result: 'Passed',
    passed: true,
    notCountedReason: null,
    rollCallUrl: 'https://clerk.house.gov/votes/1',
    readFrom: 'structured',
    sourceQuote: null,
    votedVersionId: 'v-voted',
    measureId: 'm-1',
    measureKey: 'congress:200:hr:1',
    measureSlug: 'fixture-measure-1',
    identifier: 'H.R. 1',
    title: 'Fixture measure 1',
    measureUrl: 'https://www.congress.gov/bill/1',
    labelId: 'label-1',
    labelVersionId: 'v-voted',
    issueId: ISSUE,
    familyId: 'family-a',
    familyKey: 'housing.family-a',
    familySort: 1,
    yesMeans: 'advances',
    clean: 'clean',
    binding: true,
    quote: 'Fixture quote',
    quoteSource: 'text',
    method: 'two_pass',
    status: 'audited',
    textBasis: 'whole',
    labelVersionDate: '2025-01-01',
    labelVersionCode: 'ih',
    ...overrides,
  };
}

function only(rows: Map<string, Array<LabelledVoteRow & { labelOnVotedVersion: boolean }>>) {
  const shown = rows.get(ISSUE) ?? [];
  expect(shown).toHaveLength(1);
  const [row] = shown;
  if (row === undefined) {
    throw new Error('no row');
  }
  return row;
}

describe('chooseRows', () => {
  it("the voted version's label wins", () => {
    const row = only(
      chooseRows([
        labelled({
          labelId: 'label-newer',
          labelVersionId: 'v-newer',
          labelVersionDate: '2025-06-01',
          labelVersionCode: 'eh',
          familySort: 0,
        }),
        labelled({ labelId: 'label-voted', labelVersionId: 'v-voted' }),
      ]),
    );
    expect(row.labelId).toBe('label-voted');
    expect(row.labelOnVotedVersion).toBe(true);
  });

  it('the lowest family sort wins on one version', () => {
    const row = only(
      chooseRows([
        labelled({ labelId: 'label-none', familyId: null, familyKey: null, familySort: null }),
        labelled({ labelId: 'label-b', familyId: 'family-b', familySort: 5 }),
        labelled({ labelId: 'label-a', familyId: 'family-a', familySort: 2 }),
      ]),
    );
    expect(row.labelId).toBe('label-a');
    expect(row.labelOnVotedVersion).toBe(true);
  });

  it('a vote with no version takes the newest labelled version without an effect', () => {
    const row = only(
      chooseRows([
        labelled({
          votedVersionId: null,
          labelId: 'label-undated',
          labelVersionId: 'v-undated',
          labelVersionDate: null,
          labelVersionCode: 'zz',
        }),
        labelled({
          votedVersionId: null,
          labelId: 'label-old',
          labelVersionId: 'v-old',
          labelVersionDate: '2025-01-01',
          labelVersionCode: 'ih',
        }),
        labelled({
          votedVersionId: null,
          labelId: 'label-new',
          labelVersionId: 'v-new',
          labelVersionDate: '2025-05-01',
          labelVersionCode: 'eh',
        }),
      ]),
    );
    expect(row.labelId).toBe('label-new');
    expect(row.labelOnVotedVersion).toBe(false);
  });

  it('a mixed label puts the row in the larger group', () => {
    const row = only(chooseRows([labelled({ clean: 'mixed' })]));
    expect(rowGroup(row)).toBe('larger');
    expect(rowGroup(only(chooseRows([labelled()])))).toBe('votes');
  });

  it('keeps one row per roll call and issue, newest first, then by roll-call key', () => {
    const rows = chooseRows([
      labelled({ rollCallId: 'rc-b', rollCallKey: 'house:200:1:3', voteDate: '2025-03-10' }),
      labelled({ rollCallId: 'rc-a', rollCallKey: 'house:200:1:2', voteDate: '2025-03-10' }),
      labelled({ rollCallId: 'rc-c', rollCallKey: 'house:200:1:4', voteDate: '2025-04-01' }),
      labelled({
        rollCallId: 'rc-c',
        rollCallKey: 'house:200:1:4',
        voteDate: '2025-04-01',
        labelId: 'label-2',
        familySort: 9,
      }),
      labelled({ rollCallId: 'rc-d', issueId: 'taxes', labelId: 'label-taxes' }),
    ]);
    expect((rows.get(ISSUE) ?? []).map((row) => row.rollCallKey)).toEqual([
      'house:200:1:4',
      'house:200:1:2',
      'house:200:1:3',
    ]);
    expect(rows.get('taxes')).toHaveLength(1);
  });
});

describe('chooseOneRow', () => {
  it('writes a roll call once: the label on the voted version, then the lowest family sort', () => {
    const chosen = chooseOneRow([
      labelled({ labelId: 'other-version', labelVersionId: 'v-old', familySort: 0 }),
      labelled({ labelId: 'second', issueId: 'health', familySort: 3 }),
      labelled({ labelId: 'first', familySort: 2 }),
      labelled({ labelId: 'elsewhere', rollCallId: 'rc-2', rollCallKey: 'house:200:1:2' }),
    ]);
    expect([...chosen].map(([id, row]) => [id, row.labelId])).toEqual([
      ['rc-1', 'first'],
      ['rc-2', 'elsewhere'],
    ]);
  });

  it('chooses none where there is no label', () => {
    expect(chooseOneRow([]).size).toBe(0);
  });
});

describe('localLineOf', () => {
  const unanimous = {
    kind: 'passage',
    contest: 'unanimous',
    tallyBasis: 'named',
    yesCount: 9,
    noCount: 0,
  } as const;

  it('a local unanimous item that passed reads approved', () => {
    expect(localLineOf({ tier: 'local', passed: true, ...unanimous })).toEqual({
      template: 'record.approved_unanimous',
      values: { yes: 9, no: 0 },
    });
  });

  it('has none where the counts are worked out from the result', () => {
    expect(
      localLineOf({ tier: 'local', passed: true, ...unanimous, tallyBasis: 'tally_derived' }),
    ).toBeNull();
  });

  it('a passed motion that is no passage has none, nor has an empty tally', () => {
    for (const kind of ['killing', 'procedure', 'amendment', 'unknown'] as const) {
      expect(localLineOf({ tier: 'local', passed: true, ...unanimous, kind })).toBeNull();
    }
    expect(localLineOf({ tier: 'local', passed: true, ...unanimous, yesCount: 0 })).toBeNull();
  });

  it('a local item with dissent has none', () => {
    expect(
      localLineOf({
        tier: 'local',
        kind: 'passage',
        contest: 'contested',
        passed: true,
        tallyBasis: 'named',
        yesCount: 5,
        noCount: 4,
      }),
    ).toBeNull();
    expect(
      localLineOf({
        tier: 'local',
        kind: 'passage',
        contest: 'lopsided',
        passed: true,
        tallyBasis: 'named',
        yesCount: 10,
        noCount: 1,
      }),
    ).toBeNull();
  });

  it('a local unanimous item that failed or has no result has none', () => {
    expect(
      localLineOf({
        tier: 'local',
        kind: 'passage',
        contest: 'unanimous',
        passed: false,
        tallyBasis: 'named',
        yesCount: 0,
        noCount: 9,
      }),
    ).toBeNull();
    expect(localLineOf({ tier: 'local', passed: null, ...unanimous })).toBeNull();
  });

  it('a unanimous item of a state or Congress body has none', () => {
    expect(localLineOf({ tier: 'state', passed: true, ...unanimous })).toBeNull();
    expect(localLineOf({ tier: 'congress', passed: true, ...unanimous })).toBeNull();
  });
});

describe('sourceLineOf', () => {
  const base = { date: '2026-03-04', bodyName: 'Fixture Council' };

  it('a vote read from the minutes reads its meeting date', () => {
    expect(
      sourceLineOf({ ...base, readFrom: 'minutes', measureKey: 'legistar:fixture:1' }),
    ).toEqual({ template: 'record.from_minutes', values: { date: '2026-03-04' } });
  });

  it('Legistar source line', () => {
    expect(
      sourceLineOf({ ...base, readFrom: 'structured', measureKey: 'legistar:fixture-city:42' }),
    ).toEqual({ template: 'record.from_legistar', values: { body: 'Fixture Council' } });
  });

  it('a roll call from a vote API has no source line', () => {
    expect(
      sourceLineOf({ ...base, readFrom: 'structured', measureKey: 'congress:119:hr:9001' }),
    ).toBeNull();
    expect(
      sourceLineOf({
        ...base,
        readFrom: 'structured',
        measureKey: 'openstates:ocd-bill/00000000-0000-0000-0000-000000000001',
      }),
    ).toBeNull();
  });
});
