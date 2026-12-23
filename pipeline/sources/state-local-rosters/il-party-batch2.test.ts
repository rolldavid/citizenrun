import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MACON_DEMOCRATIC_PCS,
  parseMaconDemocraticPcs,
  readMaconDemocraticPcs,
} from './il-macon.ts';
import { MACON_PRECINCTS, WINNEBAGO_COUNTY_PRECINCTS } from './il-party-batch2-maps.ts';
import {
  WINNEBAGO_REPUBLICAN_PCS,
  parseWinnebagoRepublicanPcs,
  readWinnebagoRepublicanPcs,
} from './il-winnebago.ts';

const today = '2026-12-22';

function syntheticName(i: number): string {
  const a = String.fromCharCode(65 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `Jordan Sample${a}${b}`;
}

describe('Macon County Democratic precinct committeepersons', () => {
  function maconHtml(): string {
    const labels = [
      'Decatur 1',
      'Decatur 2',
      'Harristown',
      'Hickory Point 1',
      'Maroa Township',
      'Mt Zion 3',
      ...Array.from({ length: 18 }, (_, i) => `Decatur ${String(i + 3)}`),
    ];
    const cards = labels.map((label, i) => {
      const name = i === 0 ? 'Vacant' : syntheticName(i);
      return `<div class="ofi-entry"><p class="ofi-name">${name}</p><p class="ofi-title">${label}</p></div>`;
    });
    return `<html><head><title>Committeepersons – Macon County Democratic Central Committee</title></head><body>${cards.join('')}</body></html>`;
  }

  it('parses cards, resolves reviewed VTD aliases, skips Vacant, and places in s09-local', async () => {
    const html = maconHtml();
    const read = parseMaconDemocraticPcs(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(23);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => r.seat)).toContain('HARRISTOWN 1');
    expect(read.rows.map((r) => r.seat)).toContain('HICKORY PT. 1');
    expect(read.rows.map((r) => r.seat)).toContain('MAROA');
    expect(read.rows.map((r) => r.seat)).toContain('MT. ZION 3');

    const row = read.rows.find((r) => r.seat === 'HARRISTOWN 1');
    const saved = row ? directoryHolderOf(row) : null;
    const dist = MACON_PRECINCTS.get('HARRISTOWN')?.district;
    if (!saved || !dist) throw Error('expected macon fixture row');
    const unitKey = 'party:IL:17115:democratic';
    const unitName = 'Macon County Democratic Party';
    const placed = placeDirectoryRows({
      rows: [saved],
      units: [jurisdiction(unitKey, { kind: 'party', state: 'IL', name: unitName })],
      offices: [
        {
          slug: 'il-macon-dem-harristown-1',
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'il-macon-dem-harristown-1',
          {
            title: unitName + ' Precinct Committeeperson, Precinct HARRISTOWN 1',
            partisan: true,
            placeholder: false,
            district_key: dist,
          },
        ],
      ]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [MACON_DEMOCRATIC_PCS.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]?.rosterParty).toBe('democratic');

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const bytes = Buffer.from(html);
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const res = await readMaconDemocraticPcs(
      fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') }),
    );
    expect(res.kind === 'ok' && res.rows.length).toBe(23);
  });

  it('refuses terms links and rejects stale period', () => {
    const html = maconHtml();
    expect(
      parseMaconDemocraticPcs(
        html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'),
        today,
      ).kind,
    ).toBe('refused');
    expect(parseMaconDemocraticPcs(html, '2028-04-08').kind).toBe('format');
  });
});

describe('Winnebago County Republican precinct committeepersons', () => {
  function winnebagoHtml(): string {
    const labels = [
      'Cherry Valley 1',
      'Cherry Valley 2',
      'Cherry Valley 3',
      'Cherry Valley 5',
      'Harlem 1',
      'Harlem 2',
      'Harlem 17',
      'Harlem 4',
      'Harlem 5',
      'Harlem 6',
      'Harlem 7',
      'Harlem 8',
      'Harlem 9',
      'Harlem 10',
      'Harlem 11',
      'Harlem 12',
      'Harlem 13',
      'Harlem 14',
      'Harlem 15',
      'Harlem 16',
      'Roscoe 1',
      'Roscoe 2',
    ];
    const countyRows = labels
      .map((l, i) => `<tr><td>${l}</td><td>${i === 1 ? 'Vacant' : syntheticName(i)}</td></tr>`)
      .join('');
    return `<html><head><title>Precinct Committeepersons – Winnebago County GOP</title></head><body>
      <table><thead><tr><th>Precinct</th><th>Republican committeeperson</th></tr></thead><tbody>${countyRows}</tbody></table>
      <table><thead><tr><th>Precinct</th><th>Republican committeeperson</th></tr></thead><tbody><tr><td>Ward 1, Precinct 4</td><td>Casey Skipped</td></tr></tbody></table>
    </body></html>`;
  }

  it('parses county table, ignores Rockford ward table, and places in s09-local', async () => {
    const html = winnebagoHtml();
    const read = parseWinnebagoRepublicanPcs(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok' || !read.rows[0]) return;
    expect(read.rows).toHaveLength(21);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toContain('Casey Skipped');

    const saved = directoryHolderOf(read.rows[0]);
    const dist = WINNEBAGO_COUNTY_PRECINCTS.get('CHERRY VALLEY 1')?.district;
    if (!saved || !dist) throw Error('expected winnebago fixture row');
    const unitKey = 'party:IL:17201:republican';
    const unitName = 'Winnebago County Republican Party';
    const placed = placeDirectoryRows({
      rows: [saved],
      units: [jurisdiction(unitKey, { kind: 'party', state: 'IL', name: unitName })],
      offices: [
        {
          slug: 'il-winnebago-rep-cv1',
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'il-winnebago-rep-cv1',
          {
            title: unitName + ' Precinct Committeeperson, Precinct Cherry Valley 1',
            partisan: true,
            placeholder: false,
            district_key: dist,
          },
        ],
      ]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [WINNEBAGO_REPUBLICAN_PCS.key]: 'ok' },
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]?.rosterParty).toBe('republican');

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        const bytes = Buffer.from(html);
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const res = await readWinnebagoRepublicanPcs(
      fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') }),
    );
    expect(res.kind === 'ok' && res.rows.length).toBe(21);
  });

  it('fails closed on unexpected header or expired period', () => {
    const html = winnebagoHtml();
    expect(
      parseWinnebagoRepublicanPcs(html.replace('Republican committeeperson', 'Name'), today).kind,
    ).toBe('format');
    expect(parseWinnebagoRepublicanPcs(html, '2028-04-08').kind).toBe('format');
  });
});
