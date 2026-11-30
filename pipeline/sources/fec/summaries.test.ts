import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { SummaryHeaderError, parseCommitteeSummaries, summaryDate } from './summaries.ts';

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
