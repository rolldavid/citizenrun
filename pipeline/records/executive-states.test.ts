import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DumpTables, TableRead } from '../sources/openstates-dump/source.ts';
import { decodeRestoredTable } from '../sources/openstates-dump/tables.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import {
  EXECUTIVE_FULL_VERSION,
  GOVERNOR_1,
  GOVERNOR_2,
  GOVERNOR_NC_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { buildHolderIndex } from './executive-holders.ts';
import {
  BECAME_LAW_UNSIGNED,
  STATE_EXECUTIVE_CLASSES,
  STATE_EXECUTIVE_SINCE,
  actionDate,
  billActionFromDumpRow,
  executiveActionsFromBillActions,
  governorOfficeKey,
  readStateExecutiveInputs,
  stateOfJurisdiction,
} from './executive-states.ts';
import type { StateBill, StateBillAction } from './executive-states.ts';

const FIXTURE = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'openstates-billaction',
  'zz-opencivicdata_billaction.copy',
);
const index = fixtureHolderIndex();
const NOW = '2026-12-13T06:00:00.000Z';
const BILL = (suffix: string): string => `ocd-bill/00000000-0000-4000-8000-0000000000${suffix}`;
const MEASURE = (suffix: string): string => `openstates:${BILL(suffix)}`;
const KEY = (kind: string, ref: string): string => `exec:NC:${kind}:${ref}`;

/** Every row of the fixture table, as the reader decodes it (no filter). */
async function fixtureRows(): Promise<DumpRow[]> {
  const rows: DumpRow[] = [];
  for await (const row of decodeRestoredTable(
    createReadStream(FIXTURE),
    'opencivicdata_billaction',
    () => true,
  )) {
    rows.push(row);
  }
  return rows;
}

async function fixtureActions(): Promise<StateBillAction[]> {
  return (await fixtureRows())
    .map((row) => billActionFromDumpRow(row))
    .filter((action): action is StateBillAction => action !== null);
}

function bill(suffix: string, identifier: string): [string, StateBill] {
  return [
    BILL(suffix),
    {
      identifier,
      title: `A fixture bill ${identifier}`,
      sourceUrl: `https://legislature.example.test/bills/${identifier.replace(' ', '')}`,
    },
  ];
}

const BILLS: ReadonlyMap<string, StateBill> = new Map([
  bill('a1', 'HB 101'),
  bill('b1', 'SB 102'),
  bill('c1', 'HB 103'),
  bill('d1', 'HB 104'),
  bill('e1', 'SB 105'),
  bill('f1', 'HB 106'),
  bill('a7', 'HB 107'),
  bill('a8', 'SB 108'),
]);

function action(over: Partial<StateBillAction> & { billId: string }): StateBillAction {
  return {
    description: 'Fixture action',
    date: '2025-03-01',
    classification: [],
    order: 1,
    ...over,
  };
}

function run(actions: Iterable<StateBillAction>, bills: ReadonlyMap<string, StateBill> = BILLS) {
  return executiveActionsFromBillActions('NC', bills, actions, index, GOVERNOR_NC_OFFICE, NOW);
}

describe('the governors’ actions of one state', () => {
  it('maps each classification of the fixture', async () => {
    const { output } = run(await fixtureActions());
    expect(output.rows.map((row) => [row.key, row.kind, row.action_date])).toEqual([
      [KEY('bill_became_law_unsigned', MEASURE('c1')), 'bill_became_law_unsigned', '2023-08-01'],
      [KEY('bill_line_item_veto', MEASURE('e1')), 'bill_line_item_veto', '2025-07-01'],
      [KEY('bill_signed', MEASURE('a1')), 'bill_signed', '2025-06-30'],
      // A signature of 2022: inside the window that starts on 2017-01-01.
      [KEY('bill_signed', MEASURE('a7')), 'bill_signed', '2022-06-30'],
      [KEY('bill_signed', MEASURE('a8')), 'bill_signed', '2024-12-27'],
      [KEY('bill_vetoed', MEASURE('b1')), 'bill_vetoed', '2025-07-03'],
      [KEY('veto_overridden', `${MEASURE('b1')}@2025-07-08`), 'veto_overridden', '2025-07-08'],
      [KEY('veto_overridden', `${MEASURE('b1')}@2025-07-29`), 'veto_overridden', '2025-07-29'],
    ]);
    expect(output.report.dropped).toEqual({
      became_law_other: 2,
      override_without_veto: 1,
    });
    expect(output.report.by_kind).toMatchObject({
      bill_signed: 3,
      bill_vetoed: 1,
      bill_line_item_veto: 1,
      bill_pocket_veto: 0,
      bill_became_law_unsigned: 1,
      veto_overridden: 2,
    });
    expect(Object.values(STATE_EXECUTIVE_CLASSES).sort()).toEqual([
      'bill_became_law_unsigned',
      'bill_line_item_veto',
      'bill_signed',
      'bill_vetoed',
      'veto_overridden',
    ]);
  });

  it('writes each act as the source states it', async () => {
    const { output } = run(await fixtureActions());
    const vetoed = output.rows.find((row) => row.kind === 'bill_vetoed');
    expect(vetoed).toEqual({
      key: KEY('bill_vetoed', MEASURE('b1')),
      kind: 'bill_vetoed',
      scope: 'NC',
      office_key: GOVERNOR_NC_OFFICE,
      person_key: GOVERNOR_2,
      holder_basis: 'term_dates',
      holder_conflict: false,
      measure_key: MEASURE('b1'),
      identifier: 'SB 102',
      title: 'A fixture bill SB 102',
      action_date: '2025-07-03',
      // The source's words, with its line break as a space.
      action_text: 'Vetoed 7/3/2025 Objections filed',
      number: null,
      agreement_model: null,
      source_url: 'https://legislature.example.test/bills/SB102',
      document_url: null,
      checked_at: NOW,
    });
    // No source names the governor: every row stands on one source (R3).
    expect(output.report.single_source).toBe(output.rows.length);
    expect(output.queues.holderConflicts).toEqual([]);
  });

  it('does not write a became-law after a signature', async () => {
    const { output } = run((await fixtureActions()).filter((a) => a.billId === BILL('a1')));
    expect(output.rows.map((row) => row.kind)).toEqual(['bill_signed']);
    expect(output.report.dropped).toEqual({ became_law_other: 1 });
    // Words that say "without signature" do not outweigh a signature on the bill.
    const signedThenUnsigned = run([
      action({
        billId: BILL('a1'),
        classification: ['executive-signature'],
        date: '2025-06-30',
        order: 1,
      }),
      action({
        billId: BILL('a1'),
        classification: ['became-law'],
        description: 'Became law without signature',
        date: '2025-07-15',
        order: 2,
      }),
    ]);
    expect(signedThenUnsigned.output.rows.map((row) => row.kind)).toEqual(['bill_signed']);
  });

  it('writes a became-law "without signature" with no signature as unsigned', () => {
    for (const description of [
      "Became law without Governor's signature",
      'Became law without the governor signature',
      'BECAME LAW WITHOUT GOVERNORS SIGNATURE',
      'Law without signature',
    ]) {
      const { output } = run([
        action({ billId: BILL('c1'), classification: ['became-law'], description }),
      ]);
      expect(output.rows.map((row) => row.kind)).toEqual(['bill_became_law_unsigned']);
      expect(output.rows[0]?.action_text).toBe(description);
    }
    expect(BECAME_LAW_UNSIGNED.test('Chapter 12, Session Laws')).toBe(false);
    expect(BECAME_LAW_UNSIGNED.test('Signature of the governor')).toBe(false);
    // A vetoed bill that became law is never "unsigned", whatever the words say.
    const vetoed = run([
      action({ billId: BILL('c1'), classification: ['executive-veto'], date: '2025-03-01' }),
      action({
        billId: BILL('c1'),
        classification: ['became-law'],
        description: 'Became law without signature',
        date: '2025-04-01',
      }),
    ]);
    expect(vetoed.output.rows.map((row) => row.kind)).toEqual(['bill_vetoed']);
    expect(vetoed.output.report.dropped).toEqual({ became_law_other: 1 });
  });

  it('does not write an override without an earlier veto', () => {
    const lone = run([
      action({ billId: BILL('d1'), classification: ['veto-override-passage'], date: '2024-03-05' }),
    ]);
    expect(lone.output.rows).toEqual([]);
    expect(lone.output.report.dropped).toEqual({ override_without_veto: 1 });
    // A veto after the override is not an earlier veto.
    const later = run([
      action({ billId: BILL('d1'), classification: ['veto-override-passage'], date: '2024-03-05' }),
      action({ billId: BILL('d1'), classification: ['executive-veto'], date: '2024-04-01' }),
    ]);
    expect(later.output.rows.map((row) => row.kind)).toEqual(['bill_vetoed']);
    // On one day the action order decides.
    const sameDay = run([
      action({
        billId: BILL('d1'),
        classification: ['executive-veto'],
        date: '2024-03-05',
        order: 4,
      }),
      action({
        billId: BILL('d1'),
        classification: ['veto-override-passage'],
        date: '2024-03-05',
        order: 5,
      }),
    ]);
    expect(sameDay.output.rows.map((row) => row.key)).toEqual([
      KEY('bill_vetoed', MEASURE('d1')),
      KEY('veto_overridden', `${MEASURE('d1')}@2024-03-05`),
    ]);
    // A line-item veto is not a veto of the bill.
    const lineItem = run([
      action({
        billId: BILL('d1'),
        classification: ['executive-veto-line-item'],
        date: '2024-03-01',
      }),
      action({ billId: BILL('d1'), classification: ['veto-override-passage'], date: '2024-03-05' }),
    ]);
    expect(lineItem.output.rows.map((row) => row.kind)).toEqual(['bill_line_item_veto']);
  });

  it('lets a veto before the window allow an override inside it', () => {
    const { output } = run([
      action({ billId: BILL('d1'), classification: ['executive-veto'], date: '2016-12-20' }),
      action({ billId: BILL('d1'), classification: ['veto-override-passage'], date: '2017-01-10' }),
    ]);
    expect(output.rows.map((row) => row.key)).toEqual([
      KEY('veto_overridden', `${MEASURE('d1')}@2017-01-10`),
    ]);
    expect(output.report.dropped).toEqual({ before_window: 1 });
  });

  it('resolves the governor holding office on the date', async () => {
    const { output } = run(await fixtureActions());
    const byKey = new Map(output.rows.map((row) => [row.key, row]));
    expect(byKey.get(KEY('bill_became_law_unsigned', MEASURE('c1')))?.person_key).toBe(GOVERNOR_1);
    expect(byKey.get(KEY('bill_signed', MEASURE('a1')))?.person_key).toBe(GOVERNOR_2);
    expect(byKey.get(KEY('bill_signed', MEASURE('a1')))?.holder_basis).toBe('term_dates');
  });

  it('keeps person_key null for a bill acted on in a vacancy gap', async () => {
    const { output } = run(await fixtureActions());
    const gap = output.rows.find((row) => row.key === KEY('bill_signed', MEASURE('a8')));
    expect(gap?.action_date).toBe('2024-12-27');
    expect(gap?.person_key).toBeNull();
    expect(gap?.holder_basis).toBeNull();
    expect(gap?.holder_conflict).toBe(false);
    expect(output.report.holder).toMatchObject({ resolved: 7, no_row: 1 });
  });

  it('counts an action it cannot write', () => {
    const noPage = new Map(BILLS);
    noPage.set(BILL('e1'), { identifier: 'SB 105', title: 'A fixture bill', sourceUrl: null });
    const { output } = run(
      [
        action({ billId: BILL('e1'), classification: ['executive-signature'] }),
        action({ billId: BILL('ff'), classification: ['executive-signature'] }),
        action({ billId: BILL('a1'), classification: ['executive-signature'], date: 'June 30' }),
        // A non-executive action is not the module's to count.
        action({ billId: BILL('a1'), classification: ['passage'] }),
      ],
      noPage,
    );
    expect(output.rows).toEqual([]);
    expect(output.report.dropped).toEqual({
      action_date_invalid: 1,
      bill_missing: 1,
      bill_no_source: 1,
    });
    const notUuid = 'ocd-bill/not-a-uuid';
    const invalid = run(
      [action({ billId: notUuid, classification: ['executive-signature'] })],
      new Map([
        [
          notUuid,
          { identifier: 'HB 1', title: 'A fixture bill', sourceUrl: 'https://x.example.test/1' },
        ],
      ]),
    );
    expect(invalid.output.report.dropped).toEqual({ bill_id_invalid: 1 });
  });

  it('gives one key to an act whichever read carries it, and stable rows', async () => {
    const all = await fixtureActions();
    const monthly = run(all).output;
    // A daily read carries the bills changed that day with all of their actions.
    const daily = run(all.filter((a) => a.billId === BILL('b1') || a.billId === BILL('e1'))).output;
    expect(daily.rows).toHaveLength(4);
    for (const row of daily.rows) {
      expect(monthly.rows.find((other) => other.key === row.key)).toEqual(row);
    }
    expect(JSON.stringify(run([...all].reverse()).output)).toBe(JSON.stringify(monthly));
  });
});

describe('the dump rows and their helpers', () => {
  it('reads a dump row as a bill action', async () => {
    const rows = await fixtureRows();
    expect(billActionFromDumpRow(rows[5] ?? {})).toEqual({
      billId: BILL('b1'),
      description: 'Vetoed 7/3/2025\nObjections filed',
      date: '2025-07-03',
      classification: ['executive-veto'],
      order: 6,
    });
    expect(billActionFromDumpRow({ bill_id: null, classification: '{executive-veto}' })).toBeNull();
    expect(billActionFromDumpRow({ bill_id: BILL('b1'), classification: 'x' })).toBeNull();
    expect(
      billActionFromDumpRow({ bill_id: BILL('b1'), classification: '{}', order: 'x' })?.order,
    ).toBeNull();
  });

  it('dates an action by the calendar date it starts with', () => {
    expect(actionDate('2025-07-01')).toBe('2025-07-01');
    expect(actionDate('2025-07-01T00:00:00+00:00')).toBe('2025-07-01');
    expect(actionDate('2025-02-30')).toBeNull();
    expect(actionDate('7/1/2025')).toBeNull();
    expect(actionDate('')).toBeNull();
  });

  it('reads only state government jurisdictions', () => {
    expect(stateOfJurisdiction('ocd-jurisdiction/country:us/state:nc/government')).toBe('NC');
    expect(stateOfJurisdiction('ocd-jurisdiction/country:us/district:dc/government')).toBeNull();
    expect(stateOfJurisdiction('ocd-jurisdiction/country:us/territory:pr/government')).toBeNull();
    expect(
      stateOfJurisdiction('ocd-jurisdiction/country:us/state:nc/place:durham/government'),
    ).toBeNull();
    expect(stateOfJurisdiction('ocd-jurisdiction/country:us/state:zz/government')).toBeNull();
  });

  it('finds the state’s one governor office', () => {
    expect(governorOfficeKey(index, 'NC')).toBe(GOVERNOR_NC_OFFICE);
    expect(governorOfficeKey(index, 'FL')).toBeNull();
  });
});

describe('reading the dump for every state', () => {
  const NC = 'ocd-jurisdiction/country:us/state:nc/government';
  const DC = 'ocd-jurisdiction/country:us/district:dc/government';
  const NC_SESSION = 'ocd-session/nc-2025';
  const DC_SESSION = 'ocd-session/dc-2025';

  function billRow(suffix: string, identifier: string, session = NC_SESSION): DumpRow {
    return {
      id: BILL(suffix),
      identifier,
      title: `A fixture bill ${identifier}`,
      classification: '{bill}',
      subject: '{}',
      legislative_session_id: session,
      from_organization_id: 'ocd-organization/fixture',
    };
  }

  /** The dump's tables held in memory, recording which bill rows the reader kept. */
  function memoryTables(rows: Partial<Record<DumpTableName, DumpRow[]>>): {
    tables: DumpTables;
    kept: Map<DumpTableName, DumpRow[]>;
  } {
    const kept = new Map<DumpTableName, DumpRow[]>();
    return {
      kept,
      tables: {
        transport: 'fetch',
        read(table, keep, onRow): Promise<TableRead> {
          const list = rows[table] ?? [];
          for (const row of list) {
            if (!keep(row)) continue;
            kept.set(table, [...(kept.get(table) ?? []), row]);
            onRow(row);
          }
          return Promise.resolve({ rows: list.length, bytes: 0, sha256: null });
        },
      },
    };
  }

  async function dumpRows(): Promise<Partial<Record<DumpTableName, DumpRow[]>>> {
    const actions = await fixtureRows();
    // A bill vetoed before the window and overridden inside it, a bill signed before the window
    // only, and a bill of the District.
    const extra: DumpRow[] = [
      {
        id: 'x1',
        bill_id: BILL('a9'),
        organization_id: null,
        description: 'Vetoed',
        date: '2016-12-20',
        classification: '{executive-veto}',
        order: '3',
      },
      {
        id: 'x2',
        bill_id: BILL('a9'),
        organization_id: null,
        description: 'Veto Overridden',
        date: '2017-01-10',
        classification: '{veto-override-passage}',
        order: '4',
      },
      {
        id: 'x4',
        bill_id: BILL('a6'),
        organization_id: null,
        description: 'Signed by Governor',
        date: '2016-06-30',
        classification: '{executive-signature}',
        order: '7',
      },
      {
        id: 'x3',
        bill_id: BILL('ad'),
        organization_id: null,
        description: 'Signed by the Mayor',
        date: '2025-02-01',
        classification: '{executive-signature}',
        order: '9',
      },
    ];
    return {
      opencivicdata_jurisdiction: [
        { id: NC, classification: 'government' },
        { id: DC, classification: 'government' },
      ],
      opencivicdata_legislativesession: [
        {
          id: NC_SESSION,
          identifier: '2025',
          start_date: '2025-01-08',
          end_date: '',
          jurisdiction_id: NC,
        },
        {
          id: DC_SESSION,
          identifier: '26',
          start_date: '2025-01-02',
          end_date: '',
          jurisdiction_id: DC,
        },
      ],
      opencivicdata_billaction: [...actions, ...extra],
      opencivicdata_bill: [
        billRow('a1', 'HB 101'),
        billRow('b1', 'SB 102'),
        billRow('c1', 'HB 103'),
        billRow('d1', 'HB 104'),
        billRow('e1', 'SB 105'),
        billRow('f1', 'HB 106'),
        billRow('a7', 'HB 107'),
        billRow('a8', 'SB 108'),
        billRow('a9', 'HB 109'),
        billRow('a6', 'HB 110'),
        billRow('ad', 'B26-0001', DC_SESSION),
      ],
      opencivicdata_billsource: [
        { id: 's1', bill_id: BILL('a1'), url: 'http://legislature.example.test/HB101' },
        { id: 's2', bill_id: BILL('a1'), url: 'https://mirror.example.test/HB101' },
        { id: 's3', bill_id: BILL('a1'), url: 'https://legislature.example.test/HB101' },
        ...['b1', 'c1', 'd1', 'e1', 'f1', 'a6', 'a7', 'a8', 'a9', 'ad'].map((suffix) => ({
          id: `s-${suffix}`,
          bill_id: BILL(suffix),
          url: `https://legislature.example.test/${suffix}`,
        })),
      ],
    };
  }

  it('reads every state jurisdiction, and bills only for kept actions', async () => {
    const { tables, kept } = memoryTables(await dumpRows());
    const read = await readStateExecutiveInputs(tables, {
      officialHosts: (state) => (state === 'NC' ? ['legislature.example.test'] : []),
    });
    expect([...read.states.keys()]).toEqual(['NC']);
    expect(read.counts).toEqual({
      actions_executive: 15,
      actions_in_window: 13,
      bills_other_jurisdiction: 1,
    });
    // HB 110 has only an action before the window: its bill row is never read. HB 107's
    // signature of 2022 is inside it.
    expect((kept.get('opencivicdata_bill') ?? []).map((row) => row['identifier'])).toEqual([
      'HB 101',
      'SB 102',
      'HB 103',
      'HB 104',
      'SB 105',
      'HB 106',
      'HB 107',
      'SB 108',
      'HB 109',
      'B26-0001',
    ]);
    const nc = read.states.get('NC');
    expect(nc?.bills.has(BILL('a6'))).toBe(false);
    expect(nc?.bills.has(BILL('a7'))).toBe(true);
    // The bill page rule: the first https source on an official host.
    expect(nc?.bills.get(BILL('a1'))?.sourceUrl).toBe('https://legislature.example.test/HB101');
    // Only the executive rows were kept while the table streamed.
    expect(kept.get('opencivicdata_billaction')).toHaveLength(15);
  });

  it('gives the rows the state function gives, with an earlier veto weighed', async () => {
    const { tables } = memoryTables(await dumpRows());
    const read = await readStateExecutiveInputs(tables, { states: new Set(['NC']) });
    const nc = read.states.get('NC');
    if (nc === undefined) throw new Error('no NC inputs');
    const { output } = executiveActionsFromBillActions(
      'NC',
      nc.bills,
      nc.actions,
      index,
      GOVERNOR_NC_OFFICE,
      NOW,
    );
    expect(output.rows.map((row) => row.key)).toEqual([
      KEY('bill_became_law_unsigned', MEASURE('c1')),
      KEY('bill_line_item_veto', MEASURE('e1')),
      KEY('bill_signed', MEASURE('a1')),
      KEY('bill_signed', MEASURE('a7')),
      KEY('bill_signed', MEASURE('a8')),
      KEY('bill_vetoed', MEASURE('b1')),
      KEY('veto_overridden', `${MEASURE('a9')}@2017-01-10`),
      KEY('veto_overridden', `${MEASURE('b1')}@2025-07-08`),
      KEY('veto_overridden', `${MEASURE('b1')}@2025-07-29`),
    ]);
    // The earlier veto decides and is counted; it carries no words of its own.
    expect(output.report.dropped).toEqual({
      became_law_other: 2,
      before_window: 1,
      override_without_veto: 1,
    });
    // Without an official host the first https source stands.
    expect(nc.bills.get(BILL('a1'))?.sourceUrl).toBe('https://mirror.example.test/HB101');
  });

  it('recovers CA, MD, MS and NM governor bill actions whose only dump source is http', async () => {
    const cases = [
      {
        state: 'CA',
        suffix: 'c1',
        jurisdiction: 'ocd-jurisdiction/country:us/state:ca/government',
        sessionId: 'ocd-session/ca-20252026',
        session: '20252026',
        identifier: 'AB 37',
        host: 'leginfo.legislature.ca.gov',
        httpUrl:
          'http://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB37',
        date: '2025-10-01',
      },
      {
        state: 'MD',
        suffix: 'c2',
        jurisdiction: 'ocd-jurisdiction/country:us/state:md/government',
        sessionId: 'ocd-session/md-2025',
        session: '2025',
        identifier: 'HB 12',
        host: 'mgaleg.maryland.gov',
        httpUrl: 'http://mgaleg.maryland.gov/mgawebsite/Legislation/Details/hb0012?ys=2025RS',
        date: '2025-05-15',
      },
      {
        state: 'MS',
        suffix: 'c3',
        jurisdiction: 'ocd-jurisdiction/country:us/state:ms/government',
        sessionId: 'ocd-session/ms-2025',
        session: '2025',
        identifier: 'SB 42',
        host: 'billstatus.ls.state.ms.us',
        httpUrl: 'http://billstatus.ls.state.ms.us/2025/pdf/history/SB/SB0042.xml',
        date: '2025-04-02',
      },
      {
        state: 'NM',
        suffix: 'c4',
        jurisdiction: 'ocd-jurisdiction/country:us/state:nm/government',
        sessionId: 'ocd-session/nm-2025',
        session: '2025',
        identifier: 'HB 7',
        host: 'www.nmlegis.gov',
        httpUrl:
          'http://www.nmlegis.gov/Legislation/Legislation?chamber=H&legType=B&legNo=7&year=25',
        date: '2025-04-04',
      },
    ] as const;

    const hostsByState = new Map<string, readonly string[]>(cases.map((c) => [c.state, [c.host]]));
    const { tables } = memoryTables({
      opencivicdata_jurisdiction: cases.map((c) => ({
        id: c.jurisdiction,
        classification: 'government',
      })),
      opencivicdata_legislativesession: cases.map((c) => ({
        id: c.sessionId,
        identifier: c.session,
        start_date: '2025-01-01',
        end_date: '',
        jurisdiction_id: c.jurisdiction,
      })),
      opencivicdata_billaction: [
        ...cases.map((c, i) => ({
          id: `act-${String(i)}`,
          bill_id: BILL(c.suffix),
          organization_id: null,
          description: 'Signed by Governor',
          date: c.date,
          classification: '{executive-signature}',
          order: '1',
        })),
        // A California bill whose HTTP URL mismatches its session is still dropped.
        {
          id: 'act-mismatch',
          bill_id: BILL('c5'),
          organization_id: null,
          description: 'Signed by Governor',
          date: '2025-10-02',
          classification: '{executive-signature}',
          order: '1',
        },
      ],
      opencivicdata_bill: [
        ...cases.map((c) => billRow(c.suffix, c.identifier, c.sessionId)),
        billRow('c5', 'AB 99', 'ocd-session/ca-20252026'),
      ],
      opencivicdata_billsource: [
        ...cases.map((c, i) => ({
          id: `src-${String(i)}`,
          bill_id: BILL(c.suffix),
          url: c.httpUrl,
        })),
        {
          id: 'src-mismatch',
          bill_id: BILL('c5'),
          url: 'http://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202320240AB99',
        },
      ],
    });

    const read = await readStateExecutiveInputs(tables, {
      officialHosts: (state) => hostsByState.get(state) ?? [],
    });

    for (const c of cases) {
      const stateInput = read.states.get(c.state);
      expect(stateInput, c.state).toBeDefined();
      const expectedHttps = c.httpUrl.replace(/^http:/, 'https:');
      expect(stateInput?.bills.get(BILL(c.suffix))?.sourceUrl, c.state).toBe(expectedHttps);

      const govOffice = `${c.state.toLowerCase()}-governor`;
      const holders = buildHolderIndex({
        fullVersion: EXECUTIVE_FULL_VERSION,
        people: [
          {
            source_key: `openstates:ocd-person/00000000-0000-4000-8000-0000000002${c.suffix}`,
            name: `Fixture ${c.state} Governor`,
            first_name: 'Fixture',
            last_name: 'Governor',
          },
        ],
        officeholders: [
          {
            office_key: govOffice,
            person_key: `openstates:ocd-person/00000000-0000-4000-8000-0000000002${c.suffix}`,
            since: '2023-01-01',
            until: null,
          },
        ],
        offices: [],
        jurisdictions: [],
      });
      const { output } = executiveActionsFromBillActions(
        c.state,
        stateInput?.bills ?? new Map(),
        stateInput?.actions ?? [],
        holders,
        govOffice,
        NOW,
      );
      expect(output.rows, c.state).toHaveLength(1);
      expect(output.rows[0]?.source_url, c.state).toBe(expectedHttps);
      expect(output.rows[0]?.kind, c.state).toBe('bill_signed');
      if (c.state === 'CA') {
        expect(output.report.dropped).toEqual({ bill_no_source: 1 });
      } else {
        expect(output.report.dropped).toEqual({});
      }
    }
    expect(read.states.get('CA')?.bills.get(BILL('c5'))?.sourceUrl).toBeNull();
  });
});

describe('past governors since 2017', () => {
  // Made-up rows as the past-holder rows give them: one per term, each with its `until`. No row
  // covers the days before 2018-01-08.
  const PAST = 'openstates:ocd-person/00000000-0000-4000-8000-000000000171';
  const CURRENT = 'openstates:ocd-person/00000000-0000-4000-8000-000000000172';
  const holders = buildHolderIndex({
    fullVersion: EXECUTIVE_FULL_VERSION,
    people: [
      { source_key: PAST, name: 'Hollis Fixture', first_name: 'Hollis', last_name: 'Fixture' },
      { source_key: CURRENT, name: 'Ivy Fixture', first_name: 'Ivy', last_name: 'Fixture' },
    ],
    officeholders: [
      {
        office_key: GOVERNOR_NC_OFFICE,
        person_key: PAST,
        since: '2018-01-08',
        until: '2022-01-09',
      },
      { office_key: GOVERNOR_NC_OFFICE, person_key: CURRENT, since: '2022-01-10', until: null },
    ],
    offices: [],
    jurisdictions: [],
  });

  it('attributes a 2018 veto to the governor of that day, and leaves an act before any row unset', () => {
    expect(STATE_EXECUTIVE_SINCE).toBe('2017-01-01');
    const { output } = executiveActionsFromBillActions(
      'NC',
      BILLS,
      [
        action({ billId: BILL('a1'), classification: ['executive-signature'], date: '2017-06-01' }),
        action({ billId: BILL('b1'), classification: ['executive-veto'], date: '2018-05-01' }),
        action({ billId: BILL('c1'), classification: ['executive-signature'], date: '2024-04-02' }),
      ],
      holders,
      GOVERNOR_NC_OFFICE,
      NOW,
    );
    const byKey = new Map(output.rows.map((row) => [row.key, row]));
    const veto = byKey.get(KEY('bill_vetoed', MEASURE('b1')));
    expect(veto?.action_date).toBe('2018-05-01');
    expect(veto?.person_key).toBe(PAST);
    expect(veto?.holder_basis).toBe('term_dates');
    expect(byKey.get(KEY('bill_signed', MEASURE('c1')))?.person_key).toBe(CURRENT);
    // Inside the window, before every holder row: written with no person.
    const early = byKey.get(KEY('bill_signed', MEASURE('a1')));
    expect(early?.action_date).toBe('2017-06-01');
    expect(early?.person_key).toBeNull();
    expect(early?.holder_basis).toBeNull();
    expect(early?.holder_conflict).toBe(false);
    expect(output.report.holder).toMatchObject({ resolved: 2, no_row: 1 });
  });
});
