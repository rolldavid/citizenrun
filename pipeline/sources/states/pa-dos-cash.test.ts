import { describe, expect, it } from 'vitest';
import { columnsOf } from './pa-dos.ts';
import {
  PA_COMPUTED_METHOD_NOTE,
  computePaCommitteeCashSummaries,
  paReceiptMember,
  parsePaFilerCashRow,
  sumPaExpenses,
  sumPaMonetaryContribs,
  sumPaOtherReceipts,
} from './pa-dos-cash.ts';

describe('pa-dos-cash', () => {
  it('computes closing cash from BEGINNING + small MONETARY + monetary contrib + receipts - expenses and verifies against next report opening', () => {
    expect(paReceiptMember(2026)).toBe('receipt_2026.txt');

    const filerCols = columnsOf(
      [
        'CampaignfinanceID',
        'FILERID',
        'EYEAR',
        'SubmittedDate',
        'CYCLE',
        'AMMEND',
        'FILERTYPE',
        'FILERNAME',
        'OFFICE',
        'DISTRICT',
        'BEGINNING',
        'MONETARY',
        'INKIND',
      ],
      ['CampaignfinanceID', 'FILERID', 'EYEAR', 'CYCLE', 'BEGINNING'],
    );

    const filerRows = [
      // Committee 2026001 Cycle 1 original (superseded by amendment!)
      parsePaFilerCashRow(
        [
          '100',
          '2026001',
          '2026',
          '2026-05-01',
          '1',
          'N',
          '2',
          'Friends of Keystone Morgan',
          'STH',
          '42',
          '1000.00',
          '9999.00',
          '0.00',
        ],
        filerCols,
      ),
      // Committee 2026001 Cycle 1 amended (small unitemized MONETARY = $250, NOT total receipts!)
      // Closing = 1000 (BEGINNING) + 250 (MONETARY small gifts) + 1500 (IA/IB contrib) + 100 (receipt) - 600 (expense) = 2250.00
      parsePaFilerCashRow(
        [
          '101',
          '2026001',
          '2026',
          '2026-05-10',
          '1',
          'Y',
          '2',
          'Friends of Keystone Morgan',
          'STH',
          '42',
          '1000.00',
          '250.00',
          '500.00',
        ],
        filerCols,
      ),
      // Committee 2026001 Cycle 2: BEGINNING = 2250.00 -> AGREES to the cent with Cycle 1 computed closing!
      // Closing = 2250 + 50 + 800 + 0 - 300 = 2800.00
      parsePaFilerCashRow(
        [
          '102',
          '2026001',
          '2026',
          '2026-06-15',
          '2',
          'N',
          '2',
          'Friends of Keystone Morgan',
          'STH',
          '42',
          '2250.00',
          '50.00',
          '0.00',
        ],
        filerCols,
      ),
      // Committee 2026002 Cycle 1: computed closing = 500 + 100 + 200 - 50 = 750.00
      parsePaFilerCashRow(
        [
          '201',
          '2026002',
          '2026',
          '2026-05-10',
          '1',
          'N',
          '2',
          'Committee for Alleghenies Casey',
          'STS',
          '18',
          '500.00',
          '100.00',
          '0.00',
        ],
        filerCols,
      ),
      // Committee 2026002 Cycle 2: BEGINNING = 900.00 != 750.00 -> DISAGREES -> opening_balance_only!
      parsePaFilerCashRow(
        [
          '202',
          '2026002',
          '2026',
          '2026-06-15',
          '2',
          'N',
          '2',
          'Committee for Alleghenies Casey',
          'STS',
          '18',
          '900.00',
          '0.00',
          '0.00',
        ],
        filerCols,
      ),
      // Committee 2026003: single report only (no next report to verify) -> opening_balance_only!
      parsePaFilerCashRow(
        [
          '301',
          '2026003',
          '2026',
          '2026-05-10',
          '1',
          'N',
          '1',
          'Susquehanna, Jordan',
          'STH',
          '10',
          '400.00',
          '100.00',
          '0.00',
        ],
        filerCols,
      ),
    ].filter((r): r is NonNullable<typeof r> => r !== null);

    const contribCols = columnsOf(
      [
        'CampaignFinanceID',
        'FilerID',
        'Section',
        'CONTDATE1',
        'CONTAMT1',
        'CONTDATE2',
        'CONTAMT2',
        'CONTDATE3',
        'CONTAMT3',
      ],
      ['Section', 'CONTAMT1'],
    );
    const contribSum = sumPaMonetaryContribs(
      [
        // Report 101 monetary Schedule I rows: 1000 + 500 = 1500
        ['101', '2026001', 'IA', '20260401', '1000.00', '20260410', '500.00', '', ''],
        // Report 101 Schedule II in-kind (IIF) MUST NOT enter cash balance!
        ['101', '2026001', 'IIF', '20260412', '500.00', '', '', '', ''],
        // Report 102 monetary IB: 800
        ['102', '2026001', 'IB', '20260520', '800.00', '', '', '', ''],
        // Report 201 monetary IA: 200
        ['201', '2026002', 'IA', '20260405', '200.00', '', '', '', ''],
      ],
      contribCols,
    );

    const receiptCols = columnsOf(
      ['CampaignFinanceID', 'FILERID', 'RCPDATE', 'RCPAMT'],
      ['FILERID'],
    );
    const receiptSum = sumPaOtherReceipts([['101', '2026001', '20260415', '100.00']], receiptCols);

    const expenseCols = columnsOf(
      ['CampaignFinanceID', 'FILERID', 'EXPDATE', 'EXPAMT'],
      ['EXPAMT'],
    );
    const expenseSum = sumPaExpenses(
      [
        ['101', '2026001', '20260420', '600.00'],
        ['102', '2026001', '20260601', '300.00'],
        ['201', '2026002', '20260420', '50.00'],
      ],
      expenseCols,
    );

    const result = computePaCommitteeCashSummaries({
      filerRows,
      monetaryContribsByReportId: contribSum.byReportId,
      otherReceiptsByReportId: receiptSum.byReportId,
      expensesByReportId: expenseSum.byReportId,
    });

    expect(result.verifiedCommittees).toBe(1);
    expect(result.openingOnlyCommittees).toBe(2);
    expect(result.totalPairsChecked).toBe(2);
    expect(result.totalPairsAgreed).toBe(1);

    const verified = result.summaries.find((s) => s.filerId === '2026001');
    expect(verified).toMatchObject({
      status: 'verified_computed',
      openingCashCents: 100000,
      // Cycle 1 raised (250 + 1500 + 100 = 1850) + Cycle 2 raised (50 + 800 = 850) = 2700
      raisedCents: 270000,
      // Cycle 1 spent (600) + Cycle 2 spent (300) = 900
      spentCents: 90000,
      // 1000 + 2700 - 900 = 2800
      closingCashCents: 280000,
      methodNote: PA_COMPUTED_METHOD_NOTE,
      allPairsAgreed: true,
    });

    const disagreed = result.summaries.find((s) => s.filerId === '2026002');
    expect(disagreed).toMatchObject({
      status: 'opening_balance_only',
      openingCashCents: 90000,
      reportDate: '2026-06-15',
      raisedCents: null,
      spentCents: null,
      closingCashCents: null,
    });

    const singleReport = result.summaries.find((s) => s.filerId === '2026003');
    expect(singleReport).toMatchObject({
      status: 'opening_balance_only',
      openingCashCents: 40000,
      reportDate: '2026-05-10',
      raisedCents: null,
      spentCents: null,
      closingCashCents: null,
    });
  });
});
