import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseExecutiveOrdersPage } from '../sources/federal-register.ts';
import type { ExecutiveOrder } from '../sources/federal-register.ts';
import { emptyPresidentActionCounts, parseBillPresidentActions } from '../sources/govinfo.ts';
import type { BillPresidentActions } from '../sources/govinfo.ts';
import { parseSenateTieBreaker } from '../sources/senate-lis.ts';
import type { SenateTieBreaker } from '../sources/senate-lis.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  PRESIDENT_1,
  PRESIDENT_2,
  PRESIDENT_OFFICE,
  VICE_PRESIDENT_2,
  VICE_PRESIDENT_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { buildFederalExecutive, federalDrafts, tieBreakerCandidates } from './executive-federal.ts';
import type { FederalExecutiveInput } from './executive-federal.ts';

const SOURCES = join(import.meta.dirname, '..', 'sources', '__fixtures__');
const NOW = new Date('2026-12-13T12:00:00.000Z');

async function savedText(...parts: string[]): Promise<string> {
  return Buffer.from((await readSavedSample(join(SOURCES, ...parts))).bytes).toString('utf8');
}

async function bill(name: string, key: string): Promise<BillPresidentActions> {
  return parseBillPresidentActions(await savedText('govinfo-actions', name), key);
}

async function savedOrders(): Promise<ExecutiveOrder[]> {
  return [
    ...parseExecutiveOrdersPage(await savedText('federal-register', 'executive-orders-page-1.json'))
      .orders,
  ];
}

async function savedTie(): Promise<SenateTieBreaker> {
  return parseSenateTieBreaker(await savedText('senate-tie-breaker', 'vote_119_1_00372.xml'));
}

function input(parts: Partial<FederalExecutiveInput>): FederalExecutiveInput {
  return {
    billStatus: { bills: [] },
    orders: { status: 'ok', orders: [] },
    tieBreakers: { status: 'ok', tieBreakers: [] },
    holders: fixtureHolderIndex(),
    presidentOfficeKey: PRESIDENT_OFFICE,
    vicePresidentOfficeKey: VICE_PRESIDENT_OFFICE,
    now: NOW,
    ...parts,
  };
}

function order(orders: readonly ExecutiveOrder[], number: string): ExecutiveOrder {
  const found = orders.find((o) => o.orderNumber === number);
  if (found === undefined) throw new Error(`the saved page has no order ${number}`);
  return found;
}

describe('federal executive actions', () => {
  it('an order signed on an inauguration day resolves by the term dates and the named President', async () => {
    const orders = await savedOrders();
    // The fixture's Presidents are made up: the saved orders are given their names here.
    const inauguration = { ...order(orders, '14148'), presidentName: 'Briar T. Fixture' };
    const dayBefore = { ...order(orders, '14145'), presidentName: 'Alden Q. Fixture Jr.' };
    const out = buildFederalExecutive(
      input({ orders: { status: 'ok', orders: [inauguration, dayBefore] } }),
    );
    expect(out.rows.map((row) => [row.key, row.person_key, row.holder_basis])).toEqual([
      ['exec:US:executive_order:14145', PRESIDENT_1, 'term_dates_and_source'],
      ['exec:US:executive_order:14148', PRESIDENT_2, 'term_dates_and_source'],
    ]);
    const row = out.rows[1];
    expect(row).toMatchObject({
      kind: 'executive_order',
      scope: 'US',
      office_key: PRESIDENT_OFFICE,
      holder_conflict: false,
      measure_key: null,
      identifier: 'E.O. 14148',
      title: 'Initial Rescissions of Harmful Executive Orders and Actions',
      action_date: '2025-01-20',
      action_text: 'Executive Order 14148',
      number: '14148',
      agreement_model: null,
      source_url:
        'https://www.federalregister.gov/documents/2025/01/28/2025-01901/initial-rescissions-of-harmful-executive-orders-and-actions',
      document_url:
        'https://www.federalregister.gov/documents/full_text/text/2025/01/28/2025-01901.txt',
      checked_at: NOW.toISOString(),
    });
    expect(out.report.source_agreed).toBe(2);
    expect(out.report.single_source).toBe(0);
    expect(out.report.holder.resolved).toBe(2);
  });

  it('a Federal Register President who differs from the officeholder is a kept conflict', async () => {
    const out = buildFederalExecutive(
      input({ orders: { status: 'ok', orders: [order(await savedOrders(), '14148')] } }),
    );
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({
      key: 'exec:US:executive_order:14148',
      person_key: null,
      holder_basis: null,
      holder_conflict: true,
    });
    expect(out.queues.holderConflicts).toEqual([
      {
        key: 'exec:US:executive_order:14148',
        kind: 'executive_order',
        office_key: PRESIDENT_OFFICE,
        action_date: '2025-01-20',
        named: 'Donald Trump',
        by_dates: 'Briar T. Fixture',
        by_dates_person_key: PRESIDENT_2,
      },
    ]);
    expect(out.report.holder_conflicts).toBe(1);
    expect(out.report.holder.named_differs).toBe(1);
  });

  it('a signed bill is the President’s act on the day, with its law and links', async () => {
    const out = buildFederalExecutive(
      input({
        billStatus: {
          bills: [await bill('BILLSTATUS-119hjres35.xml', 'congress:119:hjres:35')],
        },
      }),
    );
    expect(out.rows).toEqual([
      {
        key: 'exec:US:bill_signed:congress:119:hjres:35',
        kind: 'bill_signed',
        scope: 'US',
        office_key: PRESIDENT_OFFICE,
        person_key: PRESIDENT_2,
        holder_basis: 'term_dates',
        holder_conflict: false,
        measure_key: 'congress:119:hjres:35',
        identifier: 'H.J.Res. 35',
        title: expect.any(String),
        action_date: '2025-03-14',
        action_text: 'Signed by President.',
        number: 'Public Law 119-2',
        agreement_model: null,
        source_url:
          'https://www.govinfo.gov/bulkdata/BILLSTATUS/119/hjres/BILLSTATUS-119hjres35.xml',
        document_url:
          'https://www.govinfo.gov/content/pkg/BILLS-119hjres35enr/xml/BILLS-119hjres35enr.xml',
        checked_at: NOW.toISOString(),
      },
    ]);
    expect(out.report.single_source).toBe(1);
  });

  it('a veto override is dated on the second chamber’s action', async () => {
    const out = buildFederalExecutive(
      input({
        billStatus: { bills: [await bill('BILLSTATUS-114s2040.xml', 'congress:114:s:2040')] },
      }),
    );
    expect(out.rows.map((row) => [row.key, row.action_date, row.number])).toEqual([
      ['exec:US:bill_vetoed:congress:114:s:2040', '2016-09-23', null],
      [
        'exec:US:veto_overridden:congress:114:s:2040@2016-09-28',
        '2016-09-28',
        'Public Law 114-222',
      ],
    ]);
    expect(out.rows[1]?.action_text).toMatch(/^Passed House over veto: /);
    // No officeholder row of the fixture covers 2016: the acts stay under the office.
    expect(out.rows.every((row) => row.person_key === null && row.holder_basis === null)).toBe(
      true,
    );
    expect(out.report.holder.no_row).toBe(2);
    expect(out.report.by_kind.veto_overridden).toBe(1);
  });

  it('a tie-breaking vote is the Vice President’s, from the Senate file', async () => {
    const out = buildFederalExecutive(
      input({ tieBreakers: { status: 'ok', tieBreakers: [await savedTie()] } }),
    );
    expect(out.rows).toEqual([
      expect.objectContaining({
        key: 'exec:US:tie_breaking_vote:senate:119:1:372',
        kind: 'tie_breaking_vote',
        office_key: VICE_PRESIDENT_OFFICE,
        person_key: VICE_PRESIDENT_2,
        holder_basis: 'term_dates',
        measure_key: null,
        title: 'On Passage of the Bill H.R. 1',
        action_date: '2025-07-01',
        action_text: 'Yea',
        source_url:
          'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1191/vote_119_1_00372.htm',
        document_url: null,
      }),
    ]);
  });

  it('an empty or another tie-breaker gives no row', async () => {
    const tie = await savedTie();
    const { drafts, dropped } = federalDrafts(
      input({
        tieBreakers: {
          status: 'ok',
          tieBreakers: [
            { ...tie, byWhom: null, vote: null },
            { ...tie, voteNumber: 373, byWhom: 'President pro tempore' },
          ],
          unavailable: 2,
        },
      }),
    );
    expect(drafts).toEqual([]);
    expect(dropped).toEqual({ senate_unavailable: 2, tie_breaker_not_vice_president: 1 });
  });

  it('a refused host writes none of its kind and is counted', async () => {
    const out = buildFederalExecutive(
      input({
        billStatus: {
          bills: [await bill('BILLSTATUS-118hjres30.xml', 'congress:118:hjres:30')],
          counts: { ...emptyPresidentActionCounts(), unknown_president_action: 2 },
        },
        orders: { status: 'refused' },
        tieBreakers: { status: 'refused' },
      }),
    );
    expect(out.rows.map((row) => row.kind)).toEqual(['bill_vetoed']);
    expect(out.report.dropped).toEqual({
      federal_register_refused: 1,
      senate_refused: 1,
      unknown_president_action: 2,
    });
  });

  it('rows are byte-stable whatever the order of the inputs', async () => {
    const bills = [
      await bill('BILLSTATUS-119hjres35.xml', 'congress:119:hjres:35'),
      await bill('BILLSTATUS-118hjres30.xml', 'congress:118:hjres:30'),
      await bill('BILLSTATUS-114s2040.xml', 'congress:114:s:2040'),
    ];
    const orders = await savedOrders();
    const ties = [await savedTie()];
    const a = buildFederalExecutive(
      input({
        billStatus: { bills },
        orders: { status: 'ok', orders },
        tieBreakers: { status: 'ok', tieBreakers: ties },
      }),
    );
    const b = buildFederalExecutive(
      input({
        billStatus: { bills: [...bills].reverse() },
        orders: { status: 'ok', orders: [...orders].reverse() },
        tieBreakers: { status: 'ok', tieBreakers: ties },
      }),
    );
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    const keys = a.rows.map((row) => row.key);
    expect(keys).toEqual([...keys].sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y))));
    expect(a.report.rows).toBe(3 + 1 + 14 + 1);
  });

  it('tie-breaker candidates are the Senate roll calls with equal yeas and nays', () => {
    expect(
      tieBreakerCandidates([
        { key: 'senate:119:1:372', yeas: 50, nays: 50 },
        { key: 'senate:119:1:15', yeas: 50, nays: 50 },
        { key: 'senate:119:1:371', yeas: 51, nays: 49 },
        { key: 'house:119:1:9', yeas: 200, nays: 200 },
        { key: 'senate:119:1:372', yeas: 50, nays: 50 },
      ]),
    ).toEqual(['senate:119:1:15', 'senate:119:1:372']);
  });

  it('emits White House executive orders on signing day and joins them once the Federal Register prints them', () => {
    const whOrder = {
      postId: '59320',
      kind: 'executive_order' as const,
      title: 'PROTECTING THE INTEGRITY OF THE SUPPLEMENTAL NUTRITION ASSISTANCE PROGRAM',
      url: 'https://www.whitehouse.gov/presidential-actions/2026/12/protecting-snap/',
      publishedAt: '2026-12-24T01:15:00.000Z',
      publishedDate: '2026-12-23',
      signingDate: '2026-12-23',
      categories: ['Presidential Actions', 'Executive Orders'],
      text: 'By the authority vested in me...',
    };

    // Before Federal Register publication: White House order stands as pending (number: null).
    const beforePrint = buildFederalExecutive(
      input({
        whiteHouseFeed: { status: 'ok', actions: [whOrder] },
      }),
    );
    expect(beforePrint.rows).toHaveLength(1);
    expect(beforePrint.rows[0]).toMatchObject({
      key: 'exec:US:executive_order:wh-59320',
      kind: 'executive_order',
      office_key: PRESIDENT_OFFICE,
      person_key: PRESIDENT_2,
      holder_basis: 'term_dates',
      number: null,
      identifier: null,
      action_date: '2026-12-23',
      source_url: whOrder.url,
    });

    // After Federal Register prints it (even with 1-day post-date lag and Title Case): joined cleanly!
    const afterPrint = buildFederalExecutive(
      input({
        orders: {
          status: 'ok',
          orders: [
            {
              documentNumber: '2026-29001',
              orderNumber: '14450',
              documentType: 'Executive Order',
              title: 'Protecting the Integrity of the Supplemental Nutrition Assistance Program',
              signingDate: '2026-12-22',
              publicationDate: '2026-12-29',
              presidentName: 'Briar T. Fixture',
              htmlUrl: 'https://www.federalregister.gov/documents/2026/12/29/2026-29001/snap',
              rawTextUrl: null,
              citation: '91 FR 60100',
            },
          ],
        },
        whiteHouseFeed: { status: 'ok', actions: [whOrder] },
      }),
    );
    expect(afterPrint.rows.map((r) => r.key)).toEqual(['exec:US:executive_order:14450']);
    expect(afterPrint.report.dropped['whitehouse_orders_joined']).toBe(1);
  });
});
