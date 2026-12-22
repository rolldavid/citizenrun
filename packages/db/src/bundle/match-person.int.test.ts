import { decideFilingMatch, newId, parseName } from '@citizenrun/shared';
import { NAME_PAIR_NICKNAMES, NAME_PAIRS } from '@citizenrun/shared/testing';
import type { NamePairFixture } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertCandidacy,
  insertGivenNameAlias,
  insertOfficeholder,
  insertPerson,
  insertPersonAlias,
  insertPersonMerge,
} from '../testing/index.ts';
import { fixtureFiling, zzElection } from './match.fixtures.ts';
import type { ZzElection } from './match.fixtures.ts';
import {
  filingName,
  filingNameFromRaw,
  loadNicknamePairs,
  poolCandidates,
} from './match-person.ts';

// TEST-filing-matcher, database part: name keys, the pool of L-filing-match-pool and the
// candidates it gives, over the name-pair fixture (D-291).

const TODAY = '2027-01-15';

let db: Db;

beforeEach(() => {
  db = getTestDb();
});

/** A filings row whose raw name and parts are the parsed name. */
function filingOf(name: string): ReturnType<typeof fixtureFiling> {
  const parts = parseName(name);
  return fixtureFiling({
    raw: {
      name,
      first_name: parts.first,
      middle_name: parts.middle,
      last_name: parts.last,
      suffix: parts.suffix,
    },
  });
}

/** A live person with the parsed parts of `name`. */
async function personNamed(name: string): Promise<string> {
  const parts = parseName(name);
  const person = await insertPerson(db, {
    name,
    firstName: parts.first,
    middleName: parts.middle,
    lastName: parts.last,
    suffix: parts.suffix,
  });
  return person.id;
}

/** An office of the same jurisdiction as `zz`, with an election. */
async function otherOffice(zz: ZzElection): Promise<ZzElection> {
  return zzElection(db, { today: TODAY, jurisdictionId: zz.jurisdictionId, window: 'none' });
}

async function candidatesFor(zz: ZzElection, filing: ReturnType<typeof fixtureFiling>) {
  const name = await filingName(db, filing);
  const pairs = await loadNicknamePairs(db);
  return poolCandidates(db, { officeId: zz.officeId, name, pairs });
}

describe('name keys', () => {
  it('os_name_key lower-cases, removes accents and punctuation and collapses spaces', async () => {
    const [row] = await db.execute<{ a: string; b: string; c: string; d: string | null }>(
      sql`select os_name_key('José', 'O''Brien-García') as a,
                 os_name_key('  Mary   Jo ', 'Smith') as b,
                 os_name_key('J.R.', 'Smith!') as c,
                 os_name_key(null, null) as d`,
      'objects',
    );
    // D-1020: a hyphen reads as a space; an apostrophe joins.
    expect(row).toEqual({ a: 'jose obrien garcia', b: 'mary jo smith', c: 'jr smith', d: null });
  });

  it('filingName reads the keys from the database and the nickname from the raw name', async () => {
    const name = await filingName(
      db,
      fixtureFiling({
        raw: {
          name: 'Robert "Bob" Smith',
          first_name: 'Robert',
          last_name: 'Smith',
          suffix: 'iii',
        },
      }),
    );
    expect(name).toMatchObject({
      key: 'robert smith',
      lastKey: 'smith',
      firstKey: 'robert',
      nickname: 'Bob',
      suffix: 'iii',
      rawName: 'Robert "Bob" Smith',
    });
    const odd = await filingName(db, fixtureFiling({ raw: { suffix: 'esq' } }));
    expect(odd.suffix).toBeNull();
  });
});

describe('poolCandidates', () => {
  it('the pool is the jurisdiction', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const sibling = await otherOffice(zz);
    const elsewhere = await zzElection(db, { today: TODAY, window: 'none' });
    const holder = await personNamed('Jane Holder');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: holder });
    const runner = await personNamed('Jane Runner');
    await insertCandidacy(db, { personId: runner, electionId: sibling.electionId });
    const outsider = await personNamed('Jane Outsider');
    await insertCandidacy(db, { personId: outsider, electionId: elsewhere.electionId });
    const retired = await personNamed('Jane Retired');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: retired });
    await db.execute(sql`update people set retired_at = now() where id = ${retired}::uuid`);
    const merged = await personNamed('Jane Merged');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: merged });
    await db.execute(
      sql`update people set merged_into = ${holder}::uuid, retired_at = now() where id = ${merged}::uuid`,
    );
    const candidates = await candidatesFor(zz, filingOf('Jane Holder'));
    const byId = new Map(candidates.map((c) => [c.personId, c]));
    expect([...byId.keys()].sort()).toEqual([holder, runner].sort());
    expect(byId.get(holder)?.sameOffice).toBe(true);
    expect(byId.get(runner)?.sameOffice).toBe(false);
    expect(byId.get(holder)).toMatchObject({ nameSim: 1, lastSim: 1, firstSim: 1, sameLast: true });
    expect(candidates.every((c) => c.sameJurisdiction)).toBe(true);
  });

  describe('every fixture pair against the database', () => {
    async function poolFor(fixture: NamePairFixture): Promise<ZzElection> {
      const zz = await zzElection(db, { today: TODAY });
      if (fixture.person === null) {
        return zz;
      }
      const seat = fixture.sameOffice ? zz : await otherOffice(zz);
      const count = fixture.twoPeople ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        const personId = await personNamed(fixture.person);
        await insertOfficeholder(db, { officeId: seat.officeId, personId });
        if (fixture.notSamePerson) {
          await insertPersonMerge(db, {
            kind: 'split',
            fromPersonId: personId,
            moved: {
              candidacy_ids: [],
              officeholder_ids: [],
              aliases: [fixture.filing],
              follower_ids: [],
              tag_post_ids: [],
              claim_id: null,
            },
          });
        }
      }
      return zz;
    }

    for (const fixture of NAME_PAIRS) {
      it(`row ${String(fixture.id)}: ${fixture.filing} is ${fixture.expected}`, async () => {
        for (const pair of NAME_PAIR_NICKNAMES) {
          const [canonical = '', alias = ''] = pair.split('|');
          await insertGivenNameAlias(db, { canonical, alias, source: 'nicknames' });
        }
        const zz = await poolFor(fixture);
        const decision = decideFilingMatch(await candidatesFor(zz, filingOf(fixture.filing)));
        expect(decision.decision).toBe(fixture.expected);
        if (decision.decision === 'queue') {
          for (const suggestion of decision.suggested) {
            expect(suggestion.reasons).toEqual(fixture.reasons);
          }
        }
      });
    }
  });

  it('an alias hit', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const person = await personNamed('Robert Smith');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: person });
    await insertPersonAlias(db, { personId: person, alias: 'Smith, Bob' });
    const [candidate] = await candidatesFor(zz, filingOf('Bob Smith'));
    expect(candidate).toMatchObject({ personId: person, aliasHit: true });
    const [none] = await candidatesFor(zz, filingOf('Bobby Smith'));
    expect(none?.aliasHit).toBe(false);
  });

  it('a split pair is not the same person', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const kept = await personNamed('John Smith');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: kept });
    const splitOut = await personNamed('John Smith');
    await insertPersonMerge(db, {
      id: newId(),
      kind: 'split',
      fromPersonId: kept,
      toPersonId: splitOut,
      moved: {
        candidacy_ids: [],
        officeholder_ids: [],
        aliases: ['john  SMITH'],
        follower_ids: [],
        tag_post_ids: [],
        claim_id: null,
      },
    });
    const candidates = await candidatesFor(zz, filingOf('John Smith'));
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ personId: kept, notSamePerson: true });
    expect(decideFilingMatch(candidates)).toEqual({ decision: 'new' });
  });

  it('admin nickname pairs count', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const person = await personNamed('William Johnson');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: person });
    const [before] = await candidatesFor(zz, filingOf('Bill Johnson'));
    expect(before?.nicknameHit).toBe(false);
    await insertGivenNameAlias(db, { canonical: 'william', alias: 'bill', source: 'admin' });
    expect([...(await loadNicknamePairs(db))]).toContain('william|bill');
    const [after] = await candidatesFor(zz, filingOf('Bill Johnson'));
    expect(after?.nicknameHit).toBe(true);
    expect(decideFilingMatch(after === undefined ? [] : [after]).decision).toBe('queue');
  });

  it('party match is known only when both parties are', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const person = await insertPerson(db, {
      name: 'Ann Party',
      firstName: 'Ann',
      lastName: 'Party',
      party: 'democratic',
    });
    await insertOfficeholder(db, { officeId: zz.officeId, personId: person.id });
    const same = fixtureFiling({
      raw: { name: 'Ann Party', first_name: 'Ann', last_name: 'Party', party: 'democratic' },
    });
    const other = fixtureFiling({
      raw: { name: 'Ann Party', first_name: 'Ann', last_name: 'Party', party: 'republican' },
    });
    const none = fixtureFiling({
      raw: { name: 'Ann Party', first_name: 'Ann', last_name: 'Party', party: null },
    });
    expect((await candidatesFor(zz, same))[0]?.partyMatch).toBe(true);
    expect((await candidatesFor(zz, other))[0]?.partyMatch).toBe(false);
    expect((await candidatesFor(zz, none))[0]?.partyMatch).toBeNull();
  });
});

describe('poolCandidates with extra people', () => {
  async function withExtras(
    zz: ZzElection,
    filing: ReturnType<typeof fixtureFiling>,
    extraPersonIds?: readonly string[],
  ) {
    const name = await filingName(db, filing);
    const pairs = await loadNicknamePairs(db);
    return poolCandidates(db, {
      officeId: zz.officeId,
      name,
      pairs,
      ...(extraPersonIds === undefined ? {} : { extraPersonIds }),
    });
  }

  it('an extra person outside the pool gets sameOffice and sameJurisdiction false', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const elsewhere = await zzElection(db, { today: TODAY, window: 'none' });
    const outsider = await personNamed('Jane Outsider');
    await insertCandidacy(db, { personId: outsider, electionId: elsewhere.electionId });
    await insertPersonAlias(db, { personId: outsider, alias: 'Outsider, Jane' });
    const nobody = await personNamed('Jane Nobody');
    expect(await withExtras(zz, filingOf('Jane Outsider'))).toEqual([]);
    const candidates = await withExtras(zz, filingOf('Jane Outsider'), [outsider, nobody]);
    const byId = new Map(candidates.map((c) => [c.personId, c]));
    expect([...byId.keys()].sort()).toEqual([outsider, nobody].sort());
    expect(byId.get(outsider)).toEqual({
      personId: outsider,
      sameOffice: false,
      sameJurisdiction: false,
      nameSim: 1,
      lastSim: 1,
      firstSim: 1,
      sameLast: true,
      sameFirstInitial: true,
      nicknameHit: false,
      suffixConflict: false,
      middleConflict: false,
      aliasHit: true,
      partyMatch: null,
      notSamePerson: false,
    });
    expect(byId.get(nobody)).toMatchObject({
      sameOffice: false,
      sameJurisdiction: false,
      sameLast: false,
      aliasHit: false,
    });
    expect(byId.get(nobody)?.nameSim).toBeLessThan(1);
    // An id with no person row adds nothing.
    expect(await withExtras(zz, filingOf('Jane Outsider'), [newId()])).toEqual([]);
  });

  it('an extra person with a seat on the office gets sameOffice true', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const sibling = await otherOffice(zz);
    const holder = await personNamed('Jane Holder');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: holder });
    // Retired and merged people keep their seats and candidacies but are outside the pool.
    const retired = await personNamed('Jane Holder');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: retired });
    await db.execute(sql`update people set retired_at = now() where id = ${retired}::uuid`);
    const runner = await personNamed('Jane Holder');
    await insertCandidacy(db, { personId: runner, electionId: zz.electionId });
    await db.execute(sql`update people set retired_at = now() where id = ${runner}::uuid`);
    const merged = await personNamed('Jane Holder');
    await insertCandidacy(db, { personId: merged, electionId: sibling.electionId });
    await db.execute(
      sql`update people set merged_into = ${holder}::uuid, retired_at = now() where id = ${merged}::uuid`,
    );
    const filing = filingOf('Jane Holder');
    const poolOnly = await withExtras(zz, filing);
    expect(poolOnly.map((c) => c.personId)).toEqual([holder]);
    const candidates = await withExtras(zz, filing, [retired, runner, merged, holder, retired]);
    const byId = new Map(candidates.map((c) => [c.personId, c]));
    expect(candidates).toHaveLength(4);
    expect(byId.get(retired)).toMatchObject({
      sameOffice: true,
      sameJurisdiction: true,
      nameSim: 1,
    });
    expect(byId.get(runner)).toMatchObject({ sameOffice: true, sameJurisdiction: true });
    expect(byId.get(merged)).toMatchObject({ sameOffice: false, sameJurisdiction: true });
    // A person already in the pool keeps the pool's candidate.
    expect(byId.get(holder)).toEqual(poolOnly[0]);
    // The candidates come in person id order, as the pool's do.
    const ids = candidates.map((c) => c.personId);
    expect(ids).toEqual([...ids].sort());
  });

  it('without extra ids the pool is unchanged', async () => {
    const zz = await zzElection(db, { today: TODAY });
    const sibling = await otherOffice(zz);
    const a = await personNamed('John Smith');
    await insertOfficeholder(db, { officeId: zz.officeId, personId: a });
    const b = await personNamed('Jon Smith');
    await insertCandidacy(db, { personId: b, electionId: sibling.electionId });
    const c = await personNamed('Joan Smyth');
    await insertOfficeholder(db, { officeId: sibling.officeId, personId: c });
    const filing = filingOf('John Smith');
    const omitted = await withExtras(zz, filing);
    expect(omitted.map((x) => x.personId)).toEqual([a, b, c].sort());
    expect(omitted.every((x) => x.sameJurisdiction)).toBe(true);
    expect(omitted.find((x) => x.personId === a)).toMatchObject({ sameOffice: true, nameSim: 1 });
    expect(omitted.find((x) => x.personId === b)?.sameOffice).toBe(false);
    expect(await withExtras(zz, filing, [])).toEqual(omitted);
    expect(await withExtras(zz, filing, [a, b, c])).toEqual(omitted);
  });

  it('filingNameFromRaw equals filingName for the same row', async () => {
    const rows = [
      fixtureFiling({
        raw: {
          name: 'Robert "Bob" Smith III',
          first_name: 'Robert',
          middle_name: 'Allen',
          last_name: 'Smith',
          suffix: 'iii',
          party: 'democratic',
        },
      }),
      fixtureFiling({
        raw: { name: 'Smith', first_name: null, last_name: 'Smith', suffix: 'esq' },
      }),
      fixtureFiling({ raw: { name: 'José García', first_name: 'José', last_name: null } }),
    ];
    for (const row of rows) {
      const fromRaw = await filingNameFromRaw(db, {
        name: row.raw.name,
        first_name: row.raw.first_name,
        middle_name: row.raw.middle_name,
        last_name: row.raw.last_name,
        suffix: row.raw.suffix,
        party: row.raw.party,
      });
      expect(fromRaw).toEqual(await filingName(db, row));
    }
    expect(
      await filingNameFromRaw(db, {
        name: 'Robert "Bob" Smith III',
        first_name: 'Robert',
        middle_name: 'Allen',
        last_name: 'Smith',
        suffix: 'iii',
        party: 'democratic',
      }),
    ).toEqual({
      key: 'robert smith',
      lastKey: 'smith',
      firstKey: 'robert',
      first: 'Robert',
      middle: 'Allen',
      last: 'Smith',
      suffix: 'iii',
      nickname: 'Bob',
      rawName: 'Robert "Bob" Smith III',
      party: 'democratic',
    });
  });
});
