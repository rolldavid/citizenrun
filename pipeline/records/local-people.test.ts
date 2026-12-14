import { describe, expect, it } from 'vitest';
import { localFiles, votesFixture } from './__fixtures__/local/zz-local.ts';
import { linkLocalVotes, proposeLocalMatches } from './local-people.ts';
import { PersonMatchProposalRowSchema } from './rows.ts';

const BODY = 'legistar:fixture-city';
const P = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ALIASES = localFiles().aliases.get('ZZ') ?? null;

function rollCallKeyOf(itemId: string): string | null {
  return itemId === 'dropped' ? null : `legistar:fixture-city:${itemId}`;
}

describe('linkLocalVotes', () => {
  it('aliases link inside the body only', () => {
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes: votesFixture('901', ['Aye', 'Nay']),
      rollCallKeyOf,
      aliases: ALIASES,
      allowed: new Set([P(1)]),
    });
    expect(result.memberVotes).toEqual([
      {
        source_key: `legistar:fixture-city:901|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:901',
        person_key: P(1),
        option: 'yes',
      },
    ]);
    expect(result.counts).toMatchObject({ alias_not_in_body: 1, names_linked: 1 });
    expect([...result.linkedNames]).toEqual([['Fixture Member 1', P(1)]]);
  });

  it('names match after trimming and collapsing spaces only', () => {
    const votes = [
      {
        client: 'fixture-city',
        item_id: '902',
        person_id: null,
        person_name: 'Fixture  Member 1 ',
        value: 'Aye',
      },
      {
        client: 'fixture-city',
        item_id: '902',
        person_id: null,
        person_name: 'Fixture Mémber 2',
        value: 'Aye',
      },
      {
        client: 'fixture-city',
        item_id: '902',
        person_id: null,
        person_name: 'fixture member 3',
        value: 'Aye',
      },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes,
      rollCallKeyOf,
      aliases: ALIASES,
      allowed: new Set([P(1), P(2), P(3)]),
    });
    expect(result.memberVotes.map((row) => row.person_key)).toEqual([P(1)]);
    expect(result.counts['names_unlinked']).toBe(2);
  });

  it('a second row of one person on one roll call is dropped', () => {
    const votes = [
      ...votesFixture('903', ['Aye']),
      {
        client: 'fixture-city',
        item_id: '903',
        person_id: '9',
        person_name: 'Fixture Member 1',
        value: 'Nay',
      },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes,
      rollCallKeyOf,
      aliases: ALIASES,
      allowed: new Set([P(1)]),
    });
    expect(result.memberVotes).toHaveLength(1);
    expect(result.memberVotes[0]?.option).toBe('yes');
    expect(result.counts['duplicate_person_row']).toBe(1);
  });

  it('a row of a dropped item, an unknown value or no alias table gives no row', () => {
    const dropped = linkLocalVotes({
      bodyKey: BODY,
      votes: [...votesFixture('dropped', ['Aye']), ...votesFixture('904', ['Fixture Value'])],
      rollCallKeyOf: (itemId) => (itemId === 'dropped' ? null : rollCallKeyOf(itemId)),
      aliases: ALIASES,
      allowed: new Set([P(1)]),
    });
    expect(dropped.memberVotes).toEqual([]);
    const none = linkLocalVotes({
      bodyKey: BODY,
      votes: votesFixture('905', ['Aye']),
      rollCallKeyOf,
      aliases: null,
      allowed: new Set([P(1)]),
    });
    expect(none.memberVotes).toEqual([]);
    expect(none.counts['names_unlinked']).toBe(1);
  });
});

describe('proposeLocalMatches', () => {
  it('an unlinked name is proposed with its candidates', () => {
    const holders = [
      ...Array.from({ length: 12 }, (_, i) => ({
        person: P(20 + i),
        office: `fixture-city-council-${String(i + 1)}`,
        name: `Fixture Q. Member Nine`,
      })),
      { person: P(5), office: 'fixture-city-council-13', name: 'Other Member Nine' },
      { person: P(6), office: 'fixture-city-council-14', name: 'Fixture Member' },
      { person: P(7), office: 'fixture-city-council-15', name: null },
    ];
    const rows = proposeLocalMatches({
      bodyKey: BODY,
      unlinked: [
        {
          name: 'Fixture Member Nine',
          personId: '9',
          votes: 4,
          service: { from: '2025-02-01', to: '2025-12-02' },
        },
        {
          name: 'Fixture Member Zero',
          personId: null,
          votes: 1,
          service: { from: null, to: null },
        },
        {
          name: 'Fixture Member Unvoted',
          personId: null,
          votes: 0,
          service: { from: null, to: null },
        },
      ],
      holders,
    });
    expect(rows.map((row) => row.source_name)).toEqual([
      'Fixture Member Nine',
      'Fixture Member Zero',
    ]);
    const nine = rows[0];
    expect(nine?.candidates).toHaveLength(10);
    const people = nine?.candidates.map((candidate) => candidate.person) ?? [];
    expect(people).toEqual([...people].sort());
    expect(people).not.toContain(P(5));
    expect(people).not.toContain(P(6));
    expect(nine?.candidates[0]?.shared_tokens).toEqual(['FIXTURE', 'MEMBER', 'NINE']);
    expect(rows[1]?.candidates).toEqual([]);
    for (const row of rows) {
      expect(PersonMatchProposalRowSchema.safeParse(row).success).toBe(true);
    }
  });
});
