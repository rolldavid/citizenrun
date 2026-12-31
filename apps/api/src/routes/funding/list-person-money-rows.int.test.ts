import {
  insertDonorEntity,
  insertFinanceFilerLink,
  insertMoneyReceipt,
  insertPerson,
} from '@citizenrun/db/testing';
import { MoneyRowPageSchema } from '@citizenrun/shared';
import type { MoneyRowPage } from '@citizenrun/shared';
import { financeLinkKey, moneyRowKey } from '@citizenrun/shared/funding';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  fillFundingWindow,
  invalidFields,
  okBody,
  UNKNOWN_ID,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  insertDirect,
  insertEarmarked,
  insertFiling,
  insertFundedPerson,
  insertGiver,
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import {
  insertM16FundingFixture,
  stateDonor,
  stateRow,
} from '../../services/funding/testing/m16-funding-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FND-02: TEST-api-FND for GET /v1/people/:id/money/rows.

const DIRECT = '?cycle=2026&channel=direct&recipientKind=campaign';

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

function get(id: string, query: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${id}/money/rows${query}`, options);
}

async function pageOf(id: string, query: string): Promise<MoneyRowPage> {
  return MoneyRowPageSchema.parse(await okBody(await get(id, query)));
}

/** A covered person with direct rows from givers `C990005<nn>` of the given amounts, in that order of ids. */
async function directPerson(amounts: readonly number[]) {
  const person = await insertFundedPerson(testApp.deps.db, {
    name: 'Fixture Rows',
    slug: 'fixture-rows',
    campaign: {
      fecId: 'C99000400',
      name: 'FIXTURE ROWS CAMPAIGN',
      candidateId: 'H9ZZ00400',
      group: 'house',
    },
  });
  const givers = [];
  for (const [index, cents] of amounts.entries()) {
    const fecId = `C990005${String(index).padStart(2, '0')}`;
    const giver = await insertGiver(testApp.deps.db, {
      fecId,
      name: `FIXTURE GIVER ${String(index)}`,
      type: 'Q',
    });
    await insertFiling(testApp.deps.db, 9_920_000 + index, fecId);
    await insertDirect(testApp.deps.db, giver, 'C99000400', cents, { files: [9_920_000 + index] });
    givers.push(giver);
  }
  return { person, givers };
}

describe('GET /v1/people/:id/money/rows', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const page = await pageOf(w.people.gottheimer.person.id, DIRECT);
    expect(page.items.map((r) => r.key)).toEqual([w.rows.gottheimerDirect.sourceKey]);
    expect(page.nextCursor).toBeNull();
  });

  it('rejects invalid input', async () => {
    await turnFundingOn(testApp);
    const id = w.people.gottheimer.person.id;
    expect(await invalidFields(await get('nope', DIRECT))).toEqual(['id']);
    expect(await invalidFields(await get(id, '?channel=direct&recipientKind=campaign'))).toEqual([
      'cycle',
    ]);
    expect(await invalidFields(await get(id, '?cycle=2026&recipientKind=campaign'))).toEqual([
      'channel',
    ]);
    expect(
      await invalidFields(await get(id, '?cycle=2026&channel=bogus&recipientKind=campaign')),
    ).toEqual(['channel']);
    expect(
      await invalidFields(
        await get(id, '?cycle=2026&channel=direct,direct&recipientKind=campaign'),
      ),
    ).toEqual(['channel']);
    expect(await invalidFields(await get(id, '?cycle=2026&channel=direct'))).toEqual([
      'recipientKind',
    ]);
    expect(await invalidFields(await get(id, `${DIRECT}&limit=51`))).toEqual(['limit']);
    expect(await invalidFields(await get(id, `${DIRECT}&committee=state:ZZ:fixture`))).toEqual([
      'committee',
    ]);
  });

  it('envelope on every error', async () => {
    await turnFundingOn(testApp);
    await expectEnvelope(await get('nope', DIRECT), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID, DIRECT), 'not_found');
    await expectEnvelope(
      await get(w.people.gottheimer.person.id, `${DIRECT}&cursor=x!`),
      'invalid_cursor',
    );
  });

  it('allows logged-out reads', async () => {
    await turnFundingOn(testApp);
    const loggedOut = await get(w.people.gottheimer.person.id, DIRECT);
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get(w.people.gottheimer.person.id, DIRECT, { auth })).text()).toBe(
      await loggedOut.text(),
    );
  });

  it('hides what the viewer may not see', async () => {
    await turnFundingOn(testApp);
    const unknown = await (await get(UNKNOWN_ID, DIRECT)).text();
    const director = await insertPerson(testApp.deps.db, { rosterOnly: true });
    expect(await (await get(director.id, DIRECT)).text()).toBe(unknown);
    expect(
      await (
        await get(
          w.people.gottheimer.person.id,
          '?cycle=2024&channel=direct&recipientKind=campaign',
        )
      ).text(),
    ).toBe(unknown);
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const left = await fillFundingWindow(testApp, userId);
    const response = await get(w.people.gottheimer.person.id, DIRECT, { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnFundingOff(testApp);
    const offText = await (await get(w.people.gottheimer.person.id, DIRECT)).text();
    await turnFundingOn(testApp);
    expect(offText).toBe(await (await get(UNKNOWN_ID, DIRECT)).text());
  });

  it('no-store', async () => {
    await turnFundingOff(testApp);
    await expectEnvelope(await get(w.people.gottheimer.person.id, DIRECT), 'not_found');
    await turnFundingOn(testApp);
    await okBody(await get(w.people.gottheimer.person.id, DIRECT));
    await expectEnvelope(await get(UNKNOWN_ID, DIRECT), 'not_found');
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    await okBody(
      await get(
        w.people.gottheimer.person.id,
        '?cycle=2026&channel=direct,earmarked_through&recipientKind=campaign',
      ),
    );
    await okBody(
      await get(
        w.people.massie.person.id,
        '?cycle=2026&channel=ie_support,ie_oppose&recipientKind=campaign',
      ),
    );
  });

  it('paging returns each listed row once in order', async () => {
    await turnFundingOn(testApp);
    const { person } = await directPerson([
      500_000, 1_200_000, 300_000, 2_000_000, 700_000, 900_000, 150_000,
    ]);
    const all = await pageOf(person.person.id, `${DIRECT}&limit=50`);
    expect(all.items).toHaveLength(7);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `${DIRECT}&limit=3${cursor === null ? '' : `&cursor=${cursor}`}`;
      const page = await pageOf(person.person.id, query);
      seen.push(...page.items.map((r) => r.key));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(all.items.map((r) => r.key));
    expect(all.items.map((r) => r.committee.fecId)).toEqual([
      'C99000500',
      'C99000501',
      'C99000502',
      'C99000503',
      'C99000504',
      'C99000505',
      'C99000506',
    ]);
  });

  it('rows under the floor sit by committee id among the others', async () => {
    await turnFundingOn(testApp);
    const { person } = await directPerson([500_000, 50_000, 2_000_000]);
    const page = await pageOf(person.person.id, DIRECT);
    expect(
      page.items.map((r) => [r.committee.fecId, r.line.template, r.amountCents, r.underFloor]),
    ).toEqual([
      ['C99000500', 'money.direct', 500_000, false],
      ['C99000501', 'money.under_direct', null, true],
      ['C99000502', 'money.direct', 2_000_000, false],
    ]);
  });

  it('a channel list mixing two groups stays in channel order', async () => {
    await turnFundingOn(testApp);
    const page = await pageOf(
      w.people.gottheimer.person.id,
      '?cycle=2026&channel=earmarked_through,direct&recipientKind=campaign',
    );
    expect(page.items.map((r) => r.channel)).toEqual([
      'direct',
      'earmarked_through',
      'earmarked_through',
    ]);
  });

  it("two committee keys return only those committees' rows", async () => {
    await turnFundingOn(testApp);
    const { person } = await directPerson([500_000, 600_000, 700_000, 800_000]);
    const page = await pageOf(person.person.id, `${DIRECT}&committee=fec:C99000503,fec:C99000501`);
    expect(page.items.map((r) => r.committee.key)).toEqual(['fec:C99000501', 'fec:C99000503']);
  });

  it('an unknown committee key returns an empty page', async () => {
    await turnFundingOn(testApp);
    const page = await pageOf(w.people.gottheimer.person.id, `${DIRECT}&committee=fec:C99999990`);
    expect(page).toEqual({ items: [], nextCursor: null });
  });

  it('the joint fundraising query returns the earmarked and the transfer rows', async () => {
    await turnFundingOn(testApp);
    const db = testApp.deps.db;
    const { person, ref } = await insertFundedPerson(db, {
      name: 'Fixture Joint',
      slug: 'fixture-joint',
      campaign: {
        fecId: 'C99000600',
        name: 'FIXTURE JOINT CAMPAIGN',
        candidateId: 'H9ZZ00600',
        group: 'house',
      },
    });
    const jfcId = 'C99000601';
    await insertFinanceFilerLink(db, {
      person: ref,
      filerKind: 'fec_committee',
      fecCandidateId: 'H9ZZ00600',
      fecCommitteeId: jfcId,
      committeeName: 'FIXTURE VICTORY FUND',
      fecCommitteeType: 'N',
      fecDesignation: 'J',
      linkKind: 'jfc',
      sourceKey: financeLinkKey({ personKey: ref.sourceKey, filerId: jfcId, cycle: 2026 }),
    });
    const jfc = await insertDonorEntity(db, {
      fecCommitteeId: jfcId,
      nameAsFiled: 'FIXTURE VICTORY FUND',
      fecCommitteeType: 'N',
      fecDesignation: 'J',
    });
    const giver = await insertGiver(db, {
      fecId: 'C99000602',
      name: 'FIXTURE JOINT GIVER',
      type: 'Q',
    });
    await insertFiling(db, 9_930_001, jfcId);
    await insertEarmarked(db, w.committees.jstreet, jfcId, 300_000, 40, {
      recipientKind: 'jfc',
      files: [9_930_001],
    });
    await insertMoneyReceipt(db, {
      entity: { id: jfc.id, sourceKey: jfc.sourceKey, fecCommitteeId: jfcId },
      channel: 'jfc_transfer',
      recipientCommitteeId: 'C99000600',
      recipientKind: 'campaign',
      amountNetCents: 400_000,
      grossCents: 400_000,
      builtFrom: 'bulk_oth',
      sourceFiles: [9_930_001],
      sourceKey: moneyRowKey({
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99000600',
        committeeId: jfcId,
        channel: 'jfc_transfer',
        jfcCommitteeId: null,
      }),
    });
    await insertMoneyReceipt(db, {
      entity: { id: giver.id, sourceKey: giver.sourceKey, fecCommitteeId: 'C99000602' },
      channel: 'via_jfc',
      recipientCommitteeId: 'C99000600',
      recipientKind: 'campaign',
      viaCommitteeId: jfcId,
      viaCommitteeName: 'FIXTURE VICTORY FUND',
      jfcOwnCents: 250_000,
      amountNetCents: 150_000,
      grossCents: 150_000,
      builtFrom: 'bulk_oth',
      sourceFiles: [9_930_001],
      sourceKey: moneyRowKey({
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99000600',
        committeeId: 'C99000602',
        channel: 'via_jfc',
        jfcCommitteeId: jfcId,
      }),
    });
    const page = await pageOf(
      person.id,
      '?cycle=2026&channel=earmarked_through,via_jfc,jfc_transfer&recipientKind=jfc',
    );
    expect(page.items.map((r) => [r.channel, r.line.template, r.recipientKind])).toEqual([
      ['earmarked_through', 'money.jfc_line', 'jfc'],
      ['via_jfc', 'money.via_jfc', 'campaign'],
      ['jfc_transfer', 'money.jfc_transfer', 'campaign'],
    ]);
    const campaignOnly = await pageOf(
      person.id,
      '?cycle=2026&channel=earmarked_through&recipientKind=campaign',
    );
    expect(campaignOnly.items).toEqual([]);
  });

  it('a tampered cursor is 400', async () => {
    await turnFundingOn(testApp);
    const id = w.people.gottheimer.person.id;
    await expectEnvelope(await get(id, `${DIRECT}&cursor=not*base64`), 'invalid_cursor');
    const badJson = Buffer.from('{"c":99}', 'utf8').toString('base64url');
    await expectEnvelope(await get(id, `${DIRECT}&cursor=${badJson}`), 'invalid_cursor');
    const badFec = Buffer.from(JSON.stringify({ c: 0, f: 'X1', e: -1, k: 'k' }), 'utf8').toString(
      'base64url',
    );
    await expectEnvelope(await get(id, `${DIRECT}&cursor=${badFec}`), 'invalid_cursor');
  });
});

describe('GET /v1/people/:id/money/rows, state scopes and Form 3L rows', () => {
  const STATE = '&channel=state_direct,state_ie&recipientKind=campaign';

  it('a state scope pages its rows in reviewed-name order with the cursor', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    const base = `?scope=WA&cycle=2026${STATE}`;
    const all = await pageOf(m.waLegislator.id, `${base}&limit=50`);
    expect(all.items.map((r) => r.key)).toEqual([
      m.keys.waGuild,
      m.keys.waBuilders,
      m.keys.waCouncil,
    ]);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `${base}&limit=1${cursor === null ? '' : `&cursor=${cursor}`}`;
      const page = await pageOf(m.waLegislator.id, query);
      seen.push(...page.items.map((r) => r.key));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect(seen).toEqual(all.items.map((r) => r.key));
  });

  it('pages long state keys and ASCII and multibyte donor names without losing ties', async () => {
    const db = testApp.deps.db;
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const expected: string[] = [];
    for (const [suffix, name] of [
      ['z', 'Fixture A' + 'a'.repeat(172)],
      ['a', 'Fixture B' + 'é'.repeat(180)],
      ['b', 'Fixture B' + 'É'.repeat(180)],
    ] as const) {
      const slug = `fixture-${'x'.repeat(170)}-${suffix}`;
      const key = await stateRow(db, {
        state: 'WA',
        cycle: 2026,
        filerId: 'FIXTURE-WA-1',
        entity: await stateDonor(db, 'WA', slug, name),
        channel: 'state_direct',
        cents: 150_000,
        count: 1,
        url: `https://data.wa.gov/fixture-report/${suffix}`,
      });
      expect(key.length).toBeGreaterThanOrEqual(220);
      expected.push(key);
    }
    const query = `?scope=WA&cycle=2026${STATE}&limit=1`;
    let cursor: string | null = null;
    for (const key of [m.keys.waGuild, ...expected, m.keys.waBuilders, m.keys.waCouncil]) {
      const page: MoneyRowPage = await pageOf(
        m.waLegislator.id,
        query + (cursor === null ? '' : `&cursor=${cursor}`),
      );
      expect(page.items.map((row) => row.key)).toEqual([key]);
      cursor = page.nextCursor;
      if (key === expected[0]) {
        const otherPeriod = query.replace('cycle=2026', 'cycle=2025');
        await expectEnvelope(
          await get(m.waLegislator.id, `${otherPeriod}&cursor=${cursor ?? ''}`),
          'invalid_cursor',
        );
      }
    }
    expect(cursor).toBeNull();
  });

  it('a cursor issued before the name key still pages federal rows', async () => {
    await turnFundingOn(testApp);
    const { person } = await directPerson([500_000, 1_200_000, 300_000]);
    const all = await pageOf(person.person.id, `${DIRECT}&limit=50`);
    const first = all.items[0];
    if (first === undefined) {
      throw new Error('no row');
    }
    // A cursor of the earlier form: no `n`.
    const old = Buffer.from(
      JSON.stringify({ c: 0, f: first.committee.fecId, e: -1, k: first.key }),
      'utf8',
    ).toString('base64url');
    const page = await pageOf(person.person.id, `${DIRECT}&limit=50&cursor=${old}`);
    expect(page.items.map((r) => r.key)).toEqual(all.items.slice(1).map((r) => r.key));
  });

  it('the bundled channel lists Form 3L rows', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    const page = await pageOf(
      m.memberF.id,
      '?cycle=2026&channel=bundled_3l&recipientKind=campaign',
    );
    expect(page.items.map((r) => [r.key, r.line.template])).toEqual([
      [m.keys.bundled, 'money.bundled'],
    ]);
  });

  it('a state cycle in an odd year is accepted', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    const page = await pageOf(m.waLegislator.id, `?scope=WA&cycle=2025${STATE}`);
    expect(page).toEqual({ items: [], nextCursor: null });
    expect(await invalidFields(await get(m.waLegislator.id, `?cycle=2025${STATE}`))).toEqual([
      'cycle',
    ]);
  });
});
