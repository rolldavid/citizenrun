import {
  insertBlock,
  insertCandidacy,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import { DECLARED_RUNNERS_ON_OFFICE_PAGE } from '@citizenrun/shared/pages/office-running';
import { eachZone } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { countDeclaredRunners, listDeclaredRunners } from './declared-runners.ts';

// E-OFF-10's listing rule (CTL-47): the SQL prefilter and the exact day count in the
// jurisdiction's zone. Every civic row is a factory row.
const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;
// 13:00 on 15 June in Los Angeles, 06:00 on 16 June in Guam, 09:00 on 15 June in Pago Pago.
const GUAM_A_DATE_AHEAD = new Date('2026-06-15T20:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function officeIn(timezone: string) {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', timezone });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, districtId: district.id });
}

/** A public, open declaration of a new user on the office. */
async function listed(officeId: string, overrides: Parameters<typeof insertDeclaration>[1] = {}) {
  return insertDeclaration(testApp.deps.db, { officeId, public: true, ...overrides });
}

/** A public declaration whose election's filing deadline is `deadline`; the election is held 150 days later. */
async function withDeadline(officeId: string, deadline: string) {
  const electionDate = new Date(Date.parse(`${deadline}T00:00:00.000Z`) + 150 * DAY_MS);
  const election = await insertElection(testApp.deps.db, {
    officeId,
    electionDate: electionDate.toISOString().slice(0, 10),
    filingDeadline: deadline,
  });
  return listed(officeId, { electionId: election.id });
}

async function listIds(officeId: string, now: Date, limit = 50): Promise<string[]> {
  const page = await listDeclaredRunners(testApp.deps.db, {
    officeId,
    viewerId: null,
    cursor: null,
    limit,
    media: testApp.deps.storage.media,
    now,
  });
  return page.items.map((item) => item.id);
}

describe('declared runners', () => {
  it('the listing rule', async () => {
    await eachZone(async () => {
      const { db } = testApp.deps;
      const now = testApp.deps.clock.now();
      const office = await officeIn('America/Chicago');
      const shown = await listed(office.id);
      await insertDeclaration(db, { officeId: office.id });
      await listed(office.id, { endedAt: now });
      await listed(office.id, { hiddenAt: now });
      const election = await insertElection(db, { officeId: office.id });
      const person = await insertPerson(db);
      const candidacy = await insertCandidacy(db, { electionId: election.id, personId: person.id });
      await listed(office.id, { candidacyId: candidacy.id });
      const suspended = await insertUser(db, { status: 'suspended', suspendedAt: now });
      await listed(office.id, { userId: suspended.id });
      const deleting = await insertUser(db, { status: 'deleting' });
      await listed(office.id, { userId: deleting.id });
      expect(await listIds(office.id, now)).toEqual([shown.id]);
      expect(await countDeclaredRunners(db, { officeId: office.id, viewerId: null, now })).toBe(1);
    });
  });

  it('a listing past deadline plus 14 days is not shown', async () => {
    await eachZone(async () => {
      const now = GUAM_A_DATE_AHEAD;
      // Los Angeles is on 15 June: 1 June is 14 days past, 31 May is 15.
      const la = await officeIn('America/Los_Angeles');
      const laFourteen = await withDeadline(la.id, '2026-06-01');
      await withDeadline(la.id, '2026-05-31');
      expect(await listIds(la.id, now)).toEqual([laFourteen.id]);
      expect(
        await countDeclaredRunners(testApp.deps.db, { officeId: la.id, viewerId: null, now }),
      ).toBe(1);
      // Guam is already on 16 June: 1 June is 15 days past there, 2 June is 14.
      const guam = await officeIn('Pacific/Guam');
      const guamFourteen = await withDeadline(guam.id, '2026-06-02');
      await withDeadline(guam.id, '2026-06-01');
      expect(await listIds(guam.id, now)).toEqual([guamFourteen.id]);
      expect(
        await countDeclaredRunners(testApp.deps.db, { officeId: guam.id, viewerId: null, now }),
      ).toBe(1);
    });
  });

  it('no election stays listed', async () => {
    await eachZone(async () => {
      const now = testApp.deps.clock.now();
      const office = await officeIn('America/Chicago');
      const row = await listed(office.id, { electionId: null });
      expect(await listIds(office.id, now)).toEqual([row.id]);
    });
  });

  it('order and cursor', async () => {
    await eachZone(async () => {
      const now = testApp.deps.clock.now();
      const office = await officeIn('America/Chicago');
      const base = now.getTime() - 30 * DAY_MS;
      const rows: Array<{ id: string; at: number }> = [];
      for (let index = 0; index < 25; index += 1) {
        // The last two share one announced_at.
        const at = base + Math.min(index, 23) * SECOND_MS;
        const row = await listed(office.id, { announcedAt: new Date(at) });
        rows.push({ id: row.id, at });
      }
      const expected = [...rows]
        .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((row) => row.id);
      const seen: string[] = [];
      const sizes: number[] = [];
      let cursor: string | null = null;
      do {
        const page = await listDeclaredRunners(testApp.deps.db, {
          officeId: office.id,
          viewerId: null,
          cursor,
          limit: 10,
          media: testApp.deps.storage.media,
          now,
        });
        sizes.push(page.items.length);
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
      } while (cursor !== null);
      expect(sizes).toEqual([10, 10, 5]);
      expect(seen).toEqual(expected);
    });
  });

  it('the count is exact at the edge', async () => {
    await eachZone(async () => {
      const now = GUAM_A_DATE_AHEAD;
      // Guam is on 16 June while Pago Pago is on 15 June: both deadlines plus 14 days fall on the
      // edge dates the prefilter cannot decide. 2 June is 14 days past in Guam, 1 June is 15.
      const office = await officeIn('Pacific/Guam');
      for (let index = 0; index < 25; index += 1) {
        await listed(office.id);
      }
      const passing = await withDeadline(office.id, '2026-06-02');
      const failing = await withDeadline(office.id, '2026-06-01');
      expect(
        await countDeclaredRunners(testApp.deps.db, { officeId: office.id, viewerId: null, now }),
      ).toBe(26);
      const ids = await listIds(office.id, now);
      expect(ids).toHaveLength(26);
      expect(ids).toContain(passing.id);
      expect(ids).not.toContain(failing.id);
    });
  });

  describe('the block rule', () => {
    const DIRECTIONS = ['a blocks b', 'b blocks a'] as const;

    /** Established active users A, B and C with the block of `direction` between A and B. */
    async function pair(direction: (typeof DIRECTIONS)[number]) {
      const { db } = testApp.deps;
      const a = await insertUser(db);
      const b = await insertUser(db);
      const c = await insertUser(db);
      await insertBlock(
        db,
        direction === 'a blocks b'
          ? { blockerId: a.id, blockedId: b.id }
          : { blockerId: b.id, blockedId: a.id },
      );
      return { a: a.id, b: b.id, c: c.id };
    }

    async function pageIds(officeId: string, viewerId: string | null, now: Date) {
      const page = await listDeclaredRunners(testApp.deps.db, {
        officeId,
        viewerId,
        cursor: null,
        limit: 50,
        media: testApp.deps.storage.media,
        now,
      });
      return page.items.map((item) => item.id).sort();
    }

    function count(officeId: string, viewerId: string | null, now: Date) {
      return countDeclaredRunners(testApp.deps.db, { officeId, viewerId, now });
    }

    it('a block either way removes the declarer from the page and the count', async () => {
      await eachZone(async () => {
        for (const direction of DIRECTIONS) {
          const now = testApp.deps.clock.now();
          const office = await officeIn('America/Chicago');
          const users = await pair(direction);
          const ofA = await listed(office.id, { userId: users.a });
          const ofB = await listed(office.id, { userId: users.b });
          const ofC = await listed(office.id, { userId: users.c });
          const all = [ofA.id, ofB.id, ofC.id].sort();
          expect(await pageIds(office.id, users.a, now), direction).toEqual(
            [ofA.id, ofC.id].sort(),
          );
          expect(await pageIds(office.id, users.b, now), direction).toEqual(
            [ofB.id, ofC.id].sort(),
          );
          expect(await pageIds(office.id, users.c, now), direction).toEqual(all);
          expect(await pageIds(office.id, null, now), direction).toEqual(all);
          expect(await count(office.id, users.a, now), direction).toBe(2);
          expect(await count(office.id, users.b, now), direction).toBe(2);
          expect(await count(office.id, users.c, now), direction).toBe(3);
          expect(await count(office.id, null, now), direction).toBe(3);
        }
      });
    });

    it('nobody with an account counts more than a visitor, not even those who are not listed', async () => {
      // A public page tells everybody a visitor's number, and zero there is final (D-1201).
      await eachZone(async () => {
        const { db } = testApp.deps;
        const now = testApp.deps.clock.now();
        const office = await officeIn('America/Chicago');
        const election = await insertElection(db, { officeId: office.id });
        const person = await insertPerson(db);
        const candidacy = await insertCandidacy(db, {
          electionId: election.id,
          personId: person.id,
        });
        const unlisted = {
          'hidden by a moderator': { hiddenAt: now },
          'not public': { public: false },
          ended: { endedAt: now },
          'on the ballot': { candidacyId: candidacy.id },
        };
        const viewers: { why: string; id: string }[] = [];
        for (const [why, how] of Object.entries(unlisted)) {
          const user = await insertUser(db);
          await listed(office.id, { userId: user.id, ...how });
          viewers.push({ why, id: user.id });
        }
        const suspended = await insertUser(db, { status: 'suspended', suspendedAt: now });
        await listed(office.id, { userId: suspended.id });
        viewers.push({ why: 'suspended', id: suspended.id });
        expect(await count(office.id, null, now)).toBe(0);
        for (const { why, id } of viewers) {
          expect(await count(office.id, id, now), why).toBe(0);
          expect(await pageIds(office.id, id, now), why).toEqual([]);
        }
      });
    });

    it('an edge row of a blocked declarer is not counted', async () => {
      await eachZone(async () => {
        for (const direction of DIRECTIONS) {
          const now = GUAM_A_DATE_AHEAD;
          // 2 June plus 14 days is an edge date of the count on 15 June in Pago Pago, and passes
          // the exact test on 16 June in Guam.
          const office = await officeIn('Pacific/Guam');
          const users = await pair(direction);
          await listed(office.id, { userId: users.a });
          await listed(office.id, { userId: users.c });
          const electionDate = new Date(Date.parse('2026-06-02T00:00:00.000Z') + 150 * DAY_MS);
          const election = await insertElection(testApp.deps.db, {
            officeId: office.id,
            electionDate: electionDate.toISOString().slice(0, 10),
            filingDeadline: '2026-06-02',
          });
          const edge = await listed(office.id, { userId: users.b, electionId: election.id });
          expect(await pageIds(office.id, users.c, now), direction).toContain(edge.id);
          expect(await count(office.id, users.a, now), direction).toBe(2);
          expect(await count(office.id, users.c, now), direction).toBe(3);
          expect(await count(office.id, users.b, now), direction).toBe(2);
          expect(await count(office.id, null, now), direction).toBe(3);
        }
      });
    });
  });

  it('the office page takes twenty', () => {
    expect(DECLARED_RUNNERS_ON_OFFICE_PAGE).toBe(20);
  });
});
