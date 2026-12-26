import {
  captureStatements,
  insertCandidacy,
  insertElection,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertUser,
  setUserIssues,
} from '@citizenrun/db/testing';
import { CandidacyViewPageSchema, OfficeDetailSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { officeMoneyScopeOf } from '../funding/office-scope.ts';
import { earlyInMinute } from '../funding/testing/routes.ts';
import {
  insertCoveredCycle,
  insertFederalScope,
  turnFundingOn,
} from '../funding/testing/worked-examples.ts';
import {
  insertFormerSenator,
  insertM16RecordFixture,
  insertRecordFixture,
} from '../records/testing/record-fixture.ts';
import { insertM16FundingFixture } from '../funding/testing/m16-funding-fixture.ts';
import type { RecordFixture } from '../records/testing/record-fixture.ts';
import { officeFundingPointer, officeRecordPointers } from './record-pointers.ts';

// The one Funding pointer of an office page (CTL-112).

type RecordContext = Parameters<typeof officeFundingPointer>[1];

const ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: false, topicLinesOn: false },
  scopeRules: new Map(),
  moneyScopes: new Map([['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }]]),
};
const OFF: RecordContext = {
  ...ON,
  switches: { fundingOn: false, recordsOn: false, topicLinesOn: false },
};

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
});

function today(): string {
  return testApp.deps.clock.now().toISOString().slice(0, 10);
}

/** An office with a covered holder and two covered candidates in an upcoming election. */
async function officeWithPeople(officeTypeId = 'us-house') {
  const db = testApp.deps.db;
  const office = await insertOffice(db, { officeTypeId });
  const election = await insertElection(db, { officeId: office.id });
  const people = [];
  for (let index = 0; index < 3; index += 1) {
    const person = await insertPerson(db);
    const ref = { id: person.id, sourceKey: person.sourceKey };
    if (index === 0) {
      await insertOfficeholder(db, { personId: person.id, officeId: office.id });
    } else {
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
    }
    people.push({ person, ref });
  }
  for (const { ref } of people) {
    await insertCoveredCycle(db, ref);
  }
  return { office, election, people };
}

describe('officeFundingPointer', () => {
  it('a federal office gives every person the same pointer', async () => {
    const { office } = await officeWithPeople();
    expect(
      await officeFundingPointer(testApp.deps.db, ON, {
        id: office.id,
        moneyScope: 'federal',
        today: today(),
      }),
    ).toEqual({ cycle: 2026 });
  });

  it('a state office gives none', async () => {
    const { office } = await officeWithPeople('attorney-general');
    expect(
      await officeFundingPointer(testApp.deps.db, ON, {
        id: office.id,
        moneyScope: 'ZZ',
        today: today(),
      }),
    ).toBeNull();
  });

  it('differing default periods give a null cycle', async () => {
    const db = testApp.deps.db;
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const election = await insertElection(db, { officeId: office.id });
    const late = await insertPerson(db);
    const early = await insertPerson(db);
    for (const person of [late, early]) {
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
    }
    await insertCoveredCycle(db, { id: late.id, sourceKey: late.sourceKey });
    const earlyRef = { id: early.id, sourceKey: early.sourceKey };
    await insertCoveredCycle(db, earlyRef, { cycle: 2024, windowFirstCycle: 2024 });
    await insertCoveredCycle(db, earlyRef, { windowFirstCycle: 2024, campaignReportFiled: false });
    expect(
      await officeFundingPointer(db, ON, { id: office.id, moneyScope: 'federal', today: today() }),
    ).toEqual({ cycle: null });
  });

  it('a withdrawn candidate is not among the people the pointer reads', async () => {
    const db = testApp.deps.db;
    const { office, election } = await officeWithPeople();
    const withdrawn = await insertPerson(db);
    await insertCandidacy(db, {
      personId: withdrawn.id,
      electionId: election.id,
      status: 'withdrawn',
    });
    expect(
      await officeFundingPointer(db, ON, { id: office.id, moneyScope: 'federal', today: today() }),
    ).toEqual({ cycle: 2026 });
  });

  it('the candidates list gives the same pointer as the office page', async () => {
    const { office } = await officeWithPeople();
    await insertFederalScope(testApp.deps.db);
    await turnFundingOn(testApp);
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}`)).json(),
    );
    const page = CandidacyViewPageSchema.parse(
      await (
        await testApp.request.get(`/v1/offices/${office.id}/candidates`, { query: { limit: '1' } })
      ).json(),
    );
    const next = CandidacyViewPageSchema.parse(
      await (
        await testApp.request.get(`/v1/offices/${office.id}/candidates`, {
          query: { limit: '1', cursor: page.nextCursor ?? '' },
        })
      ).json(),
    );
    const pointers = [
      ...detail.officeholders.map((h) => h.fundingPointer),
      ...detail.candidates.map((c) => c.fundingPointer),
      ...page.items.map((c) => c.fundingPointer),
      ...next.items.map((c) => c.fundingPointer),
    ];
    expect(pointers).toHaveLength(5);
    for (const pointer of pointers) {
      expect(pointer).toEqual({ cycle: 2026 });
    }
  });

  it('the switch off gives none', async () => {
    const { office } = await officeWithPeople();
    expect(
      await officeFundingPointer(testApp.deps.db, OFF, {
        id: office.id,
        moneyScope: 'federal',
        today: today(),
      }),
    ).toBeNull();
  });
});

// The record pointer of each person an office page lists (PC12C-12).
describe('officeFundingPointer, state offices', () => {
  const STATES: RecordContext = {
    ...ON,
    moneyScopes: new Map([
      ['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }],
      ['WA', { loadedCycles: [2025, 2026], topicLinesLive: false }],
      ['LA', { loadedCycles: [2024], topicLinesLive: false }],
      ['ZZ', { loadedCycles: [2024], topicLinesLive: false }],
    ]),
  };

  async function pointer(ctx: RecordContext, id: string, level = 'state') {
    const { db } = testApp.deps;
    const [office] = await db.execute<{ state: string }>(
      sql`select state::text as state from offices where id = ${id}::uuid`,
      'objects',
    );
    const moneyScope = await officeMoneyScopeOf(db, ctx, { id, level, state: office?.state ?? '' });
    return officeFundingPointer(db, ctx, { id, moneyScope, today: today() });
  }

  it('a state office in a loaded state scope gives every person the same pointer', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    expect(await pointer(STATES, m.zzOfficeId)).toEqual({ cycle: 2024 });
    expect(await pointer(STATES, m.laOfficeId)).toEqual({ cycle: 2024 });
    // The WA office lists only its seated legislator (the person with both scopes holds no seat there).
    expect(await pointer(STATES, m.waOfficeId)).toEqual({ cycle: 2026 });
  });

  it('a state office none of whose people has a person-cycle there gives none', async () => {
    await insertM16FundingFixture(testApp.deps.db);
    const [wa] = await testApp.deps.db.execute<{ id: string }>(
      sql`select jurisdiction_id as id from offices where state = 'WA' limit 1`,
      'objects',
    );
    const office = await insertOffice(testApp.deps.db, {
      jurisdictionId: wa?.id ?? '',
      officeTypeId: 'state-senate',
    });
    const person = await insertPerson(testApp.deps.db);
    await insertOfficeholder(testApp.deps.db, { personId: person.id, officeId: office.id });
    expect(await pointer(STATES, office.id)).toBeNull();
  });

  it('a state office whose scope is not loaded gives none', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    const federalOnly: RecordContext = { ...STATES, moneyScopes: ON.moneyScopes };
    expect(await pointer(federalOnly, m.zzOfficeId)).toBeNull();
    expect(await pointer({ ...STATES, switches: OFF.switches }, m.zzOfficeId)).toBeNull();
  });

  it('a local office gives none', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    const [zz] = await testApp.deps.db.execute<{ id: string }>(
      sql`select jurisdiction_id as id from offices where id = ${m.zzOfficeId}::uuid`,
      'objects',
    );
    const council = await insertOffice(testApp.deps.db, {
      jurisdictionId: zz?.id ?? '',
      officeTypeId: 'city-council',
    });
    // The ZZ candidate A also holds the local seat; their person-cycles are of the state office.
    await insertOfficeholder(testApp.deps.db, {
      personId: m.race.candidateA.id,
      officeId: council.id,
    });
    expect(await pointer(STATES, council.id, 'local')).toBeNull();
  });

  it('a federal office is unchanged', async () => {
    await insertM16FundingFixture(testApp.deps.db);
    const { office } = await officeWithPeople();
    expect(await pointer(STATES, office.id, 'federal')).toEqual({ cycle: 2026 });
  });

  it('a state office costs the same statements whatever the number of people', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    const two = await captureStatements(() => pointer(STATES, m.zzOfficeId));
    expect(two.result).toEqual({ cycle: 2024 });
    for (let index = 0; index < 3; index += 1) {
      const person = await insertPerson(testApp.deps.db);
      await insertCandidacy(testApp.deps.db, {
        personId: person.id,
        electionId: m.race.electionId,
      });
    }
    const five = await captureStatements(() => pointer(STATES, m.zzOfficeId));
    // The new candidates have no covered period, so no period is shared.
    expect(five.result).toEqual({ cycle: null });
    expect(five.statements.length).toBe(two.statements.length);
  });
});

describe('officeRecordPointers', () => {
  const DIRECTED: RecordContext = {
    switches: { fundingOn: false, recordsOn: true, topicLinesOn: false },
    scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
    moneyScopes: new Map(),
  };
  const LISTED: RecordContext = {
    ...DIRECTED,
    scopeRules: new Map([['US', { lists: 'on', directions: 'off' }]]),
  };
  /** A second issue of the reference list, which no fixture family covers. */
  const OTHER_ISSUE = 'climate';

  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(testApp.deps.db);
  });

  async function viewerWithPicks(issueIds: readonly string[]): Promise<string> {
    const user = await insertUser(testApp.deps.db);
    await setUserIssues(
      testApp.deps.db,
      user.id,
      issueIds.map((issueId) => ({ issueId, starred: false })),
    );
    return user.id;
  }

  it('only a person in a directed body gets a pointer', async () => {
    const db = testApp.deps.db;
    const outsider = await insertPerson(db);
    const personIds = [f.member.id, f.other.id, f.candidate.id, outsider.id];
    const pointers = await officeRecordPointers(db, DIRECTED, { personIds, viewerId: null });
    expect(personIds.map((id) => pointers.get(id))).toEqual([
      { countedVotes: 6, issuesCounted: null },
      { countedVotes: 6, issuesCounted: null },
      null,
      null,
    ]);
    const listed = await officeRecordPointers(db, LISTED, { personIds, viewerId: null });
    expect(personIds.map((id) => listed.get(id))).toEqual([null, null, null, null]);
  });

  it("issues counted are the viewer's picks with a counted family", async () => {
    const db = testApp.deps.db;
    const both = await viewerWithPicks([f.issueId, OTHER_ISSUE]);
    const other = await viewerWithPicks([OTHER_ISSUE]);
    const pointerFor = async (viewerId: string) =>
      (await officeRecordPointers(db, DIRECTED, { personIds: [f.member.id], viewerId })).get(
        f.member.id,
      );
    expect(await pointerFor(both)).toEqual({ countedVotes: 6, issuesCounted: 1 });
    expect(await pointerFor(other)).toEqual({ countedVotes: 6, issuesCounted: 0 });
  });

  it('a logged-out viewer gets a null issue count', async () => {
    const db = testApp.deps.db;
    const noPicks = await viewerWithPicks([]);
    for (const viewerId of [null, noPicks]) {
      const pointers = await officeRecordPointers(db, DIRECTED, {
        personIds: [f.member.id],
        viewerId,
      });
      expect(pointers.get(f.member.id)).toEqual({ countedVotes: 6, issuesCounted: null });
    }
  });

  it('a page of 20 people costs the same statements as a page of 1', async () => {
    const db = testApp.deps.db;
    const viewerId = await viewerWithPicks([f.issueId]);
    const page = [f.member.id, f.other.id];
    while (page.length < 20) {
      const holder = await insertPerson(db);
      await insertOfficeholder(db, { personId: holder.id, officeId: f.officeId });
      page.push(holder.id);
    }
    const one = await captureStatements(() =>
      officeRecordPointers(db, DIRECTED, { personIds: [f.member.id], viewerId }),
    );
    const twenty = await captureStatements(() =>
      officeRecordPointers(db, DIRECTED, { personIds: page, viewerId }),
    );
    expect(twenty.result.get(f.other.id)).toEqual({ countedVotes: 6, issuesCounted: 1 });
    // A holder in the directed body with no counted vote points to none.
    expect(twenty.result.get(page[19] ?? '')).toEqual({ countedVotes: 0, issuesCounted: 0 });
    expect(twenty.statements).toHaveLength(one.statements.length);
  });
});

describe('officeRecordPointers: earlier offices', () => {
  it("an earlier office's votes give no pointer", async () => {
    const db = testApp.deps.db;
    const m = await insertM16RecordFixture(db);
    const former = await insertFormerSenator(db, m, 'Former Senator');
    const ctx: RecordContext = {
      switches: { fundingOn: false, recordsOn: true, topicLinesOn: false },
      scopeRules: new Map([
        ['US', { lists: 'on', directions: 'on' }],
        ['ZZ', { lists: 'on', directions: 'on' }],
      ]),
      moneyScopes: new Map(),
    };
    const pointers = await officeRecordPointers(db, ctx, {
      personIds: [former.id, m.member.id],
      viewerId: null,
    });
    expect(pointers.get(former.id)).toBeNull();
    expect(pointers.get(m.member.id)).toEqual({ countedVotes: 6, issuesCounted: null });
  });
});
