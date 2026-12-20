import { describe, expect, it } from 'vitest';
import { aliasCandidates, nameTokens } from './intake-aliases.ts';
import type { AliasMember } from './intake-aliases.ts';

const ONE = 'openstates:ocd-person/00000000-0000-4000-a000-000000000001';
const TWO = 'openstates:ocd-person/00000000-0000-4000-a000-000000000002';
const THREE = 'openstates:ocd-person/00000000-0000-4000-a000-000000000003';

const member = (
  person: string,
  name: string,
  service: AliasMember['service'],
  names: { given?: string; family?: string } = {},
): AliasMember => ({
  person,
  name,
  givenName: names.given ?? null,
  familyName: names.family ?? null,
  service,
});

const row = (voterName: string, date: string, n: number) => ({
  voterName,
  date,
  voteId: `ocd-vote/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  sourceUrl: `https://www.zzleg.example/votes/${String(n)}`,
});

const always = [{ from: '2023-01-01', to: null }];

describe('nameTokens', () => {
  it('reads the comma form: family before the comma, then initials and the given name', () => {
    expect(nameTokens('Fixture, O.')).toEqual({ family: 'fixture', given: null, initials: ['o'] });
    expect(nameTokens('Fixture, Member O.')).toEqual({
      family: 'fixture',
      given: 'member',
      initials: ['o'],
    });
    expect(nameTokens('Van Fixture, Jr., Member')).toEqual({
      family: 'van fixture',
      given: 'member',
      initials: [],
    });
  });

  it('reads the plain form: one token, a trailing initial, or given then family', () => {
    expect(nameTokens('Fixture')).toEqual({ family: 'fixture', given: null, initials: [] });
    expect(nameTokens('Fixture O')).toEqual({ family: 'fixture', given: null, initials: ['o'] });
    expect(nameTokens('Member Fixture Jr.')).toEqual({
      family: 'fixture',
      given: 'member',
      initials: [],
    });
    expect(nameTokens('')).toEqual({ family: null, given: null, initials: [] });
  });

  it('compares without case or accents', () => {
    expect(nameTokens('FIXTÜRE, Ö.')).toEqual(nameTokens('fixture, o.'));
  });
});

describe('aliasCandidates', () => {
  it('proposes a name with one candidate serving on every date, and no other of its family', () => {
    const rows = aliasCandidates({
      body: 'zz-house',
      unlinked: [row('Fixture, O.', '2023-02-15', 120)],
      linked: [
        { voterName: 'Fixture, O.', person: ONE, date: '2023-02-14' },
        { voterName: ' Fixture,  O.', person: ONE, date: '2023-02-13' },
      ],
      members: [
        member(ONE, 'Fixture Member One', always, { given: 'One', family: 'Fixture' }),
        member(TWO, 'Fixture Member Two', [{ from: '2022-12-01', to: '2023-01-31' }], {
          given: 'Two',
          family: 'Fixture',
        }),
      ],
    });
    expect(rows).toEqual([
      {
        body: 'zz-house',
        sourceName: 'Fixture, O.',
        rows: 1,
        firstDate: '2023-02-15',
        lastDate: '2023-02-15',
        outcome: 'proposed',
        candidates: [{ person: ONE, basis: ['source_linked', 'name_match'], sourceLinkedRows: 2 }],
        examples: [
          {
            voteId: 'ocd-vote/00000000-0000-4000-8000-000000000120',
            date: '2023-02-15',
            sourceUrl: 'https://www.zzleg.example/votes/120',
          },
        ],
      },
    ]);
  });

  it('compares a full given name before a middle initial and preserves the spelling for review', () => {
    const rows = aliasCandidates({
      body: 'zz-senate',
      unlinked: [
        row('Fixture, Member Q.', '2023-02-01', 1),
        row('Fixture, Different M.', '2023-02-01', 2),
        row('Fixture, Q.', '2023-02-01', 3),
        row('Fixture, Q. Member', '2023-02-01', 4),
      ],
      linked: [],
      members: [member(ONE, 'Member Fixture', always, { given: 'Member', family: 'Fixture' })],
    });
    expect(rows.map((r) => [r.sourceName, r.outcome])).toEqual([
      ['Fixture, Different M.', 'no_candidate'],
      ['Fixture, Member Q.', 'proposed'],
      ['Fixture, Q.', 'no_candidate'],
      ['Fixture, Q. Member', 'no_candidate'],
    ]);
    expect(rows[1]?.candidates).toEqual([
      { person: ONE, basis: ['name_match'], sourceLinkedRows: 0 },
    ]);
  });

  it('keeps the service and competing surname checks for middle-initial proposals', () => {
    const unlinked = [row('Fixture, Member Q.', '2023-02-01', 1)];
    const input = { body: 'zz-senate', unlinked, linked: [] };
    const ambiguous = aliasCandidates({
      ...input,
      members: [member(ONE, 'Member Fixture', always), member(TWO, 'Other Fixture', always)],
    });
    expect(ambiguous[0]?.outcome).toBe('ambiguous');
    const expired = aliasCandidates({
      ...input,
      members: [member(ONE, 'Member Fixture', [{ from: null, to: '2023-01-31' }])],
    });
    expect(expired[0]?.outcome).toBe('outside_service');
  });

  it('leaves two candidates, or another member of the family serving then, ambiguous', () => {
    const members = [
      member(ONE, 'Fixture Member One', always, { given: 'One', family: 'Fixture' }),
      member(TWO, 'Fixture Member Two', always, { given: 'Two', family: 'Fixture' }),
    ];
    const [twoCandidates] = aliasCandidates({
      body: 'zz-house',
      unlinked: [row('Fixture', '2023-02-01', 106)],
      linked: [],
      members,
    });
    expect(twoCandidates?.outcome).toBe('ambiguous');
    expect(twoCandidates?.candidates.map((c) => c.person)).toEqual([ONE, TWO]);
    // One candidate by its initial, but another Fixture serves on the date.
    const [sameFamily] = aliasCandidates({
      body: 'zz-house',
      unlinked: [row('Fixture, O.', '2023-02-01', 106)],
      linked: [],
      members,
    });
    expect(sameFamily?.candidates.map((c) => c.person)).toEqual([ONE]);
    expect(sameFamily?.outcome).toBe('ambiguous');
  });

  it('marks a name with no candidate, and one whose candidate did not serve on every date', () => {
    const rows = aliasCandidates({
      body: 'zz-house',
      unlinked: [
        row('Nobody', '2023-02-03', 108),
        row('Three, F.', '2023-01-05', 101),
        row('Three, F.', '2022-12-20', 100),
      ],
      linked: [],
      members: [member(THREE, 'Fixture Member Three', always)],
    });
    expect(rows.map((r) => [r.sourceName, r.rows, r.outcome])).toEqual([
      ['Three, F.', 2, 'outside_service'],
      ['Nobody', 1, 'no_candidate'],
    ]);
    // Rows are read in date order: the first date, the last, and the examples.
    expect(rows[0]?.firstDate).toBe('2022-12-20');
    expect(rows[0]?.lastDate).toBe('2023-01-05');
    expect(rows[0]?.examples.map((e) => e.date)).toEqual(['2022-12-20', '2023-01-05']);
  });

  it('groups spellings that normalise alike, keeps the first by date and three examples', () => {
    const rows = aliasCandidates({
      body: 'zz-house',
      unlinked: [
        row('Four,  F.', '2023-02-16', 4),
        row('Four, F. ', '2023-02-15', 3),
        row('Four, F.', '2023-02-14', 2),
        row('Four, F.', '2023-02-14', 1),
      ],
      linked: [],
      members: [member(THREE, 'Fixture Member Four', always)],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sourceName).toBe('Four, F.');
    expect(rows[0]?.rows).toBe(4);
    expect(rows[0]?.outcome).toBe('proposed');
    expect(rows[0]?.examples.map((e) => e.voteId.slice(-1))).toEqual(['1', '2', '3']);
  });

  it('sorts by rows, then the source name by byte order', () => {
    const rows = aliasCandidates({
      body: 'zz-house',
      unlinked: [
        row('b', '2023-02-01', 1),
        row('a', '2023-02-01', 2),
        row('c', '2023-02-01', 3),
        row('c', '2023-02-02', 4),
      ],
      linked: [],
      members: [],
    });
    expect(rows.map((r) => r.sourceName)).toEqual(['c', 'a', 'b']);
  });
});
