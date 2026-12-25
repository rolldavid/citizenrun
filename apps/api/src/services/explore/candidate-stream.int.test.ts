import type { Db } from '@citizenrun/db';
import {
  getTestDb,
  insertCandidacy,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertReport,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { candidateStreamPage, mixedCandidatePage } from './candidate-stream.ts';
import type {
  CandidateStreamCursor,
  CandidateStreamPhase,
  MixedCandidateCursor,
} from './candidate-stream.ts';

// L-explore-mix's candidate stream against the same rule worked out here, row by row, from what the
// test inserted: each person's newest candidacy that qualifies in the phase, newest first, ties by id.

const TODAY = '2027-03-05';
const STATES = ['ZX', 'ZY', 'ZZ'] as const;
const ENDED = new Set(['withdrawn', 'disqualified', 'won', 'lost']);
const STATUSES = ['filed', 'qualified', 'on_ballot', 'withdrawn', 'filed', 'lost', 'advanced'];

type Made = {
  id: string;
  personId: string;
  officeId: string;
  districtId: string;
  state: string;
  /** Microseconds, so two candidacies can differ by less than a millisecond. */
  k: string;
  issues: readonly string[];
  /** Whether everything but the phase admits it. */
  open: boolean;
};

let db: Db;
let made: Made[];
let issue: string;

beforeEach(async () => {
  db = getTestDb();
  made = [];
  const [first] = await db.execute<{ id: string }>(
    sql`select id from issues order by sort limit 1`,
    'objects',
  );
  issue = first?.id ?? '';
  const seats: {
    electionIds: [string, string];
    made: Pick<Made, 'officeId' | 'districtId' | 'state' | 'issues'>;
    retired: boolean;
    /** The government ends before the coming election is held (D-1111). */
    ending: boolean;
  }[] = [];
  for (let n = 0; n < 12; n += 1) {
    const state = STATES[n % 3] ?? 'ZX';
    await db.execute(sql`insert into state_rules (state) values (${state}) on conflict do nothing`);
    const ending = n === 3 || n === 10;
    const jurisdiction = await insertJurisdiction(db, {
      state,
      // The last day of a third one is the day of its election, which is still held.
      endedOn: ending ? '2027-11-01' : n === 5 ? '2027-11-02' : null,
    });
    const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id });
    const retired = n === 7;
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      state,
      retiredAt: retired ? new Date('2027-01-01T00:00:00Z') : null,
    });
    const issues = n % 2 === 0 ? [issue] : [];
    await setOfficeIssues(
      db,
      office.id,
      issues.map((issueId) => ({ issueId, relevance: 2 })),
    );
    const past = await insertElection(db, { officeId: office.id, electionDate: '2027-03-04' });
    const coming = await insertElection(db, {
      officeId: office.id,
      electionDate: n % 4 === 0 ? TODAY : '2027-11-02',
    });
    seats.push({
      electionIds: [past.id, coming.id],
      made: { officeId: office.id, districtId: district.id, state, issues },
      retired,
      ending,
    });
  }
  const people: { id: string; shown: boolean }[] = [];
  for (let n = 0; n < 24; n += 1) {
    const rosterOnly = n === 5;
    const retiredAt = n === 11 ? new Date('2027-01-01T00:00:00Z') : null;
    const person = await insertPerson(db, { rosterOnly, retiredAt });
    people.push({ id: person.id, shown: !rosterOnly && retiredAt === null });
  }
  for (let n = 0; n < 72; n += 1) {
    const person = people[n % 24];
    const seat = seats[(n * 5 + Math.floor(n / 24)) % 12];
    if (person === undefined || seat === undefined) {
      throw new Error('No person or seat.');
    }
    const coming = n % 5 !== 0;
    const status = STATUSES[n % STATUSES.length] ?? 'filed';
    const row = await insertCandidacy(db, {
      personId: person.id,
      electionId: seat.electionIds[coming ? 1 : 0],
      status,
    });
    // Many share an instant, and neighbours differ by a microsecond.
    const k = `2027-02-0${String(1 + (n % 2))}T10:00:00.00000${String((n * 7) % 4)}Z`;
    await db.execute(
      sql`update candidacies set created_at = ${k}::timestamptz where id = ${row.id}::uuid`,
    );
    const reported = n % 13 === 0;
    if (reported) {
      await insertReport(db, { targetType: 'candidacy', targetId: row.id, status: 'open' });
    }
    made.push({
      ...seat.made,
      id: row.id,
      personId: person.id,
      k,
      open:
        person.shown && coming && !ENDED.has(status) && !reported && !seat.retired && !seat.ending,
    });
  }
});

/** The stream worked out from the rows the test made. */
function expected(phase: CandidateStreamPhase, homeIds: readonly string[]): Made[] {
  const home = new Set(homeIds);
  const admitted = made.filter((row) => {
    const inScope =
      phase.scope === 'mine'
        ? home.has(row.districtId)
        : phase.scope === 'state'
          ? row.state === phase.state && !(phase.excludeViewerDistricts && home.has(row.districtId))
          : !phase.excludeStates.includes(row.state);
    const onIssue =
      phase.issueIds.length === 0 || row.issues.some((id) => phase.issueIds.includes(id));
    return row.open && inScope && onIssue;
  });
  const sorted = admitted.sort((a, b) =>
    a.k === b.k ? (a.id < b.id ? -1 : 1) : a.k < b.k ? 1 : -1,
  );
  const seen = new Set<string>();
  return sorted.filter((row) => {
    const isNew = !seen.has(row.personId);
    seen.add(row.personId);
    return isNew;
  });
}

describe('candidateStreamPage', () => {
  it("gives each person's newest candidacy that qualifies, newest first, page after page", async () => {
    const homeIds = [...new Set(made.map((row) => row.districtId))].slice(0, 4);
    const nation: CandidateStreamPhase = {
      scope: 'nation',
      state: null,
      excludeViewerDistricts: false,
      excludeStates: [],
      issueIds: [],
    };
    const phases: CandidateStreamPhase[] = [
      nation,
      { ...nation, excludeStates: ['ZX'] },
      { ...nation, issueIds: [issue] },
      { ...nation, issueIds: ['no-such-issue'] },
      { ...nation, scope: 'mine' },
      { ...nation, scope: 'mine', issueIds: [issue] },
      { ...nation, scope: 'state', state: 'ZY' },
      { ...nation, scope: 'state', state: 'ZX', excludeViewerDistricts: true },
      { ...nation, scope: 'state', state: 'ZX', excludeViewerDistricts: true, issueIds: [issue] },
      { ...nation, scope: 'state', state: null },
    ];
    expect(expected(nation, []).length).toBeGreaterThan(10);
    for (const phase of phases) {
      const wanted = expected(phase, homeIds).map(({ id, officeId, k }) => ({ id, officeId, k }));
      for (const take of [1, 3, 50]) {
        const seen: { id: string; officeId: string; k: string }[] = [];
        let cursor: CandidateStreamCursor | null = null;
        for (;;) {
          const rows = await candidateStreamPage(
            db,
            { districtIds: homeIds },
            phase,
            cursor,
            take,
            TODAY,
          );
          expect(rows.length).toBeLessThanOrEqual(take);
          seen.push(...rows.map(({ id, officeId, k }) => ({ id, officeId, k })));
          const last = rows.at(-1);
          if (rows.length < take || last === undefined) {
            break;
          }
          cursor = { k: last.k, id: last.id };
        }
        expect(seen, `${JSON.stringify(phase)} by ${String(take)}`).toEqual(wanted);
      }
    }
  });
});

describe('mixedCandidatePage', () => {
  it('gives each candidacy of the stream once, whatever is filed while it is read', async () => {
    const nation: CandidateStreamPhase = {
      scope: 'nation',
      state: null,
      excludeViewerDistricts: false,
      excludeStates: [],
      issueIds: [],
    };
    const wanted = expected(nation, []).map((row) => row.id);
    const seen: string[] = [];
    let cursor: MixedCandidateCursor | null = null;
    let later: string | undefined;
    for (;;) {
      const page = await mixedCandidatePage(db, nation, cursor, 5, TODAY);
      // Two cards at a time, as a page of the grid places them.
      const placed = page.rows.slice(0, 2);
      seen.push(...placed.map((row) => row.id));
      cursor = placed.at(-1)?.at ?? cursor;
      if (page.rows.length <= placed.length && !page.more) {
        break;
      }
      if (later === undefined) {
        const open = made.find((row) => row.id === wanted[0]);
        const election = await insertElection(db, {
          officeId: open?.officeId ?? '',
          electionDate: '2027-12-07',
        });
        later = (
          await insertCandidacy(db, {
            electionId: election.id,
            status: 'filed',
            createdAt: new Date('2027-12-01T00:00:00.000Z'),
          })
        ).id;
      }
    }
    expect(seen).toHaveLength(wanted.length);
    expect([...seen].sort()).toEqual([...wanted].sort());
    const again = await mixedCandidatePage(db, nation, null, 5, TODAY);
    expect(again.rows.map((row) => row.id)).toContain(later);
  });
});
