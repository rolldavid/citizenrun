import {
  insertEntityLink,
  insertEntityTopicLink,
  insertMoneyFiler,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { CommitteeDetailSchema } from '@citizenrun/shared';
import type { CommitteeDetail } from '@citizenrun/shared';
import { entityLinkKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  fillFundingWindow,
  invalidFields,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  holdPlacement,
  insertTopicFixture,
  LIST_ISSUE,
  LIST_TOPIC_NAME,
  publishTopicLists,
  SHORT_ISSUE,
  SHORT_TOPIC_NAME,
  withdrawPlacement,
} from '../../services/funding/testing/topics.ts';
import {
  insertDirect,
  insertGiver,
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../../services/funding/testing/worked-examples.ts';
import { insertM16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-FND-03: TEST-api-FND for GET /v1/committees/:fecId.

const UNKNOWN_FEC_ID = 'C99999990';

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

function get(fecId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/committees/${fecId}`, options);
}

async function committeeOf(fecId: string): Promise<CommitteeDetail> {
  return CommitteeDetailSchema.parse(await okBody(await get(fecId)));
}

function ref(row: { id: string; sourceKey: string; fecCommitteeId: string | null }) {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

describe('GET /v1/committees/:fecId', () => {
  it('ok', async () => {
    await turnFundingOn(testApp);
    const udp = await committeeOf('C99000003');
    expect(udp).toMatchObject({
      key: 'fec:C99000003',
      fecId: 'C99000003',
      name: 'United Democracy Project',
      nameAsFiled: 'UNITED DEMOCRACY PROJECT',
      fecKind: {
        committeeType: 'O',
        designation: 'U',
        organisationType: null,
        isLobbyistRegistrant: false,
        isMulticandidate: null,
      },
      connectedOrganisation: null,
      reportTarget: { targetType: 'entity_platform', targetKey: 'fec:C99000003' },
      topics: [],
      registrant: null,
      itemUrl: '/committees/C99000003',
    });
    expect(udp.reported).toEqual([
      {
        cycle: 2026,
        line23Cents: null,
        line23Through: null,
        ieCents: 5_360_392_700,
        ieThrough: '2026-09-30',
      },
    ]);
    expect(udp.filers).toEqual([
      {
        cycle: 2026,
        line23Status: 'not_yet_due',
        spendStatus: 'partial',
        filerAsOf: null,
        notShown: false,
      },
    ]);
    expect(udp.links.map((l) => l.url)).toEqual([
      'https://www.fec.gov/data/committee/C99000003/?cycle=2026',
    ]);
    expect(udp.shownTotals).toEqual([
      { cycle: 2026, channel: 'ie_support', amountCents: 57_931_600, rows: 1 },
      { cycle: 2026, channel: 'ie_oppose', amountCents: 357_696_600, rows: 1 },
    ]);
  });

  it('rejects invalid input', async () => {
    await turnFundingOn(testApp);
    expect(await invalidFields(await get('c99000003'))).toEqual(['fecId']);
    expect(await invalidFields(await get('C9900000'))).toEqual(['fecId']);
  });

  it('envelope on every error', async () => {
    await turnFundingOn(testApp);
    await expectEnvelope(await get('C1'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_FEC_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await turnFundingOn(testApp);
    const loggedOut = await get('C99000001');
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get('C99000001', { auth })).text()).toBe(await loggedOut.text());
  });

  it('hides what the viewer may not see', async () => {
    await turnFundingOn(testApp);
    const unknown = await (await get(UNKNOWN_FEC_ID)).text();
    await testApp.deps.db.execute(
      sql`update donor_entities set retired_at = now() where fec_committee_id = 'C99000002'`,
    );
    expect(await (await get('C99000002')).text()).toBe(unknown);
  });

  it('rate-limited', async () => {
    await turnFundingOn(testApp);
    const { userId, auth } = await viewerAuth(testApp);
    const left = await fillFundingWindow(testApp, userId);
    const response = await get('C99000001', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnFundingOff(testApp);
    const offText = await (await get('C99000003')).text();
    await turnFundingOn(testApp);
    expect(offText).toBe(await (await get(UNKNOWN_FEC_ID)).text());
    expect((await get('C99000003')).status).toBe(200);
  });

  it('no-store', async () => {
    await turnFundingOff(testApp);
    await expectEnvelope(await get('C99000003'), 'not_found');
    await turnFundingOn(testApp);
    await okBody(await get('C99000003'));
    await expectEnvelope(await get(UNKNOWN_FEC_ID), 'not_found');
  });

  it('no forbidden key', async () => {
    await turnFundingOn(testApp);
    for (const fecId of ['C99000001', 'C99000002', 'C99000003', 'C99000004']) {
      await okBody(await get(fecId));
    }
  });

  it('a committee with a page answers and one without is 404', async () => {
    await turnFundingOn(testApp);
    const noPage = await insertGiver(
      testApp.deps.db,
      { fecId: 'C99000700', name: 'FIXTURE SMALL PAC', type: 'Q' },
      { page: false },
    );
    await insertDirect(testApp.deps.db, noPage, 'C99000011', 2_000_000);
    expect((await get('C99000001')).status).toBe(200);
    await expectEnvelope(await get('C99000700'), 'not_found');
  });

  it("United Democracy Project's page carries the funder fact at 26.6% and AIPAC's own words", async () => {
    await turnFundingOn(testApp);
    const udp = await committeeOf('C99000003');
    expect(udp.facts.slice(0, 2)).toEqual([
      {
        line: {
          template: 'money.funded',
          values: {
            committee: 'United Democracy Project',
            amountCents: 3_000_000_000,
            funder: 'AIPAC',
            cycle: 2026,
            shareBp: 2_660,
          },
        },
        reportTarget: { targetType: 'entity_link', targetKey: w.links.udpFunder.sourceKey },
        itemUrl: `/committees/C99000003?fact=${encodeURIComponent(w.links.udpFunder.sourceKey)}`,
      },
      {
        line: {
          template: 'money.own_words',
          values: {
            organization: 'AIPAC',
            committee: 'United Democracy Project',
            quote: 'the AIPAC-backed super PAC',
            site: 'aipac.example.test',
            readOn: '2026-10-01',
          },
        },
        reportTarget: { targetType: 'entity_link', targetKey: w.links.udpOwnWords.sourceKey },
        itemUrl: `/committees/C99000003?fact=${encodeURIComponent(w.links.udpOwnWords.sourceKey)}`,
      },
    ]);
  });

  it('a super PAC with four individual contributors reads receipts_mix_small', async () => {
    await turnFundingOn(testApp);
    // The database holds no count under five: four contributors are stored as no count.
    const udp = await committeeOf('C99000003');
    expect(udp.facts.at(-1)).toEqual({
      line: {
        template: 'money.receipts_mix_small',
        values: { committee: 'United Democracy Project' },
      },
      reportTarget: null,
      itemUrl: null,
    });
    await testApp.deps.db.execute(
      sql`update money_filers
          set receipts_individual_contributors = 5, receipts_individuals_cents = 2000000000,
              receipts_orgs_cents = 4000000000
          where entity_id = ${w.committees.udp.id}::uuid`,
    );
    expect((await committeeOf('C99000003')).facts.at(-1)?.line).toEqual({
      template: 'money.receipts_mix',
      values: {
        committee: 'United Democracy Project',
        receiptsCents: 6_000_000_000,
        cycle: 2026,
        individualsBp: 3_333,
        organizationsBp: 6_667,
      },
    });
    // A PAC that is not a super PAC or a hybrid PAC carries no mix.
    expect((await committeeOf('C99000001')).facts).toEqual([]);
  });

  it('reach by chamber equals the comparison rows', async () => {
    await turnFundingOn(testApp);
    const udp = await committeeOf('C99000003');
    const rows = await testApp.deps.db.execute<{
      cycle: number;
      channel: string;
      house: number;
      senate: number;
    }>(
      sql`select cycle, channel, officeholders_house as house, officeholders_senate as senate
          from money_comparisons
          where entity_id = ${w.committees.udp.id}::uuid and campaign_group = 'all'
          order by cycle desc, channel`,
      'objects',
    );
    expect(udp.reach).toEqual(rows);
    expect(udp.reach).toHaveLength(2);
  });

  it('no key lists recipients', async () => {
    await turnFundingOn(testApp);
    for (const fecId of ['C99000001', 'C99000003']) {
      const keys = keysOf(await committeeOf(fecId));
      for (const forbidden of [
        'recipients',
        'recipientCommittee',
        'people',
        'personId',
        'rank',
        'party',
        'vote',
      ]) {
        expect(keys.has(forbidden)).toBe(false);
      }
    }
  });

  it('a funder fact carries its report target and a held one is absent', async () => {
    await turnFundingOn(testApp);
    const funder = w.links.udpFunder;
    const before = await committeeOf('C99000003');
    expect(before.facts.map((f) => f.reportTarget?.targetKey)).toContain(funder.sourceKey);
    await insertRecordHold(testApp.deps.db, {
      targetType: 'entity_link',
      targetKey: funder.sourceKey,
      targetId: funder.id,
    });
    const held = await committeeOf('C99000003');
    expect(held.facts.map((f) => f.line.template)).not.toContain('money.funded');
    await insertRecordOverride(testApp.deps.db, {
      targetType: 'entity_link',
      targetKey: w.links.udpOwnWords.sourceKey,
      targetId: w.links.udpOwnWords.id,
      value: { target_type: 'entity_link', action: 'withdraw' },
    });
    const withdrawn = await committeeOf('C99000003');
    expect(withdrawn.facts.map((f) => f.line.template)).toEqual(['money.receipts_mix_small']);
  });

  it('a transfer to a committee with no page has no page link', async () => {
    await turnFundingOn(testApp);
    const db = testApp.deps.db;
    const noPage = await insertGiver(
      db,
      { fecId: 'C99000701', name: 'FIXTURE NO PAGE PAC', type: 'Q' },
      { page: false },
    );
    await insertEntityLink(db, {
      from: ref(w.committees.udp),
      to: ref(noPage),
      linkType: 'transfer_to',
      cycle: 2026,
      amountCents: 2_500_000,
      sourceUrl: 'https://www.fec.gov/data/committee/C99000003/',
      sourceKey: entityLinkKey({
        fromEntityKey: 'fec:C99000003',
        linkType: 'transfer_to',
        toKey: noPage.sourceKey,
        cycle: 2026,
      }),
    });
    await insertEntityLink(db, {
      from: ref(w.committees.udp),
      to: ref(w.committees.jstreet),
      linkType: 'transfer_to',
      cycle: 2026,
      amountCents: 1_500_000,
      sourceUrl: 'https://www.fec.gov/data/committee/C99000003/',
      sourceKey: entityLinkKey({
        fromEntityKey: 'fec:C99000003',
        linkType: 'transfer_to',
        toKey: 'fec:C99000004',
        cycle: 2026,
      }),
    });
    await db.execute(
      sql`insert into entity_links (id, source_key, link_type, from_entity_id, to_committee_id, to_name,
                                    cycle, amount_cents, source_url, reviewed_on)
          values (gen_random_uuid(), 'fec:C99000003|transfer_to|fec:C99000702|2026', 'transfer_to',
                  ${w.committees.udp.id}::uuid, 'C99000702', 'FIXTURE UNNAMED PAC', 2026, 1000000,
                  'https://www.fec.gov/data/committee/C99000003/', '2026-10-01')`,
    );
    const udp = await committeeOf('C99000003');
    expect(udp.transfers).toEqual(
      expect.arrayContaining([
        {
          cycle: 2026,
          to: {
            key: 'fec:C99000701',
            fecId: 'C99000701',
            name: 'FIXTURE NO PAGE PAC',
            hasPage: false,
          },
          amountCents: 2_500_000,
        },
        {
          cycle: 2026,
          to: { key: 'fec:C99000004', fecId: 'C99000004', name: 'JStreetPAC', hasPage: true },
          amountCents: 1_500_000,
        },
        {
          cycle: 2026,
          to: {
            key: 'fec:C99000702',
            fecId: 'C99000702',
            name: 'FIXTURE UNNAMED PAC',
            hasPage: false,
          },
          amountCents: 1_000_000,
        },
      ]),
    );
    expect(udp.transfers).toHaveLength(3);
  });

  it('an unreconciled filer and a bulk filer carry their status lines', async () => {
    await turnFundingOn(testApp);
    await testApp.deps.db.execute(
      sql`update money_filers
          set line23_status = 'lagging', itemised_from = 'bulk', raw_filings = null,
              line23_summary_cents = 900000000, line23_itemised_cents = 880000000
          where entity_id = ${w.committees.aipac.id}::uuid`,
    );
    const aipac = await committeeOf('C99000001');
    expect(aipac.filers).toEqual([
      {
        cycle: 2026,
        line23Status: 'lagging',
        spendStatus: null,
        filerAsOf: {
          template: 'money.filer_asof_lagging',
          values: {
            committee: 'AIPAC PAC',
            cycle: 2026,
            oCents: 880_000_000,
            sCents: 900_000_000,
            through: '2026-09-30',
          },
        },
        notShown: false,
      },
    ]);
    await insertMoneyFiler(testApp.deps.db, {
      entity: ref(w.committees.aipac),
      cycle: 2024,
      line23Status: 'unreconciled',
      itemisedFrom: 'raw',
      rawFilings: [],
    });
    expect((await committeeOf('C99000001')).filers.map((f) => [f.cycle, f.notShown])).toEqual([
      [2026, false],
      [2024, true],
    ]);
  });
});

describe('GET /v1/committees/:fecId topics', () => {
  it('a committee listed on a topic has a page while the lists are published and none before', async () => {
    const f = await insertTopicFixture(testApp.deps.db, w);
    await turnFundingOn(testApp);
    await expectEnvelope(await get('C99000710'), 'not_found');
    await publishTopicLists(testApp);
    const listed = await committeeOf('C99000710');
    expect(listed).toMatchObject({ key: 'fec:C99000710', name: 'FIXTURE ISRAEL PAC' });
    expect(listed.topics.map((t) => t.issueId)).toEqual([LIST_ISSUE]);
    // A queued, a rejected or a withdrawn placement gives no page.
    for (const fecId of ['C99000711', 'C99000712', 'C99000713']) {
      await expectEnvelope(await get(fecId), 'not_found');
    }
    await withdrawPlacement(testApp.deps.db, f.links.listedNoPage);
    await expectEnvelope(await get('C99000710'), 'not_found');
  });

  it('its topics carry the basis lines', async () => {
    const f = await insertTopicFixture(testApp.deps.db, w);
    const second = await insertEntityTopicLink(testApp.deps.db, {
      entity: w.committees.udp,
      issueId: SHORT_ISSUE,
      basis: 'name',
      term: 'FIXTURE',
      reviewedOn: '2026-10-05',
    });
    await publishTopicLists(testApp);
    const udp = await committeeOf('C99000003');
    expect(udp.topics).toEqual([
      {
        issueId: SHORT_ISSUE,
        topicName: SHORT_TOPIC_NAME,
        basis: 'name',
        line: { template: 'money.basis_name', values: { term: 'FIXTURE' } },
        underReview: false,
        itemUrl: `/committees/C99000003?topic=${SHORT_ISSUE}`,
        reportTarget: { targetType: 'entity_topic_link', targetKey: second.sourceKey },
      },
      {
        issueId: LIST_ISSUE,
        topicName: LIST_TOPIC_NAME,
        basis: 'connected_org_statement',
        line: {
          template: 'money.basis_connected_org',
          values: {
            organization: 'AIPAC',
            quote: 'the fixture organization works for the fixture subject',
            site: 'aipac.example.test',
            readOn: '2026-10-01',
          },
        },
        underReview: false,
        itemUrl: `/committees/C99000003?topic=${LIST_ISSUE}`,
        reportTarget: { targetType: 'entity_topic_link', targetKey: f.links.udp.sourceKey },
      },
    ]);
    // A held placement shows under review with its basis; a withdrawn one is left out.
    await holdPlacement(testApp.deps.db, f.links.udp);
    expect((await committeeOf('C99000003')).topics.map((t) => [t.issueId, t.underReview])).toEqual([
      [SHORT_ISSUE, false],
      [LIST_ISSUE, true],
    ]);
    await withdrawPlacement(testApp.deps.db, second);
    expect((await committeeOf('C99000003')).topics.map((t) => t.issueId)).toEqual([LIST_ISSUE]);
  });

  it('topics are empty while not published', async () => {
    await insertTopicFixture(testApp.deps.db, w);
    await turnFundingOn(testApp);
    expect((await committeeOf('C99000003')).topics).toEqual([]);
    await publishTopicLists(testApp);
    expect((await committeeOf('C99000003')).topics).toHaveLength(1);
    await testApp.deps.db.execute(
      sql`update money_scopes set topic_lines_live = false where scope = 'federal'`,
    );
    await turnFundingOn(testApp);
    expect((await committeeOf('C99000003')).topics).toEqual([]);
  });
});

describe('GET /v1/committees/:fecId registrant', () => {
  it('a linked registrant shows its name and issue codes', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    expect((await committeeOf(m.registrantFecId)).registrant).toEqual({
      name: 'Fixture Registrant Group',
      issueCodes: ['DEF', 'FOR'],
    });
  });

  it('a registrant whose issue codes are not read sends issueCodes null', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    expect((await committeeOf(m.unreadRegistrantFecId)).registrant).toEqual({
      name: 'Fixture Registrant Unread',
      issueCodes: null,
    });
  });

  it('a committee with no registrant sends null', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    expect((await committeeOf(m.plainCommitteeFecId)).registrant).toBeNull();
    expect((await committeeOf(w.committees.udp.fecCommitteeId ?? '')).registrant).toBeNull();
  });

  it('no key of the page names a lobbyist', async () => {
    const m = await insertM16FundingFixture(testApp.deps.db);
    await turnFundingOn(testApp);
    for (const fecId of [m.registrantFecId, m.unreadRegistrantFecId]) {
      const body = await okBody(await get(fecId));
      // `fecKind.isLobbyistRegistrant` is the committee's own FEC master flag (CommitteeDetail),
      // not a lobbyist; every other key of the raw body is walked.
      const walked = structuredClone(body) as { fecKind: Record<string, unknown> };
      expect(Object.keys(walked.fecKind)).toContain('isLobbyistRegistrant');
      delete walked.fecKind.isLobbyistRegistrant;
      expect([...keysOf(walked)].filter((key) => key.toLowerCase().includes('lobbyist'))).toEqual(
        [],
      );
      expect(JSON.stringify(body)).not.toContain('400100');
    }
  });
});
