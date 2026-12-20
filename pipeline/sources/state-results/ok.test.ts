import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { SOURCE, SOURCE_IDS } from './ok.ts';
import { ResultsFormatError } from './types.ts';

describe('ok-sos-results', () => {
  it('a host the fetcher cannot read is robots, read through the inventory', () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'ok-sos-results',
      state: 'OK',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('a robots source makes no request', async () => {
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
    await expect(SOURCE.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('rejects an unrelated or empty file', async () => {
    const raw = new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n');
    await expect(SOURCE.parse(raw, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });

  const header =
    'elec_date,entity_description,race_number,race_description,race_party,tot_race_prec,race_prec_reporting,cand_number,cand_name,cand_party,cand_absmail_votes,cand_early_votes,cand_elecday_votes,cand_tot_votes,race_county_owner';
  const row = '11/3/2026,"CITY OF SAMPLE",10,"FOR MAYOR",,3,3,1,"EXAMPLE, A",,1,2,3,6,,';
  const read = (lines: string[], date = '2026-11-03') =>
    SOURCE.parse(new TextEncoder().encode([header, ...lines].join('\r\n')), date);
  it('counts each race once, keeps jurisdictions apart and excludes questions', async () => {
    const result = await read([
      row,
      row.replace('SAMPLE', 'OTHER').replace(',10,', ',11,'),
      row.replace('FOR MAYOR', 'PROPOSITION').replace(',10,', ',12,'),
    ]);
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.jurisdictionText)).toEqual(['CITY OF OTHER', 'CITY OF SAMPLE']);
    expect(result[0]?.candidates).toMatchObject([{ name: 'EXAMPLE, A', votes: 6 }]);
  });
  it('refuses mismatched dates, repeated rows, incomplete returns and inconsistent vote totals', async () => {
    await expect(read([row], '2024-11-05')).rejects.toThrow(ResultsFormatError);
    for (const lines of [
      [row, row],
      [row.replace('3,3', '3,2')],
      [row.replace('6,,', '7,,')],
      [row + 'extra'],
    ]) {
      await expect(read(lines)).rejects.toThrow(ResultsFormatError);
    }
  });
});
