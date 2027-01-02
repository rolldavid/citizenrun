import { describe, expect, it } from 'vitest';
import { localFiles, votesFixture } from './__fixtures__/local/zz-local.ts';
import { linkLocalVotes, proposeLocalMatches, stripNicknames } from './local-people.ts';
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

  it('links by unique family name with agreeing given name or title without an alias entry', () => {
    const holders = [
      { person: P(1), name: 'Elena Alvarez', lastName: 'Alvarez', since: '2024-01-02' },
      { person: P(2), name: 'Marcus Bennett', lastName: 'Bennett', since: '2024-01-02' },
    ];
    const votes = [
      {
        client: 'fixture-city',
        item_id: '910',
        person_id: null,
        person_name: 'Councilmember Alvarez',
        value: 'Aye',
      },
      {
        client: 'fixture-city',
        item_id: '910',
        person_id: null,
        person_name: 'M. Bennett',
        value: 'Nay',
      },
      {
        client: 'fixture-city',
        item_id: '911',
        person_id: null,
        person_name: 'Alvarez, Elena',
        value: 'Aye',
      },
      {
        client: 'fixture-city',
        item_id: '911',
        person_id: null,
        person_name: 'Marcus Bennett',
        value: 'Aye',
      },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes,
      rollCallKeyOf,
      aliases: null,
      allowed: new Set([P(1), P(2)]),
      holders,
      voteDateOf: () => '2026-06-10',
      today: '2026-12-24',
    });
    expect(result.memberVotes).toEqual([
      {
        source_key: `legistar:fixture-city:910|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:910',
        person_key: P(1),
        option: 'yes',
      },
      {
        source_key: `legistar:fixture-city:910|${P(2)}`,
        roll_call_key: 'legistar:fixture-city:910',
        person_key: P(2),
        option: 'no',
      },
      {
        source_key: `legistar:fixture-city:911|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:911',
        person_key: P(1),
        option: 'yes',
      },
      {
        source_key: `legistar:fixture-city:911|${P(2)}`,
        roll_call_key: 'legistar:fixture-city:911',
        person_key: P(2),
        option: 'yes',
      },
    ]);
    expect(result.counts).toMatchObject({
      names_linked: 4,
      names_linked_unique_surname: 4,
      names_unlinked: 0,
      member_votes: 4,
    });
  });

  it('refuses disagreeing given names, ambiguous shared family names, and pre-service votes', () => {
    const holders = [
      { person: P(1), name: 'Alice Smith', lastName: 'Smith', since: '2024-01-02' },
      { person: P(2), name: 'Arthur Smith', lastName: 'Smith', since: '2024-01-02' },
      { person: P(3), name: 'Clara Ortiz', lastName: 'Ortiz', since: '2026-07-01' },
      { person: P(4), name: 'David Cho', lastName: 'Cho', since: '2024-01-02' },
    ];
    const votes = [
      // Ambiguous shared family name: surname only and shared initial must stay unlinked
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'Councilmember Smith',
        value: 'Aye',
      },
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'A. Smith',
        value: 'Aye',
      },
      // Full given name uniquely breaks a shared-surname tie
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'Alice Smith',
        value: 'Aye',
      },
      // Holder began after the vote date: refused
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'Clara Ortiz',
        value: 'Nay',
      },
      // Given name disagrees with sole holder of that family name: refused
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'Daniel Cho',
        value: 'Aye',
      },
      // Title alone with no family name: refused
      {
        client: 'fixture-city',
        item_id: '920',
        person_id: null,
        person_name: 'Vice Mayor',
        value: 'Aye',
      },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes,
      rollCallKeyOf,
      aliases: null,
      allowed: new Set([P(1), P(2), P(3), P(4)]),
      holders,
      voteDateOf: () => '2026-06-15',
      today: '2026-12-24',
    });
    expect(result.memberVotes).toEqual([
      {
        source_key: `legistar:fixture-city:920|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:920',
        person_key: P(1),
        option: 'yes',
      },
    ]);
    expect(result.counts).toMatchObject({
      names_linked: 1,
      names_linked_unique_surname: 1,
      names_unlinked: 5,
    });
  });

  it('refuses a holder outside allowed and does not bypass alias_not_in_body', () => {
    const holders = [
      { person: P(1), name: 'Elena Alvarez', lastName: 'Alvarez', since: '2024-01-02' },
      { person: P(2), name: 'Marcus Bennett', lastName: 'Bennett', since: '2024-01-02' },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes: [
        {
          client: 'fixture-city',
          item_id: '930',
          person_id: null,
          person_name: 'Elena Alvarez',
          value: 'Aye',
        },
        {
          client: 'fixture-city',
          item_id: '930',
          person_id: null,
          person_name: 'Marcus Bennett',
          value: 'Nay',
        },
      ],
      rollCallKeyOf,
      aliases: [{ source_name: 'Elena Alvarez', person: P(9) }],
      allowed: new Set([P(1)]),
      holders,
    });
    // Elena Alvarez has an explicit alias pointing outside allowed (alias_not_in_body),
    // and Marcus Bennett is not in allowed at all.
    expect(result.memberVotes).toEqual([]);
    expect(result.counts).toMatchObject({
      alias_not_in_body: 1,
      names_linked: 0,
      names_unlinked: 2,
    });
  });

  it('strips quoted, bracketed, and parenthesised nicknames before comparing names while keeping apostrophes in surnames', () => {
    expect(stripNicknames('Jane "Janie" Doe')).toBe('Jane   Doe');
    expect(stripNicknames('John [Jack] Smith')).toBe('John   Smith');
    expect(stripNicknames("Mary 'Mae' O'Brien")).toBe("Mary   O'Brien");

    const holders = [
      { person: P(1), name: 'Jane Doe', lastName: 'Doe', since: '2024-01-02' },
      { person: P(2), name: 'John Smith', lastName: 'Smith', since: '2024-01-02' },
      { person: P(3), name: 'Mateo Cruz', lastName: 'Cruz', since: '2024-01-02' },
      { person: P(4), name: "Mary O'Brien", lastName: "O'Brien", since: '2024-01-02' },
      { person: P(5), name: 'Robert "Bob" Rivera', lastName: 'Rivera', since: '2024-01-02' },
    ];
    const votes = [
      {
        client: 'fixture-city',
        item_id: '940',
        person_id: null,
        person_name: 'Jane "Janie" Doe',
        value: 'Yes',
      },
      {
        client: 'fixture-city',
        item_id: '940',
        person_id: null,
        person_name: 'John [Jack] Smith',
        value: 'No',
      },
      {
        client: 'fixture-city',
        item_id: '940',
        person_id: null,
        person_name: 'Matéo “Tito” Cruz',
        value: 'Yes',
      },
      {
        client: 'fixture-city',
        item_id: '940',
        person_id: null,
        person_name: "Mary 'Mae' O'Brien",
        value: 'Yes',
      },
      {
        client: 'fixture-city',
        item_id: '940',
        person_id: null,
        person_name: 'Robert Rivera',
        value: 'No',
      },
      {
        client: 'fixture-city',
        item_id: '941',
        person_id: null,
        person_name: 'Doe, Jane (Janie)',
        value: 'Yes',
      },
    ];
    const result = linkLocalVotes({
      bodyKey: BODY,
      votes,
      rollCallKeyOf,
      aliases: null,
      allowed: new Set([P(1), P(2), P(3), P(4), P(5)]),
      holders,
      voteDateOf: () => '2026-06-10',
      today: '2026-12-24',
    });
    expect(result.memberVotes).toEqual([
      {
        source_key: `legistar:fixture-city:940|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:940',
        person_key: P(1),
        option: 'yes',
      },
      {
        source_key: `legistar:fixture-city:940|${P(2)}`,
        roll_call_key: 'legistar:fixture-city:940',
        person_key: P(2),
        option: 'no',
      },
      {
        source_key: `legistar:fixture-city:940|${P(3)}`,
        roll_call_key: 'legistar:fixture-city:940',
        person_key: P(3),
        option: 'yes',
      },
      {
        source_key: `legistar:fixture-city:940|${P(4)}`,
        roll_call_key: 'legistar:fixture-city:940',
        person_key: P(4),
        option: 'yes',
      },
      {
        source_key: `legistar:fixture-city:940|${P(5)}`,
        roll_call_key: 'legistar:fixture-city:940',
        person_key: P(5),
        option: 'no',
      },
      {
        source_key: `legistar:fixture-city:941|${P(1)}`,
        roll_call_key: 'legistar:fixture-city:941',
        person_key: P(1),
        option: 'yes',
      },
    ]);
    expect(result.counts).toMatchObject({
      names_linked: 6,
      names_linked_unique_surname: 6,
      names_unlinked: 0,
      member_votes: 6,
    });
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
