import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import {
  NJ_STATUTES_ZIP_MAX_BYTES,
  NJ_STATUTES_ZIP_URL,
  extractNjEditionLine,
  extractNjStatutesZip,
  fetchNjStatutesText,
  isNjStatuteGatewayUrl,
} from './nj-law.ts';

const NOW = new Date('2026-12-24T10:00:00.000Z');

describe('nj-law whole-code weekday route', () => {
  it('recognizes New Jersey statute gateway URLs and rejects unrelated URLs', () => {
    expect(
      isNjStatuteGatewayUrl(
        'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/37993/38549?f=templates$fn=document-frame.htm$3.0',
      ),
    ).toBe(true);
    expect(
      isNjStatuteGatewayUrl(
        'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/112/1246?f=templates$fn=document-frameset.htm$3.0',
      ),
    ).toBe(true);
    expect(isNjStatuteGatewayUrl('https://pub.njleg.state.nj.us/Statutes/STATUTES-TEXT.zip')).toBe(
      true,
    );
    expect(isNjStatuteGatewayUrl('https://pub.njleg.state.nj.us/statutes/STATUTES-TEXT.zip')).toBe(
      true,
    );
    expect(isNjStatuteGatewayUrl('https://pub.njleg.state.nj.us/Bills/2022/PL23/289_.HTM')).toBe(
      false,
    );
    expect(isNjStatuteGatewayUrl('http://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/2')).toBe(
      false,
    );
    expect(isNjStatuteGatewayUrl('https://www.njleg.state.nj.us/constitution')).toBe(false);
    expect(isNjStatuteGatewayUrl('not-a-url')).toBe(false);
  });

  it('extracts STATUTES.TXT over RTF and captures the head edition line', async () => {
    const statutesText = [
      'New Jersey Permanent Statutes Database through P.L.2026 c.90',
      '40:20-20. The board of county commissioners in each county shall consist of five members.',
    ].join('\r\n');
    const archive = storedZip([
      { name: 'STATUTES.RTF', data: Buffer.from('{\\rtf1 partial rtf text}', 'utf8') },
      { name: 'STATUTES.TXT', data: Buffer.from(statutesText, 'utf8') },
    ]);

    const extracted = await extractNjStatutesZip(new Uint8Array(archive));
    expect(extracted).not.toBeNull();
    expect(extracted?.editionLine).toBe(
      'New Jersey Permanent Statutes Database through P.L.2026 c.90',
    );
    expect(extracted?.text).toContain('board of county commissioners');
    expect(extracted?.text).not.toContain('partial rtf text');
  });

  it('returns null when STATUTES.TXT is missing or bytes are not a zip archive', async () => {
    const rtfOnly = storedZip([
      { name: 'STATUTES.RTF', data: Buffer.from('{\\rtf1 only rtf}', 'utf8') },
    ]);
    expect(await extractNjStatutesZip(new Uint8Array(rtfOnly))).toBeNull();
    expect(await extractNjStatutesZip(new TextEncoder().encode('not a zip'))).toBeNull();
    expect(extractNjEditionLine('  \n\n  ')).toBeNull();
  });

  it('fetches the whole-code zip using dataset class and maxBytes cap', async () => {
    const archive = storedZip([
      {
        name: 'STATUTES.TXT',
        data: Buffer.from(
          'New Jersey Permanent Statutes through P.L.2026 c.90\n19:13-5. Petitions addressed to the Secretary of State.',
          'utf8',
        ),
      },
    ]);
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NJ_STATUTES_ZIP_URL]: {
        body: new Uint8Array(archive),
        contentType: 'application/zip',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const fetched = await fetchNjStatutesText(ctx, 'NJ');

    expect(fetched.result.kind).toBe('ok');
    expect(fetched.page?.kind).toBe('text');
    expect(fetched.editionLine).toBe('New Jersey Permanent Statutes through P.L.2026 c.90');
    expect(fetcher.requests).toEqual([
      {
        url: NJ_STATUTES_ZIP_URL,
        class: 'dataset',
        method: 'GET',
        maxBytes: NJ_STATUTES_ZIP_MAX_BYTES,
        state: 'NJ',
      },
    ]);
  });
});
