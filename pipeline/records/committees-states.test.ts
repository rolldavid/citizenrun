import { describe, expect, it } from 'vitest';
import type { StateCommittee, StateCommitteeMember } from '../sources/openstates-committees.ts';
import {
  OPENSTATES_CHAMBER_OF_BODY,
  buildStateCommittees,
  chamberMembersKey,
  normaliseRole,
} from './committees-states.ts';
import type { AliasFile, StateCommitteesInput } from './committees-states.ts';

const NOW = '2026-12-13T06:43:00.000Z';
const COMMIT_URL = `https://github.com/openstates/people/blob/${'c'.repeat(40)}`;
const TARBALL_URL = 'https://api.github.com/repos/openstates/people/tarball/main';

const org = (n: number): string =>
  `ocd-organization/00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const person = (n: number): string =>
  `ocd-person/00000000-0000-4000-9000-${n.toString(16).padStart(12, '0')}`;
const key = (n: number): string => `openstates:${person(n)}`;

function member(
  name: string,
  personId: string | null,
  role: string | null = 'member',
): StateCommitteeMember {
  return { name, role, personId };
}

function committee(overrides: Partial<StateCommittee> = {}): StateCommittee {
  return {
    orgId: org(1),
    state: 'ZZ',
    chamber: 'upper',
    classification: 'committee',
    parentOrgId: null,
    name: 'Fixture Committee',
    url: 'https://legislature.example/committees/fixture',
    sourceUrl: 'https://legislature.example/committees',
    path: 'data/zz/committees/upper-Fixture-Committee.yml',
    members: [],
    ...overrides,
  };
}

function input(overrides: Partial<StateCommitteesInput> = {}): StateCommitteesInput {
  return {
    committees: [],
    people: new Set([key(1), key(2), key(3)]),
    aliases: new Map(),
    currentChamberMembers: new Map([
      [chamberMembersKey('ZZ', 'upper'), new Set([key(1), key(2)])],
      [chamberMembersKey('ZZ', 'lower'), new Set([key(3)])],
    ]),
    tarballUrl: TARBALL_URL,
    commitUrl: COMMIT_URL,
    now: NOW,
    ...overrides,
  };
}

const aliasFile = (entries: AliasFile): ReadonlyMap<string, AliasFile> =>
  new Map([['ZZ', entries]]);

describe('normaliseRole', () => {
  it.each([
    ['Chair', 'chair'],
    ['Chairman', 'chair'],
    ['chairwoman', 'chair'],
    ['Vice Chair', 'vice_chair'],
    ['vice chairman', 'vice_chair'],
    ['Vice Chairwoman', 'vice_chair'],
    ['Ranking Member', 'ranking_member'],
    ['Ex Officio', 'ex_officio'],
    ['member', 'member'],
    [' Chair ', 'chair'],
  ] as const)('%s is %s with the title kept', (title, role) => {
    expect(normaliseRole(title)).toEqual({ role, roleAsWritten: title.trim() });
  });

  it('no title or a blank one is a member with no title', () => {
    expect(normaliseRole(null)).toEqual({ role: 'member', roleAsWritten: null });
    expect(normaliseRole('  ')).toEqual({ role: 'member', roleAsWritten: null });
  });

  it('any other title is other with the title kept', () => {
    expect(normaliseRole('co-chair')).toEqual({ role: 'other', roleAsWritten: 'co-chair' });
    expect(normaliseRole('Chair of the Subcommittee')).toEqual({
      role: 'other',
      roleAsWritten: 'Chair of the Subcommittee',
    });
  });
});

describe('buildStateCommittees', () => {
  it('a member with a person id in people gets a seat from the one source', () => {
    const out = buildStateCommittees(
      input({ committees: [committee({ members: [member('Fixture One', person(1), 'Chair')] })] }),
    );
    expect(out.committees).toEqual([
      {
        source_key: `openstates:${org(1)}`,
        scope: 'ZZ',
        chamber: 'upper',
        parent_key: null,
        classification: 'committee',
        name: 'Fixture Committee',
        url: 'https://legislature.example/committees/fixture',
        source_url: 'https://legislature.example/committees',
        checked_at: NOW,
      },
    ]);
    expect(out.seats).toEqual([
      {
        source_key: `openstates:${org(1)}|${key(1)}`,
        committee_key: `openstates:${org(1)}`,
        person_key: key(1),
        role: 'chair',
        role_as_written: 'Chair',
        side: null,
        rank: null,
        sources: ['openstates-people'],
        conflict: false,
        checked_at: NOW,
      },
    ]);
    expect(out.report).toMatchObject({ committees: 1, seats: 1, linked: 1, alias_linked: 0 });
    expect(out.unlinked).toEqual([]);
  });

  it('a member whose person id is not in people is counted people_missing and has no seat', () => {
    const out = buildStateCommittees(
      input({ committees: [committee({ members: [member('Fixture Nine', person(9))] })] }),
    );
    expect(out.seats).toEqual([]);
    expect(out.unlinked).toEqual([]);
    expect(out.report).toMatchObject({ people_missing: 1, seats: 0 });
    expect(out.report.by_state.ZZ).toMatchObject({ people_missing: 1 });
  });

  it('a name with no id links through an alias whose person sits in the chamber', () => {
    const out = buildStateCommittees(
      input({
        committees: [committee({ members: [member(' Fixture  Two ', null)] })],
        aliases: aliasFile([{ source_name: 'Fixture Two', person: key(2) }]),
      }),
    );
    expect(out.seats.map((s) => [s.person_key, s.role, s.sources])).toEqual([
      [key(2), 'member', ['openstates-people']],
    ]);
    expect(out.report).toMatchObject({ alias_linked: 1, linked: 0, seats: 1, unlinked: 0 });
  });

  it('the same alias whose person sits in the other chamber does not link', () => {
    const out = buildStateCommittees(
      input({
        committees: [committee({ members: [member('Fixture Three', null)] })],
        aliases: aliasFile([{ source_name: 'Fixture Three', person: key(3) }]),
      }),
    );
    expect(out.seats).toEqual([]);
    expect(out.unlinked).toEqual([
      { state: 'ZZ', committee_key: `openstates:${org(1)}`, name: 'Fixture Three' },
    ]);
    expect(out.report).toMatchObject({ alias_linked: 0, unlinked: 1, alias_outside_chamber: 1 });
  });

  it('an alias on a joint committee links a member of either chamber', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({ chamber: 'legislature', members: [member('Fixture Three', null)] }),
        ],
        aliases: aliasFile([{ source_name: 'Fixture Three', person: key(3) }]),
      }),
    );
    expect(out.seats.map((s) => s.person_key)).toEqual([key(3)]);
  });

  it('an alias matches the exact name only, case kept, never a similar one', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({
            members: [
              member('fixture two', null),
              member('Fixture Twoo', null),
              member('F. Two', null),
            ],
          }),
        ],
        aliases: aliasFile([{ source_name: 'Fixture Two', person: key(2) }]),
      }),
    );
    expect(out.seats).toEqual([]);
    expect(out.unlinked.map((u) => u.name)).toEqual(['F. Two', 'Fixture Twoo', 'fixture two']);
    expect(out.report).toMatchObject({ unlinked: 3, alias_outside_chamber: 0 });
  });

  it("another state's alias file is not used", () => {
    const out = buildStateCommittees(
      input({
        committees: [committee({ members: [member('Fixture Two', null)] })],
        aliases: new Map([['YY', [{ source_name: 'Fixture Two', person: key(2) }]]]),
      }),
    );
    expect(out.seats).toEqual([]);
    expect(out.report.unlinked).toBe(1);
  });

  it('an unlinked name is in unlinked and in no seat', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({
            members: [member('Fixture One', person(1)), member('Fixture Unknown', null)],
          }),
        ],
      }),
    );
    expect(out.seats.map((s) => s.person_key)).toEqual([key(1)]);
    expect(out.unlinked).toEqual([
      { state: 'ZZ', committee_key: `openstates:${org(1)}`, name: 'Fixture Unknown' },
    ]);
    expect(JSON.stringify(out.seats)).not.toContain('Fixture Unknown');
    expect(out.report.by_state.ZZ).toMatchObject({ seats: 1, linked: 1, unlinked: 1 });
  });

  it('a subcommittee carries its parent key', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({ orgId: org(2), classification: 'subcommittee', parentOrgId: org(1) }),
          committee(),
        ],
      }),
    );
    expect(out.committees.map((c) => [c.source_key, c.classification, c.parent_key])).toEqual([
      [`openstates:${org(1)}`, 'committee', null],
      [`openstates:${org(2)}`, 'subcommittee', `openstates:${org(1)}`],
    ]);
    expect(out.report).toMatchObject({ committees: 1, subcommittees: 1 });
  });

  it('a subcommittee whose parent is absent or in another state is dropped with its seats', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({ orgId: org(3), state: 'YY' }),
          committee({
            orgId: org(4),
            classification: 'subcommittee',
            parentOrgId: org(3),
            members: [member('Fixture One', person(1))],
          }),
          committee({ orgId: org(5), classification: 'subcommittee', parentOrgId: org(99) }),
        ],
      }),
    );
    expect(out.committees.map((c) => c.source_key)).toEqual([`openstates:${org(3)}`]);
    expect(out.seats).toEqual([]);
    expect(out.report.parent_missing).toBe(2);
  });

  it('a person listed twice keeps the first seat and is counted', () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({
            members: [member('Fixture One', person(1), 'Chair'), member('Fixture One', person(1))],
          }),
        ],
      }),
    );
    expect(out.seats.map((s) => s.role)).toEqual(['chair']);
    expect(out.report.duplicate_members).toBe(1);
  });

  it("a committee with no https source takes its file's page at the commit, else the tarball", () => {
    const out = buildStateCommittees(
      input({
        committees: [
          committee({ sourceUrl: null, path: "data/zz/committees/upper-Fixture's Committee.yml" }),
          committee({ orgId: org(2), sourceUrl: null, path: null }),
        ],
      }),
    );
    expect(out.committees.map((c) => c.source_url)).toEqual([
      `${COMMIT_URL}/data/zz/committees/upper-Fixture's%20Committee.yml`,
      TARBALL_URL,
    ]);
  });

  it('refuses a Congress or malformed scope', () => {
    const out = buildStateCommittees(
      input({
        committees: [committee({ state: 'US' }), committee({ orgId: org(2), state: 'zz' })],
      }),
    );
    expect(out.committees).toEqual([]);
    expect(out.report.rows_refused).toBe(2);
  });

  it('two runs over the same inputs give the same bytes, sorted by key', () => {
    const committees = [
      committee({
        orgId: org(7),
        members: [member('Fixture Two', person(2)), member('Fixture One', person(1))],
      }),
      committee({ orgId: org(6), members: [member('Fixture Unknown', null)] }),
    ];
    const first = JSON.stringify(buildStateCommittees(input({ committees })));
    const second = JSON.stringify(
      buildStateCommittees(input({ committees: [...committees].reverse() })),
    );
    expect(second).toBe(first);
    const out = buildStateCommittees(input({ committees }));
    expect(out.committees.map((c) => c.source_key)).toEqual([
      `openstates:${org(6)}`,
      `openstates:${org(7)}`,
    ]);
    expect(out.seats.map((s) => s.person_key)).toEqual([key(1), key(2)]);
  });
});

describe('OPENSTATES_CHAMBER_OF_BODY', () => {
  it('maps every state body chamber to its Open States chamber', () => {
    expect(OPENSTATES_CHAMBER_OF_BODY).toEqual({
      senate: 'upper',
      house: 'lower',
      assembly: 'lower',
      legislature: 'legislature',
    });
  });
});
