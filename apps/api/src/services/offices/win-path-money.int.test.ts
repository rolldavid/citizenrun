import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertDonorCategory,
  insertDonorEntity,
  insertFinanceFilerLink,
  insertMoneyCategoryBreakdown,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertMoneyWinBenchmark,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import {
  FEC_CANDIDATES_URL,
  newId,
  OfficeWinLineSchema,
  WinMoneyPartSchema,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { officeMoneyScopeOf } from '../funding/office-scope.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { turnRecordSwitches } from '../records/testing/record-fixture.ts';
import { buildWinLineMoney, buildWinPathMoney, largestKindOf } from './win-path-money.ts';
import type { HolderUpNextRef, WinPathMoneyInput } from './win-path-money.ts';

// The money part of the win path and the card line's money item (D-943, D-948): each holder up
// next's default period by kind, outside spending per channel, the office group's benchmark, under
// funding_on and the holds and overrides in force.

const STATE_SITE = 'https://finance.example.test/search';
const WEBSITE = 'https://fixture.example.test/zz';
const CANDIDATE = 'H9ZZ00001';

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function now(): Date {
  return testApp.deps.clock.now();
}

type Person = { id: string; sourceKey: string; slug: string };

async function person(name: string): Promise<Person> {
  const row = await insertPerson(db, { name });
  return { id: row.id, sourceKey: row.sourceKey, slug: row.slug };
}

function holderOf(p: Person, name: string, cash: number | null = null): HolderUpNextRef {
  return {
    personId: p.id,
    slug: p.slug,
    name,
    cashOnHandCents: cash,
    cashAsOf: cash === null ? null : '2026-09-30',
  };
}

/** funding_on on, with the federal scope loaded (and a state scope when given). */
async function fundingOn(state?: string): Promise<void> {
  await insertMoneyScope(db);
  if (state !== undefined) {
    await insertMoneyScope(db, {
      scope: state,
      windowRule: 'latest_campaign',
      ruleM: null,
      officialHosts: ['finance.example.test'],
      stateSiteUrl: STATE_SITE,
      cycles: [2026],
      currentCycle: 2026,
    });
  }
  await turnRecordSwitches(db, testApp.deps.clock, { funding: true });
}

async function office(officeTypeId: string): Promise<{ id: string; state: string }> {
  const row = await insertOffice(db, { officeTypeId });
  await db.execute(
    sql`update jurisdictions set website = ${WEBSITE}
        where id = (select jurisdiction_id from offices where id = ${row.id}::uuid)`,
  );
  return { id: row.id, state: row.state };
}

function input(
  o: { id: string; state: string },
  officeTypeId: string,
  holders: readonly HolderUpNextRef[],
  publicPage = false,
): WinPathMoneyInput {
  return {
    officeId: o.id,
    state: o.state,
    officeTypeId,
    level: officeTypeId.startsWith('us-') ? 'federal' : 'state',
    moneyScope: officeTypeId.startsWith('us-') ? 'federal' : o.state,
    holdersUpNext: holders,
    publicPage,
    now: now(),
  };
}

/** W9's period: the holder's 2026 federal summary by kind, with the FEC candidate id; returns its as-of. */
async function w9Cycle(p: Person): Promise<string> {
  const row = await insertMoneyPersonCycle(db, {
    person: p,
    cycle: 2026,
    coverage: 'covered',
    campaignReportFiled: true,
    candidateIds: [CANDIDATE],
    totalReceiptsCents: 152_000_000,
    committeeMoneyCents: 41_000_000,
    individualUnitemisedCents: 31_000_000,
    individualItemisedCents: 70_000_000,
    typeBreakdown: [
      { fec_kind: 'party', cents: 1_000_000 },
      { fec_kind: 'pac_corporation', cents: 40_000_000 },
    ],
    candidateContributionsCents: 0,
    candidateLoansCents: 0,
    through: '2026-09-30',
  });
  return row.checkedAt.toISOString();
}

/** A spending row of `channel` about the fixture candidate in 2026; returns its key. */
async function spend(channel: 'ie_support' | 'ie_oppose', cents: number): Promise<string> {
  const entity = await insertDonorEntity(db);
  const sourceKey = `fec:2026:${CANDIDATE}:${entity.fecCommitteeId ?? ''}:${channel}`;
  await insertMoneyReceipt(db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: entity.fecCommitteeId },
    channel,
    candidateId: CANDIDATE,
    recipientCommitteeId: null,
    recipientKind: null,
    election: 'general',
    electionYear: 2026,
    builtFrom: 'ie_file',
    amountNetCents: cents,
    grossCents: cents,
    sourceKey,
  });
  return sourceKey;
}

async function link(p: Person): Promise<string> {
  return (await insertFinanceFilerLink(db, { person: p, fecCandidateId: CANDIDATE })).sourceKey;
}

describe('buildWinPathMoney', () => {
  it('funding_on off gives not_shown', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { funding: false });
    await insertMoneyScope(db);
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part).toEqual({ status: 'not_shown', holders: [], benchmark: null, checkUrl: null });
  });

  it('kinds map from the person-cycle', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    const asOf = await w9Cycle(p);
    await link(p);
    await spend('ie_support', 12_500_000);
    const benchmark = await insertMoneyWinBenchmark(db, {
      state: o.state,
      sample: 41,
      medianReceiptsCents: 98_000_000,
      spentSample: 38,
      medianSpentCents: 91_000_000,
      cycles: [2024, 2022],
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder', 50_000_000)]),
    );
    expect(WinMoneyPartSchema.parse(part)).toEqual(part);
    expect(part.status).toBe('known');
    expect(part.checkUrl).toBe(FEC_CANDIDATES_URL);
    expect(part.holders).toEqual([
      {
        personId: p.id,
        name: 'Fixture Holder',
        scope: 'federal',
        cycle: 2026,
        through: '2026-09-30',
        coverage: 'covered',
        kinds: {
          totalReceiptsCents: 152_000_000,
          smallDonorsCents: 31_000_000,
          itemisedIndividualsCents: 70_000_000,
          committees: [
            { fecKind: 'party', cents: 1_000_000 },
            { fecKind: 'pac_corporation', cents: 40_000_000 },
          ],
          partyCents: 1_000_000,
          candidateContributionsCents: 0,
          candidateLoansCents: 0,
          outside: [{ channel: 'ie_support', cents: 12_500_000 }],
          industries: null,
        },
        cashOnHandCents: 50_000_000,
        cashAsOf: '2026-09-30',
        fundingHref: `/c/${p.slug}/funding`,
        proof: {
          sourceUrl: `https://www.fec.gov/data/candidate/${CANDIDATE}/?cycle=2026`,
          checkedAt: asOf,
        },
      },
    ]);
    expect(part.benchmark).toEqual({
      medianReceiptsCents: 98_000_000,
      sample: 41,
      medianSpentCents: 91_000_000,
      spentSample: 38,
      cycles: [2024, 2022],
      groupLevel: 'state',
      checkedAt: benchmark.checkedAt.toISOString(),
    });
  });

  it('the default period is the newest the campaign reported on', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    // A newer period with no campaign report is not the default.
    await insertMoneyPersonCycle(db, {
      person: p,
      cycle: 2028,
      windowFirstCycle: 2028,
      coverage: 'covered',
      campaignReportFiled: false,
      totalReceiptsCents: 1_000,
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.holders[0]).toMatchObject({ cycle: 2026 });
    expect(part.holders[0]?.kinds?.totalReceiptsCents).toBe(152_000_000);
  });

  it('outside spending is per channel and never summed across channels', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await link(p);
    await spend('ie_support', 100);
    await spend('ie_oppose', 40);
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    const outside = part.holders[0]?.kinds?.outside;
    expect(outside).toEqual([
      { channel: 'ie_support', cents: 100 },
      { channel: 'ie_oppose', cents: 40 },
    ]);
    expect(outside?.some((entry) => entry.cents === 140)).toBe(false);
  });

  it('a held spending row is left out', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await link(p);
    await spend('ie_support', 100);
    const held = await spend('ie_support', 70);
    const withdrawn = await spend('ie_oppose', 40);
    await insertRecordHold(db, { targetType: 'money_row', targetKey: held });
    await insertRecordOverride(db, { targetType: 'money_row', targetKey: withdrawn });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.holders[0]?.kinds?.outside).toEqual([{ channel: 'ie_support', cents: 100 }]);
  });

  it('a candidate link in dispute leaves no money under the name, on the page or its card', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    const key = await link(p);
    const holder = holderOf(p, 'Fixture Holder');
    const line = async () =>
      (
        await buildWinLineMoney(testApp.deps, {
          offices: [
            { officeId: o.id, state: o.state, officeTypeId: 'us-house', level: 'federal', holder },
          ],
          publicPage: false,
          now: now(),
        })
      ).get(o.id);
    expect((await line())?.totalReceiptsCents).toBe(152_000_000);
    await insertRecordHold(db, { targetType: 'finance_link', targetKey: key, personId: p.id });
    // The figures are on file and kept back: nothing is said, and never that they are not known.
    expect(await line()).toBeUndefined();
    const part = await buildWinPathMoney(testApp.deps, input(o, 'us-house', [holder]));
    expect(part).toMatchObject({ status: 'not_shown', holders: [] });
  });

  it('industries from the category breakdowns, top three by share', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    const codes = {
      a: 'naics-9101',
      b: 'ig-fixture-group',
      c: 'naics-9103',
      d: 'naics-9104',
      e: 'st-fixture-status',
    };
    await insertDonorCategory(db, { code: codes.a, kind: 'industry', name: 'Fixture trade A' });
    await insertDonorCategory(db, {
      code: codes.b,
      kind: 'interest_group',
      name: 'Fixture group B',
    });
    await insertDonorCategory(db, { code: codes.c, kind: 'industry', name: 'Fixture trade C' });
    await insertDonorCategory(db, { code: codes.d, kind: 'industry' });
    await insertDonorCategory(db, { code: codes.e, kind: 'status' });
    const breakdown = await insertMoneyCategoryBreakdown(db, {
      person: p,
      baseCents: 10_000,
      lines: [
        { code: codes.a, cents: 2_400 },
        { code: codes.b, cents: 1_100 },
        { code: codes.c, cents: 3_000 },
        { code: codes.d, cents: 500 },
        { code: codes.e, cents: 1_000 },
      ],
      smallerCents: 0,
      notClassifiedCents: 2_000,
    });
    // The committees breakdown is read only when the individuals one cannot be.
    await insertMoneyCategoryBreakdown(db, {
      person: p,
      givers: 'committees',
      baseCents: 100,
      lines: [{ code: codes.d, cents: 100 }],
      notClassifiedCents: 0,
      smallerCents: 0,
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.holders[0]?.kinds?.industries).toEqual({
      top: [
        { code: codes.c, kind: 'industry', name: 'Fixture trade C', shareBp: 3_000 },
        { code: codes.a, kind: 'industry', name: 'Fixture trade A', shareBp: 2_400 },
        { code: codes.b, kind: 'interest_group', name: 'Fixture group B', shareBp: 1_100 },
      ],
      classifiedShareBp: 8_000,
      proof: {
        sourceUrl: 'https://www.fec.gov/data/receipts/individual-contributions/',
        checkedAt: breakdown.checkedAt.toISOString(),
      },
    });
  });

  it('a period whose own link is in dispute shows no industry and nothing is known', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await insertDonorCategory(db, { code: 'naics-9101', kind: 'industry' });
    await insertMoneyCategoryBreakdown(db, {
      person: p,
      baseCents: 10_000,
      lines: [{ code: 'naics-9101', cents: 2_400 }],
      smallerCents: 0,
      notClassifiedCents: 2_000,
    });
    const link = await insertFinanceFilerLink(db, {
      person: p,
      cycle: 2026,
      fecCandidateId: CANDIDATE,
    });
    const read = () =>
      buildWinPathMoney(testApp.deps, input(o, 'us-house', [holderOf(p, 'Fixture Holder')]));
    const before = await read();
    expect(before.status).toBe('known');
    expect(before.holders[0]?.kinds?.industries?.top).toHaveLength(1);
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    const after = await read();
    expect(after.holders[0]?.kinds?.industries).toBeNull();
    // No figure and no outside total is left, so the part says it is not known.
    expect(after.status).toBe('not_known');
  });

  it('a person with several campaigns has no money for the seat, on the page or its card', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await link(p);
    await spend('ie_support', 12_500_000);
    const holder = holderOf(p, 'Fixture Holder', 4_679_137);
    const read = () => buildWinPathMoney(testApp.deps, input(o, 'us-house', [holder]));
    const line = async () =>
      (
        await buildWinLineMoney(testApp.deps, {
          offices: [
            { officeId: o.id, state: o.state, officeTypeId: 'us-house', level: 'federal', holder },
          ],
          publicPage: false,
          now: now(),
        })
      ).get(o.id);
    expect((await read()).status).toBe('known');
    expect((await line())?.totalReceiptsCents).toBe(152_000_000);
    // The money on file is of the Senate campaign.
    await db.execute(
      sql`update money_person_cycles set candidate_ids = array[${CANDIDATE}, 'S6ZZ00001'],
            total_receipts_cents = 1338088033
          where person_id = ${p.id}::uuid`,
    );
    const part = await read();
    expect(part).toMatchObject({ status: 'not_known', checkUrl: FEC_CANDIDATES_URL });
    expect(part.holders).toMatchObject([{ kinds: null, cashOnHandCents: null, cashAsOf: null }]);
    expect(await line()).toBeNull();
    // The money of someone else in the seat stands.
    const other = await person('Fixture Other');
    await w9Cycle(other);
    const both = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holder, holderOf(other, 'Fixture Other')]),
    );
    expect(both.status).toBe('known');
    expect(both.holders.map(({ kinds }) => kinds?.totalReceiptsCents ?? null)).toEqual([
      null,
      152_000_000,
    ]);
  });

  it('a state holder with several filers has no money for the seat', async () => {
    const o = await office('state-house');
    await fundingOn(o.state);
    const p = await person('Fixture Holder');
    await insertMoneyPersonCycle(db, {
      person: p,
      scope: o.state,
      cycle: 2026,
      windowFrom: '2025-01-01',
      windowTo: '2026-12-31',
      coverage: 'covered',
      campaignReportFiled: true,
      totalReceiptsCents: 9_000_000,
      linkedCommittees: [
        { source_id: 'ZZ1', name: 'FIXTURE ONE' },
        { source_id: 'ZZ2', name: 'FIXTURE TWO' },
      ],
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'state-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part).toMatchObject({ status: 'not_known', holders: [{ kinds: null }] });
  });

  it('no aggregate gives industries null', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    // A withheld individuals breakdown sends nothing either.
    await insertMoneyCategoryBreakdown(db, {
      person: p,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.status).toBe('known');
    expect(part.holders[0]?.kinds?.industries).toBeNull();
  });

  it('a federal office not covered gives not_known with the FEC candidates page', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await insertMoneyPersonCycle(db, { person: p, coverage: 'not_covered' });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.status).toBe('not_known');
    expect(part.checkUrl).toBe(FEC_CANDIDATES_URL);
    expect(part.holders).toHaveLength(1);
    expect(part.holders[0]).toMatchObject({ coverage: 'not_covered', kinds: null });
    // A holder with no period at all is left out.
    const none = await person('Fixture Other');
    const empty = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(none, 'Fixture Other')]),
    );
    expect(empty).toMatchObject({ status: 'not_known', holders: [], checkUrl: FEC_CANDIDATES_URL });
  });

  it('a state outside a loaded money scope gives not_known with the state site', async () => {
    const o = await office('state-house');
    const p = await person('Fixture Holder');
    // The state's scope is loaded, but the holder is outside it: no period of theirs is stored.
    await fundingOn(o.state);
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'state-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part).toEqual({
      status: 'not_known',
      holders: [],
      benchmark: null,
      checkUrl: STATE_SITE,
    });
  });

  it('a state with no money scope gives not_known with the jurisdiction website', async () => {
    await fundingOn();
    const o = await office('state-house');
    const p = await person('Fixture Holder');
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'state-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part).toEqual({ status: 'not_known', holders: [], benchmark: null, checkUrl: WEBSITE });
  });

  it("a state holder's kinds carry no federal-only field", async () => {
    const o = await office('state-house');
    await fundingOn(o.state);
    const p = await person('Fixture Holder');
    await insertMoneyPersonCycle(db, {
      person: p,
      scope: o.state,
      cycle: 2026,
      windowFrom: '2025-01-01',
      windowTo: '2026-12-31',
      coverage: 'covered',
      campaignReportFiled: true,
      totalReceiptsCents: 9_000_000,
      committeeMoneyCents: 2_000_000,
      individualItemisedCents: 7_000_000,
      typeBreakdown: [{ fec_kind: 'party', cents: 500_000 }],
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'state-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.status).toBe('known');
    expect(part.checkUrl).toBe(STATE_SITE);
    expect(part.holders[0]).toMatchObject({
      scope: o.state,
      proof: { sourceUrl: STATE_SITE },
      kinds: {
        totalReceiptsCents: 9_000_000,
        smallDonorsCents: null,
        itemisedIndividualsCents: 7_000_000,
        partyCents: 500_000,
        candidateContributionsCents: null,
        candidateLoansCents: null,
        outside: [],
      },
    });
  });

  it('a national office reads the federal money, on its page and its card line', async () => {
    await fundingOn();
    const o = await office('us-president');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    const holder = holderOf(p, 'Fixture Holder');
    const line = await buildWinLineMoney(testApp.deps, {
      offices: [
        {
          officeId: o.id,
          state: o.state,
          officeTypeId: 'us-president',
          level: 'federal',
          holder,
        },
      ],
      publicPage: false,
      now: now(),
    });
    expect(line.get(o.id)?.totalReceiptsCents).toBe(152_000_000);
    const part = await buildWinPathMoney(testApp.deps, input(o, 'us-president', [holder]));
    expect(part).toMatchObject({ status: 'known', holders: [{ scope: 'federal' }] });
  });

  describe('a city or county office', () => {
    async function council(filedFor: 'this office' | 'another office') {
      const o = await office('city-council');
      const other = await office('city-council');
      await fundingOn(o.state);
      await insertMoneyScope(db, {
        scope: `${o.state}-TOWN`,
        windowRule: 'latest_campaign',
        ruleM: null,
        officialHosts: ['town.example.test'],
        stateSiteUrl: 'https://town.example.test/search',
        cycles: [2026],
        currentCycle: 2026,
      });
      const p = await person('Fixture Holder');
      await insertOfficeholder(db, { officeId: o.id, personId: p.id });
      await insertMoneyPersonCycle(db, {
        person: p,
        scope: `${o.state}-TOWN`,
        cycle: 2026,
        officeId: filedFor === 'this office' ? o.id : other.id,
        windowFrom: '2023-01-01',
        windowTo: '2026-12-31',
        coverage: 'covered',
        campaignReportFiled: true,
        totalReceiptsCents: 9_000_000,
      });
      return { o, holder: holderOf(p, 'Fixture Holder') };
    }

    it('reads the city’s own money where a period of the office was filed there', async () => {
      const { o, holder } = await council('this office');
      const ctx = await resolveRecordContext(testApp.deps, now());
      const ref = { id: o.id, level: 'local', state: o.state };
      const moneyScope = await officeMoneyScopeOf(db, ctx, ref);
      expect(moneyScope).toBe(`${o.state}-TOWN`);
      const part = await buildWinPathMoney(testApp.deps, {
        ...input(o, 'city-council', [holder]),
        moneyScope,
      });
      expect(part).toMatchObject({
        status: 'known',
        checkUrl: 'https://town.example.test/search',
        holders: [{ scope: moneyScope, kinds: { totalReceiptsCents: 9_000_000 } }],
      });
      const line = await buildWinLineMoney(testApp.deps, {
        offices: [
          {
            officeId: o.id,
            state: o.state,
            officeTypeId: 'city-council',
            level: 'local',
            holder,
          },
        ],
        publicPage: false,
        now: now(),
      });
      expect(line.get(o.id)?.totalReceiptsCents).toBe(9_000_000);
      const off = { ...ctx, switches: { ...ctx.switches, fundingOn: false } };
      const read = await captureStatements(() => officeMoneyScopeOf(db, off, ref));
      expect(read).toMatchObject({ result: o.state, statements: [] });
    });

    it('keeps its state’s where the period was filed for another office', async () => {
      const { o } = await council('another office');
      const ctx = await resolveRecordContext(testApp.deps, now());
      expect(await officeMoneyScopeOf(db, ctx, { id: o.id, level: 'local', state: o.state })).toBe(
        o.state,
      );
    });
  });

  it('the benchmark falls back to national', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await insertMoneyWinBenchmark(db, { state: o.state, sample: 3, medianReceiptsCents: null });
    await insertMoneyWinBenchmark(db, {
      state: null,
      sample: 400,
      medianReceiptsCents: 150_000_000,
    });
    const part = await buildWinPathMoney(
      testApp.deps,
      input(o, 'us-house', [holderOf(p, 'Fixture Holder')]),
    );
    expect(part.benchmark).toMatchObject({
      medianReceiptsCents: 150_000_000,
      sample: 400,
      groupLevel: 'national',
    });
  });

  it('three holders at most', async () => {
    await fundingOn();
    const o = await office('us-house');
    const holders: HolderUpNextRef[] = [];
    for (const index of [1, 2, 3, 4]) {
      const p = await person(`Fixture Holder ${String(index)}`);
      await insertMoneyPersonCycle(db, {
        person: p,
        coverage: 'covered',
        campaignReportFiled: true,
        totalReceiptsCents: index * 1_000,
      });
      holders.push(holderOf(p, `Fixture Holder ${String(index)}`));
    }
    const part = await buildWinPathMoney(testApp.deps, input(o, 'us-house', holders));
    expect(part.holders.map((holder) => holder.name)).toEqual([
      'Fixture Holder 1',
      'Fixture Holder 2',
      'Fixture Holder 3',
    ]);
  });

  it('the public page equals the logged-out read', async () => {
    await fundingOn();
    const o = await office('us-house');
    const p = await person('Fixture Holder');
    await w9Cycle(p);
    await link(p);
    await spend('ie_oppose', 500);
    await insertMoneyWinBenchmark(db, { state: o.state });
    const holders = [holderOf(p, 'Fixture Holder')];
    const loggedOut = await buildWinPathMoney(testApp.deps, input(o, 'us-house', holders));
    const publicPage = await buildWinPathMoney(testApp.deps, input(o, 'us-house', holders, true));
    expect(loggedOut.status).toBe('known');
    expect(publicPage).toEqual(loggedOut);
  });
});

describe('buildWinLineMoney', () => {
  async function page(count: number) {
    const offices = [];
    for (let index = 0; index < count; index += 1) {
      const o = await office('us-house');
      const p = await person(`Fixture Holder ${String(index)}`);
      const asOf = await w9Cycle(p);
      offices.push({
        person: p,
        asOf,
        officeId: o.id,
        state: o.state,
        officeTypeId: 'us-house',
        level: 'federal' as const,
        holder: holderOf(p, `Fixture Holder ${String(index)}`),
      });
    }
    return offices;
  }

  it('the card line gives one money item per office from one read', async () => {
    await fundingOn();
    const offices = await page(3);
    await insertMoneyWinBenchmark(db, {
      state: offices[0]?.state ?? null,
      sample: 41,
      medianReceiptsCents: 98_000_000,
    });
    const read = (count: number) =>
      captureStatements(() =>
        buildWinLineMoney(testApp.deps, {
          offices: offices.slice(0, count),
          publicPage: false,
          now: now(),
        }),
      );
    // The switches and scopes are read once and kept; the reads after them are the money reads.
    await read(1);
    const one = await read(1);
    const three = await read(3);
    expect(three.statements.length).toBe(one.statements.length);
    const marked = (statements: readonly string[]) =>
      statements.filter((text) => text.trimStart().startsWith('/* win-path-money */'));
    expect(marked(three.statements)).toHaveLength(2);
    expect(three.result.size).toBe(3);
    for (const office of offices) {
      const item = three.result.get(office.officeId);
      expect(OfficeWinLineSchema.shape.money.parse(item)).toEqual(item);
      expect(item).toEqual({
        personId: office.holder.personId,
        name: office.holder.name,
        cycle: 2026,
        totalReceiptsCents: 152_000_000,
        largestKind: 'individuals',
        benchmarkCents: 98_000_000,
        proof: {
          sourceUrl: `https://www.fec.gov/data/candidate/${CANDIDATE}/?cycle=2026`,
          checkedAt: office.asOf,
        },
      });
    }
  });

  it('funding_on off leaves every office out, and an uncovered holder is null', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { funding: false });
    await insertMoneyScope(db);
    const offices = await page(1);
    const off = await buildWinLineMoney(testApp.deps, { offices, publicPage: false, now: now() });
    expect(off.size).toBe(0);
    await turnRecordSwitches(db, testApp.deps.clock, { funding: true });
    const p = await person('Fixture Uncovered');
    await insertMoneyPersonCycle(db, { person: p, coverage: 'not_covered' });
    const other = await office('us-house');
    const items = await buildWinLineMoney(testApp.deps, {
      offices: [
        ...offices,
        {
          officeId: other.id,
          state: other.state,
          officeTypeId: 'us-house',
          level: 'federal',
          holder: holderOf(p, 'Fixture Uncovered'),
        },
        {
          officeId: newId(),
          state: other.state,
          officeTypeId: 'us-house',
          level: 'federal',
          holder: null,
        },
      ],
      publicPage: true,
      now: now(),
    });
    expect(items.get(offices[0]?.officeId ?? '')).toMatchObject({ largestKind: 'individuals' });
    expect(items.has(other.id)).toBe(true);
    expect(items.get(other.id)).toBeNull();
    expect(items.size).toBe(2);
  });

  it('largestKind never counts outside spending', async () => {
    await fundingOn();
    const offices = await page(1);
    const first = offices[0];
    if (first === undefined) {
      throw new Error('no office');
    }
    await link(first.person);
    await spend('ie_support', 900_000_000);
    const items = await buildWinLineMoney(testApp.deps, { offices, publicPage: false, now: now() });
    expect(items.get(first.officeId)?.largestKind).toBe('individuals');
    // The rule itself: outside spending is not a kind, and nothing gives null.
    const kinds = {
      totalReceiptsCents: 10,
      smallDonorsCents: 1,
      itemisedIndividualsCents: 2,
      committees: [
        { fecKind: 'party', cents: 50 },
        { fecKind: 'pac_labor', cents: 3 },
      ],
      partyCents: 50,
      candidateContributionsCents: 1,
      candidateLoansCents: 1,
      outside: [{ channel: 'ie_oppose' as const, cents: 1_000 }],
      industries: null,
    };
    expect(largestKindOf(kinds)).toBe('party');
    expect(largestKindOf({ ...kinds, partyCents: 0, committees: [] })).toBe('individuals');
    // Itemised gifts that are not known may be the largest part of the total.
    const unknown = { ...kinds, itemisedIndividualsCents: null };
    expect(largestKindOf({ ...unknown, totalReceiptsCents: 106 })).toBe('party');
    expect(largestKindOf({ ...unknown, totalReceiptsCents: 107 })).toBeNull();
    expect(
      largestKindOf({
        ...kinds,
        smallDonorsCents: null,
        itemisedIndividualsCents: 0,
        committees: [],
        partyCents: null,
        candidateContributionsCents: null,
        candidateLoansCents: 0,
      }),
    ).toBeNull();
  });
});
