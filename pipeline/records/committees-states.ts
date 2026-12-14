// State committees and their seats from the openstates/people committee files
// (PIPE-records-committees). A member is linked by the Open States person id the file gives, or,
// where the file gives only a name, by an exact entry of the state's reviewed alias file
// (DATA-records-aliases) whose person sits in the committee's chamber; any other name produces no
// seat and is counted and queued, never matched by similarity. One source stands alone, so every
// seat carries the one source id and `conflict` false (R3). Pure: no fetch, no file, no clock.
import { BCommitteeSeatSchema, SOURCE_URL_MAX, parseSafeUrl } from '@citizenrun/shared';
import type { BCommitteeSeat, COMMITTEE_ROLES } from '@citizenrun/shared';
import { committeeKey, committeeSeatKey } from '@citizenrun/shared/record';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files-records.ts';
import type { StateCommittee } from '../sources/openstates-committees.ts';

/** The data/sources.yaml id every state seat lists. */
export const STATE_COMMITTEE_SOURCE_ID = 'openstates-people';

export type SeatRole = (typeof COMMITTEE_ROLES)[number];
export type StateChamber = StateCommittee['chamber'];

/** B-legislative_committees: one state committee or subcommittee as its file writes it. */
export type StateCommitteeRow = {
  readonly source_key: string;
  readonly scope: string;
  readonly chamber: StateChamber;
  readonly parent_key: string | null;
  readonly classification: 'committee' | 'subcommittee';
  readonly name: string;
  readonly url: string | null;
  readonly source_url: string;
  readonly checked_at: string;
};

/** A reviewed alias file of DATA-records-aliases. */
export type AliasFile = RecordsAliasesFile;

/** A committee member the run could not link: queued, never written to a bundle. */
export type UnlinkedEntry = {
  readonly state: string;
  readonly committee_key: string;
  /** A public official's name as the committee file prints it. */
  readonly name: string;
};

export type StateCommitteeCounts = {
  committees: number;
  subcommittees: number;
  seats: number;
  /** Seats linked by the file's person id. */
  linked: number;
  /** Seats linked by a reviewed alias. */
  alias_linked: number;
  /** Names with no person id and no usable alias: no seat. */
  unlinked: number;
  /** Of `unlinked`: an alias exists but its person does not sit in the committee's chamber. */
  alias_outside_chamber: number;
  /** A person id, or an alias's person, that is not a key of the full bundle's people. */
  people_missing: number;
  /** Subcommittees dropped, with their seats, because their parent is not in the state's part. */
  parent_missing: number;
  /** A second entry for a person already seated on the committee. */
  duplicate_members: number;
  /** Rows the bundle's row checks refuse. */
  rows_refused: number;
};

export type StateCommitteeReport = StateCommitteeCounts & {
  /** The same counts per upper-case state code. */
  readonly by_state: Readonly<Record<string, StateCommitteeCounts>>;
};

export type StateCommitteesInput = {
  readonly committees: readonly StateCommittee[];
  /** The full bundle's people keys. */
  readonly people: ReadonlySet<string>;
  /** Reviewed alias files by upper-case state code. */
  readonly aliases: ReadonlyMap<string, AliasFile>;
  /** Current members' person keys by `chamberMembersKey(state, chamber)`. */
  readonly currentChamberMembers: ReadonlyMap<string, ReadonlySet<string>>;
  /** The tarball's URL: the source of a committee read from no repository file. */
  readonly tarballUrl: string;
  /** The repository's page base at the recorded commit (`repositoryCommitUrl`). */
  readonly commitUrl: string;
  /** The run's instant, `YYYY-MM-DDTHH:MM:SS.sssZ`. */
  readonly now: string;
};

export type StateCommitteesOutput = {
  readonly committees: StateCommitteeRow[];
  readonly seats: BCommitteeSeat[];
  readonly unlinked: UnlinkedEntry[];
  readonly report: StateCommitteeReport;
};

/** The key of `currentChamberMembers` for a state's chamber, in Open States' terms. */
export function chamberMembersKey(state: string, chamber: StateChamber): string {
  return `${state.toUpperCase()}:${chamber}`;
}

/** The Open States chamber of a state record body's chamber, for building `currentChamberMembers`. */
export const OPENSTATES_CHAMBER_OF_BODY: Readonly<Record<string, StateChamber>> = Object.freeze({
  senate: 'upper',
  house: 'lower',
  assembly: 'lower',
  legislature: 'legislature',
});

const ROLE_AS_WRITTEN_MAX = 120; // B-committee_seats role_as_written

const ROLE_BY_TITLE: Readonly<Record<string, SeatRole>> = Object.freeze({
  chair: 'chair',
  chairman: 'chair',
  chairwoman: 'chair',
  'vice chair': 'vice_chair',
  'vice chairman': 'vice_chair',
  'vice chairwoman': 'vice_chair',
  'ranking member': 'ranking_member',
  'ex officio': 'ex_officio',
  member: 'member',
});

/**
 * A seat's role from the source's title, case-insensitive and trimmed: the chair, vice chair,
 * ranking member and ex officio titles, `member` or no title as `member`, anything else `other`.
 * The title as written is always kept, unless it is longer than the column allows.
 */
export function normaliseRole(title: string | null): {
  role: SeatRole;
  roleAsWritten: string | null;
} {
  const written = title?.replace(/\s+/gu, ' ').trim() ?? '';
  if (written === '') {
    return { role: 'member', roleAsWritten: null };
  }
  return {
    role: ROLE_BY_TITLE[written.toLowerCase()] ?? 'other',
    roleAsWritten: written.length <= ROLE_AS_WRITTEN_MAX ? written : null,
  };
}

function zeroCounts(): StateCommitteeCounts {
  return {
    committees: 0,
    subcommittees: 0,
    seats: 0,
    linked: 0,
    alias_linked: 0,
    unlinked: 0,
    alias_outside_chamber: 0,
    people_missing: 0,
    parent_missing: 0,
    duplicate_members: 0,
    rows_refused: 0,
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function safeHttps(url: string): string | null {
  const parsed = parseSafeUrl(url, SOURCE_URL_MAX);
  return parsed !== null && parsed.url.startsWith('https://') ? parsed.url : null;
}

/** The chambers whose members may hold a seat linked by alias on a committee of `chamber`. */
function aliasChambers(state: string, chamber: StateChamber): string[] {
  return chamber === 'legislature'
    ? [
        chamberMembersKey(state, 'upper'),
        chamberMembersKey(state, 'lower'),
        chamberMembersKey(state, 'legislature'),
      ]
    : [chamberMembersKey(state, chamber)];
}

/** The committees whose parent chain stays inside the input and the state. */
function keptCommittees(committees: readonly StateCommittee[]): {
  kept: StateCommittee[];
  dropped: StateCommittee[];
} {
  const byId = new Map(committees.map((c) => [c.orgId, c]));
  const kept = new Set(committees.map((c) => c.orgId));
  for (let changed = true; changed;) {
    changed = false;
    for (const c of committees) {
      if (!kept.has(c.orgId) || c.parentOrgId === null) {
        continue;
      }
      const parent = byId.get(c.parentOrgId);
      if (parent === undefined || !kept.has(parent.orgId) || parent.state !== c.state) {
        kept.delete(c.orgId);
        changed = true;
      }
    }
  }
  return {
    kept: committees.filter((c) => kept.has(c.orgId)),
    dropped: committees.filter((c) => !kept.has(c.orgId)),
  };
}

/** The committee's source: its first https source, else its file's page at the commit. */
function committeeSourceUrl(c: StateCommittee, input: StateCommitteesInput): string | null {
  if (c.sourceUrl !== null) {
    return safeHttps(c.sourceUrl);
  }
  if (c.path === null) {
    return safeHttps(input.tarballUrl);
  }
  const path = c.path.split('/').map(encodeURIComponent).join('/');
  return safeHttps(`${input.commitUrl}/${path}`);
}

/**
 * The committee and seat rows of the state committee files, the names left unlinked and the run's
 * counts. Output rows are sorted by key, so two runs over the same input give the same bytes.
 */
export function buildStateCommittees(input: StateCommitteesInput): StateCommitteesOutput {
  const total = zeroCounts();
  const byState = new Map<string, StateCommitteeCounts>();
  const countsOf = (state: string): StateCommitteeCounts => {
    let counts = byState.get(state);
    if (counts === undefined) {
      counts = zeroCounts();
      byState.set(state, counts);
    }
    return counts;
  };
  const bump = (state: string, name: keyof StateCommitteeCounts): void => {
    total[name] += 1;
    countsOf(state)[name] += 1;
  };

  const inScope = input.committees.filter((c) => {
    if (/^[A-Z]{2}$/.test(c.state) && c.state !== 'US') {
      return true;
    }
    total.rows_refused += 1;
    return false;
  });
  const { kept, dropped } = keptCommittees(inScope);
  for (const c of dropped) {
    bump(c.state, 'parent_missing');
  }

  const committees: StateCommitteeRow[] = [];
  const seats = new Map<string, BCommitteeSeat>();
  const unlinked: UnlinkedEntry[] = [];
  for (const c of kept) {
    const key = committeeKey({ openstatesOrgId: c.orgId });
    const sourceUrl = committeeSourceUrl(c, input);
    if (sourceUrl === null) {
      bump(c.state, 'rows_refused');
      continue;
    }
    committees.push({
      source_key: key,
      scope: c.state,
      chamber: c.chamber,
      parent_key: c.parentOrgId === null ? null : committeeKey({ openstatesOrgId: c.parentOrgId }),
      classification: c.classification,
      name: c.name,
      url: c.url === null ? null : safeHttps(c.url),
      source_url: sourceUrl,
      checked_at: input.now,
    });
    bump(c.state, c.classification === 'subcommittee' ? 'subcommittees' : 'committees');

    const aliasFile = input.aliases.get(c.state) ?? [];
    const chambers = aliasChambers(c.state, c.chamber);
    for (const member of c.members) {
      let personKey: string;
      let basis: 'linked' | 'alias_linked';
      if (member.personId !== null) {
        personKey = `openstates:${member.personId}`;
        basis = 'linked';
      } else {
        const wanted = aliasNameKey(member.name);
        const alias = aliasFile.find((entry) => aliasNameKey(entry.source_name) === wanted);
        const sits =
          alias !== undefined &&
          chambers.some((k) => input.currentChamberMembers.get(k)?.has(alias.person) === true);
        if (alias === undefined || !sits) {
          if (alias !== undefined) {
            bump(c.state, 'alias_outside_chamber');
          }
          bump(c.state, 'unlinked');
          unlinked.push({ state: c.state, committee_key: key, name: member.name });
          continue;
        }
        personKey = alias.person;
        basis = 'alias_linked';
      }
      if (!input.people.has(personKey)) {
        bump(c.state, 'people_missing');
        continue;
      }
      const seatKey = committeeSeatKey(key, personKey);
      if (seats.has(seatKey)) {
        bump(c.state, 'duplicate_members');
        continue;
      }
      const { role, roleAsWritten } = normaliseRole(member.role);
      const seat = BCommitteeSeatSchema.safeParse({
        source_key: seatKey,
        committee_key: key,
        person_key: personKey,
        role,
        role_as_written: roleAsWritten,
        side: null,
        rank: null,
        sources: [STATE_COMMITTEE_SOURCE_ID],
        conflict: false,
        checked_at: input.now,
      });
      if (!seat.success) {
        bump(c.state, 'rows_refused');
        continue;
      }
      seats.set(seatKey, seat.data);
      bump(c.state, 'seats');
      bump(c.state, basis);
    }
  }

  committees.sort((a, b) => byteOrder(a.source_key, b.source_key));
  unlinked.sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.committee_key, b.committee_key) ||
      byteOrder(a.name, b.name),
  );
  const states = [...byState.keys()].sort(byteOrder);
  return {
    committees,
    seats: [...seats.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    unlinked,
    report: {
      ...total,
      by_state: Object.fromEntries(states.map((state) => [state, countsOf(state)])),
    },
  };
}
