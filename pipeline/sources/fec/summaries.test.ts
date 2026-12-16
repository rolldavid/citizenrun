import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { HeaderMismatchError, csvRecords, newReadCounts } from '../../money/bulk-format.ts';
import {
  bodyOf,
  collect,
  fieldsOf,
  fixtureText,
  streetAddressesIn,
  withRenamedColumn,
} from '../../money/bulk-test-support.ts';
import {
  SummaryHeaderError,
  parseCandidateSummary,
  parseCommitteeSummaries,
  parseCommitteeSummary,
  summaryDate,
} from './summaries.ts';

const FILE = join(import.meta.dirname, '__fixtures__', 'committee_summary_2026.excerpt.csv');

async function excerpt(): Promise<string> {
  return Buffer.from((await readSavedSample(FILE)).bytes).toString('utf8');
}

describe('the committee summary reader', () => {
  it('reads line 23 of AIPAC PAC as the row holds it', async () => {
    const summaries = await parseCommitteeSummaries(Readable.from([await excerpt()]));
    expect(summaries.size).toBe(6);
    expect(summaries.get('C00797670')).toEqual({
      committeeId: 'C00797670',
      committeeType: 'Q',
      designation: 'B',
      line23Cents: 5_328_952_953,
      coverageThrough: '2026-10-14',
    });
    expect(summaries.get('C00441949')?.line23Cents).toBe(896_511_643);
    expect(JSON.stringify([...summaries.values()])).not.toContain('Fixture');
  });

  it("the recorded header is the file's", async () => {
    const header = (await excerpt())
      .split('\n')[0]
      ?.split(',')
      .map((name) => name.replaceAll('"', ''));
    const entry = (await loadSources()).find((source) => source.id === 'fec-committee-summary');
    expect(entry?.fields).toEqual(header);
  });

  it('a missing FED_CAND_CMTE_CONTB column fails the file', async () => {
    const text = (await excerpt()).replace(
      ',FED_CAND_CMTE_CONTB,',
      ',FED_CAND_CMTE_CONTB_RENAMED,',
    );
    await expect(parseCommitteeSummaries(Readable.from([text]))).rejects.toBeInstanceOf(
      SummaryHeaderError,
    );
  });

  it('reads the date forms the file has used', () => {
    expect(summaryDate('20261014')).toBe('2026-10-14');
    expect(summaryDate('10/14/2026')).toBe('2026-10-14');
    expect(summaryDate('2026-10-14 00:00:00')).toBe('2026-10-14');
    expect(summaryDate('')).toBeNull();
    expect(summaryDate('20260231')).toBeNull();
  });
});

describe('the money readers of the summary files', () => {
  async function committeeRows(text: string, counts = newReadCounts()) {
    return collect(
      parseCommitteeSummary(
        csvRecords(bodyOf(text), await fieldsOf('fec-committee-summary')),
        2026,
        counts,
      ),
    );
  }
  async function candidateRows(text: string, counts = newReadCounts()) {
    return collect(
      parseCandidateSummary(
        csvRecords(bodyOf(text), await fieldsOf('fec-candidate-summary')),
        2026,
        counts,
      ),
    );
  }

  it('the saved committee excerpt parses with the expected fields', async () => {
    const rows = await committeeRows(await fixtureText('committee_summary_2026.excerpt.csv'));
    expect(rows).toHaveLength(6);
    // DMFI PAC: FED_CAND_CMTE_CONTB 193000, CVG_END_DT 20261014, TTL_RECEIPTS 7481099.6,
    // INDV_CONTB 248182.16, OTH_CMTE_CONTB 105, PTY_CMTE_CONTB 0, TTL_DISB 7776455.12.
    expect(rows.find((row) => row.committeeId === 'C00710848')).toEqual({
      cycle: 2026,
      committeeId: 'C00710848',
      line23Cents: 19_300_000,
      coverageEnd: '2026-10-14',
      totalReceiptsCents: 748_109_960,
      individualContributionsCents: 24_818_216,
      otherCommitteeContributionsCents: 10_500,
      partyContributionsCents: 0,
      totalDisbursementsCents: 777_645_512,
    });
  });

  it('the saved candidate excerpt parses with the expected fields', async () => {
    const counts = newReadCounts();
    const rows = await candidateRows(
      await fixtureText('candidate_summary_2026.excerpt.csv'),
      counts,
    );
    expect(rows).toHaveLength(16);
    expect(counts).toMatchObject({ lines: 16, badRows: 0 });
    // H6NJ05171: Total_Receipt 6102124.84, Other_Committee_Contribution 1342300.01,
    // Party_Committee_Contribution 0, Other_Committee_Refund 250,
    // Individual_Itemized_Contribution 3580176.52, Individual_Unitemized_Contribution 30561.04,
    // Coverage_End_Date 11/23/2026.
    expect(rows.find((row) => row.candidateId === 'H6NJ05171')).toEqual({
      cycle: 2026,
      candidateId: 'H6NJ05171',
      totalReceiptsCents: 610_212_484,
      otherCommitteeContributionsCents: 134_230_001,
      partyContributionsCents: 0,
      committeeRefundsCents: 25_000,
      individualItemisedCents: 358_017_652,
      individualUnitemisedCents: 3_056_104,
      candidateContributionsCents: 0,
      candidateLoansCents: 0,
      coverageEnd: '2026-11-23',
    });
    // H6NJ05221: Cand_Contribution 101 and Cand_Loan 56322.66, the candidate's own money (D-943).
    expect(rows.find((row) => row.candidateId === 'H6NJ05221')).toMatchObject({
      candidateContributionsCents: 10_100,
      candidateLoansCents: 5_632_266,
    });
    // A candidate with no report yet has an empty coverage end: null, never a guessed date.
    expect(rows.some((row) => row.coverageEnd === null)).toBe(true);
  });

  it('a renamed column fails the file', async () => {
    const committee = withRenamedColumn(
      await fixtureText('committee_summary_2026.excerpt.csv'),
      'FED_CAND_CMTE_CONTB',
      'FED_CAND_CMTE_CONTRIB',
    );
    await expect(committeeRows(committee)).rejects.toMatchObject({
      name: 'HeaderMismatchError',
      column: 'FED_CAND_CMTE_CONTB',
    });
    const candidate = withRenamedColumn(
      await fixtureText('candidate_summary_2026.excerpt.csv'),
      'Total_Receipt',
      'Total_Receipts',
    );
    await expect(candidateRows(candidate)).rejects.toBeInstanceOf(HeaderMismatchError);
    const noLoans = withRenamedColumn(
      await fixtureText('candidate_summary_2026.excerpt.csv'),
      'Cand_Loan',
      'Cand_Loans',
    );
    await expect(candidateRows(noLoans)).rejects.toBeInstanceOf(HeaderMismatchError);
  });

  it('no street-address pattern appears in any output row', async () => {
    expect(
      streetAddressesIn(
        await committeeRows(await fixtureText('committee_summary_2026.excerpt.csv')),
      ),
    ).toEqual([]);
    expect(
      streetAddressesIn(
        await candidateRows(await fixtureText('candidate_summary_2026.excerpt.csv')),
      ),
    ).toEqual([]);
  });
});
