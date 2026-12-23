import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_CTAT_DIRECTORY_URL,
  TX_CTAT_TREASURERS,
  parseTxCtatTreasurersHtml,
  readTxCtatTreasurers,
  txCtatTreasurerTitle,
} from './tx-ctat-treasurers.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:tx-ctat',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Texas CTAT county treasurers adapter', () => {
  it('maps county treasurer rows to canonical Texas county template titles', () => {
    expect(txCtatTreasurerTitle('Denton County', 'Treasurer')).toBe('Denton County Treasurer');
    expect(txCtatTreasurerTitle('Denton County', 'Sheriff')).toBeNull();
    expect(txCtatTreasurerTitle('Austin', 'Treasurer')).toBeNull();
  });

  it('parses Last, First options, preserves suffixes, and skips non-elected/auditor stand-ins', () => {
    const html = `
      <select name="Treasurer">
        <option value="DirectoryDetail.asp?county=Bexar">No Elected Treasurer, (Bexar County)</option>
        <option value="DirectoryDetail.asp?county=Bee">Morgan, Bee County Auditor, Casey (Bee County)</option>
        <option value="DirectoryDetail.asp?county=Denton">Mercer, Jordan A. (Denton County)</option>
        <option value="DirectoryDetail.asp?county=Travis">Brooks, Jr., Taylor (Travis County)</option>
      </select>
    `;
    const parsed = parseTxCtatTreasurersHtml(
      html,
      { sourceUrl: TX_CTAT_DIRECTORY_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Denton County', 'Treasurer', 'Jordan A. Mercer', 'elected'],
      ['Travis County', 'Treasurer', 'Taylor Brooks, Jr.', 'elected'],
    ]);
  });

  it('fails closed when fewer than minimum expected counties are returned', async () => {
    const html = `<select><option value="DirectoryDetail.asp?county=Denton">Mercer, Jordan (Denton County)</option></select>`;
    const res = await readTxCtatTreasurers(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: TX_CTAT_TREASURERS.key,
      url: TX_CTAT_DIRECTORY_URL,
    });
  });
});
