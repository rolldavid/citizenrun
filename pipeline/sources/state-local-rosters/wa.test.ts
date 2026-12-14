import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  WA_COUNTY_OFFICES_PAGE,
  WA_MRSC_PROFILES,
  parseCountyOffices,
  readWashingtonCountyOffices,
  readWashingtonMrsc,
} from './wa.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'wa');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const SOURCE = { sourceUrl: WA_COUNTY_OFFICES_PAGE, readOn: '2026-12-14' };

async function savedPage(): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, 'county-elections-offices.html'))).bytes;
}

describe('parseCountyOffices', () => {
  it('reads each county office with the link to its own page, once per office', async () => {
    const { rows, unread } = parseCountyOffices(
      Buffer.from(await savedPage()).toString('utf8'),
      SOURCE,
    );
    expect(rows.map((row) => [row.unit.name, row.officeTitle, row.officePage])).toEqual([
      [
        'Adams',
        'Elections Office',
        'https://wa-adamscounty.civicplus.com/162/Elections-Elecciones',
      ],
      [
        'Adams',
        "Auditor's Office",
        'https://wa-adamscounty.civicplus.com/162/Elections-Elecciones',
      ],
      ['Asotin', null, 'https://www.co.asotin.wa.us/183/Elections'],
      // An http link is kept as https.
      ['King', null, 'https://www.kingcounty.gov/elections'],
      ['Kitsap', null, 'https://www.kitsap.gov/elections'],
    ]);
    expect(unread).toEqual([]);
    expect(rows[0]).toMatchObject({
      directory: 'wa-sos-county-elections-offices',
      unit: { state: 'WA', name: 'Adams', kind: 'county', county: null },
      holder: null,
      quote: 'Adams Elections Office Location Website',
      sourceUrl: WA_COUNTY_OFFICES_PAGE,
    });
  });

  it('never lets a street address, post office box, phone or email into a row', async () => {
    const html = Buffer.from(await savedPage()).toString('utf8');
    expect(html).toMatch(/106 W Main Ave/u);
    expect(html).toMatch(/office@example\.test/u);
    const { rows } = parseCountyOffices(html, SOURCE);
    const text = JSON.stringify(rows);
    expect(text).not.toMatch(/Main Ave|PO Box|555|example\.test|Grady Way|M-F/u);
  });

  it('reads nothing from a page with no offices table', () => {
    expect(parseCountyOffices('<p>Page not found</p>', SOURCE)).toEqual({ rows: [], unread: [] });
  });
});

describe('readWashingtonCountyOffices', () => {
  it('reads the page through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [WA_COUNTY_OFFICES_PAGE]: {
        body: await savedPage(),
        contentType: 'text/html; charset=UTF-8',
      },
    });
    const read = await readWashingtonCountyOffices(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [WA_COUNTY_OFFICES_PAGE, 'adapter', 'WA'],
    ]);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts).toEqual({
      documents: 1,
      rows: 5,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
  });

  it('reports a challenge as refused and an empty page as not found', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readWashingtonCountyOffices(
        ctx({ [WA_COUNTY_OFFICES_PAGE]: { kind: 'challenge', status: 503 } }),
      ),
    ).toMatchObject({ kind: 'refused', status: 503 });
    expect(
      await readWashingtonCountyOffices(
        ctx({ [WA_COUNTY_OFFICES_PAGE]: { body: '<p>Moved.</p>', contentType: 'text/html' } }),
      ),
    ).toMatchObject({ kind: 'not_found' });
  });
});

describe('readWashingtonMrsc', () => {
  it('requests nothing, because the terms forbid use without permission', () => {
    expect(WA_MRSC_PROFILES.terms.decision).toBe('refuse');
    expect(readWashingtonMrsc()).toEqual({
      kind: 'terms_refused',
      directory: 'wa-mrsc-city-profiles',
      sentence: WA_MRSC_PROFILES.terms.sentence,
    });
  });
});
