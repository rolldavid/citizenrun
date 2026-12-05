import { describe, expect, it } from 'vitest';
import { parseCommitteeTxns } from '../sources/fec/oth.ts';
import { newReadCounts } from './bulk-format.ts';
import { collect, fieldsOf, fixtureText, linesOf } from './bulk-test-support.ts';
import {
  FEC_OUTAGE_CHECK,
  bulkFileName,
  datasetKey,
  editionOf,
  moneyBulkExitCode,
  shrinkFails,
  sourceUrlOf,
} from './bulk.ts';

describe('the bulk shrink rule', () => {
  it('fails a closed cycle past 5% and the current one past 20%', () => {
    expect(shrinkFails(1000, 949, true)).toBe(true); // 5.1%
    expect(shrinkFails(1000, 950, true)).toBe(false); // 5.0%
    expect(shrinkFails(1000, 799, false)).toBe(true); // 20.1%
    expect(shrinkFails(1000, 800, false)).toBe(false); // 20.0%
    expect(shrinkFails(0, 0, true)).toBe(false);
    expect(shrinkFails(0, 10, false)).toBe(false);
    expect(shrinkFails(1000, 1200, true)).toBe(false);
  });
});

describe('the de-duplication of oth against pas2', () => {
  it('a row present in both pas2 and oth is counted once and kept as pas2', async () => {
    const pas2Ids = new Set<string>();
    const pas2 = await collect(
      parseCommitteeTxns(
        linesOf(await fixtureText('pas2-26.txt')),
        'pas2',
        2026,
        await fieldsOf('fec-pas2'),
        { onSubId: (subId) => pas2Ids.add(subId) },
      ),
    );
    const counts = newReadCounts();
    const oth = await collect(
      parseCommitteeTxns(
        linesOf(await fixtureText('oth-26.txt')),
        'oth',
        2026,
        await fieldsOf('fec-oth'),
        { counts, skipSubIds: pas2Ids },
      ),
    );
    // The 35 rows of C00797670 to C00573949 are in both files (the same SUB_IDs).
    expect(counts.dupSubId).toBe(35);
    expect(oth).toHaveLength(44 - 35);
    expect(oth.some((row) => row.committeeId === 'C00797670')).toBe(false);
    const aipac = pas2.filter((row) => row.committeeId === 'C00797670');
    expect(aipac).toHaveLength(35);
    expect(aipac.every((row) => row.source === 'pas2')).toBe(true);
  });
});

describe('names and editions', () => {
  it('names each parse with the runner file name rule', () => {
    expect(bulkFileName('fec-cm', 2026)).toBe('fec_cm_2026');
    expect(bulkFileName('fec-committee-summary', 2024)).toBe('fec_committee_summary_2024');
    expect(bulkFileName('fec-lobbyist', null)).toBe('fec_lobbyist');
    expect(datasetKey('fec-cm', 2026)).toBe('fec-cm@2026');
    expect(datasetKey('fec-lobbyist', null)).toBe('fec-lobbyist');
  });

  it('an edition is the Last-Modified instant, or the download instant without one', () => {
    const now = new Date('2026-12-04T12:34:56.000Z');
    expect(editionOf('Sun, 29 Nov 2026 08:01:02 GMT', now)).toBe('20261129T080102Z');
    expect(editionOf(null, now)).toBe('20261204T123456Z');
    expect(editionOf('not a date', now)).toBe('20261204T123456Z');
  });

  it('builds a cycle URL from the entry pattern', () => {
    expect(sourceUrlOf('https://www.fec.gov/files/bulk-downloads/<yyyy>/cm<yy>.zip', 2026)).toBe(
      'https://www.fec.gov/files/bulk-downloads/2026/cm26.zip',
    );
    expect(
      sourceUrlOf('https://www.fec.gov/files/bulk-downloads/data.fec.gov/lobbyist.csv', null),
    ).toBe('https://www.fec.gov/files/bulk-downloads/data.fec.gov/lobbyist.csv');
  });

  it('exits 1 on an outage only', () => {
    const outage = { name: FEC_OUTAGE_CHECK, passed: false, detail: '' };
    expect(moneyBulkExitCode({ files: [], checks: [outage], datasets: {} })).toBe(1);
    expect(
      moneyBulkExitCode({
        files: [],
        checks: [
          { name: FEC_OUTAGE_CHECK, passed: true, detail: '' },
          { name: 'fields:fec-cm:2026', passed: false, detail: 'field_count' },
          { name: 'bulk_shrink:fec-oth:2024', passed: false, detail: '' },
        ],
        datasets: {},
      }),
    ).toBe(0);
  });
});
