import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_BEXAR_GOP_CFG,
  txCountyPartyUnitKey,
  txCountyPartyUnitName,
} from './tx-county-party.ts';
import {
  parseBexarGopParty,
  parseBrazosGopCsv,
  parseEllisGopParty,
  parseKendallGopParty,
  parseRandallGopParty,
  parseSmithGopParty,
  readBexarGopParty,
} from './tx-party-batch2.ts';

const today = '2026-12-22';

function syntheticName(i: number): string {
  const a = String.fromCharCode(65 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `Alex Sample${a}${b}`;
}

describe('Bexar County Republican precinct chairs', () => {
  function bexarHtml(): string {
    const tables = [1000, 2000, 3000, 4000].map((base, tIdx) => {
      const rows = Array.from({ length: 110 }, (_, i) => {
        const code = String(base + i + 1);
        const name = i % 5 === 0 ? syntheticName(tIdx * 110 + i) : '';
        return `<tr><td>${code}</td><td>${name}</td><td><a href="mailto:test@example.test">Send Email</a></td><td>Map</td></tr>`;
      }).join('');
      return `<table><thead><tr><th>PRECINCT</th><th>PRECINCT CHAIR</th><th>SEND EMAIL</th><th>PRECINCT MAP</th></tr></thead><tbody>${rows}</tbody></table>`;
    });
    return `<html><head><title>Republican Party of Bexar County</title></head><body>${tables.join('')}</body></html>`;
  }

  it('parses all four commissioner tables, drops contact links, and places in s09-local', async () => {
    const html = bexarHtml();
    const read = parseBexarGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok' || !read.rows[0]) return;
    expect(read.rows).toHaveLength(88);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/example\.test|Send Email/);

    const saved = directoryHolderOf(read.rows[0]);
    if (!saved) throw Error('expected stored row');
    const unitKey = txCountyPartyUnitKey(TX_BEXAR_GOP_CFG);
    const unitName = txCountyPartyUnitName(TX_BEXAR_GOP_CFG);
    const district = 'precinct:TX:48029:291001';
    const placed = placeDirectoryRows({
      rows: [saved],
      units: [jurisdiction(unitKey, { kind: 'party', state: 'TX', name: unitName })],
      offices: [
        {
          slug: 'tx-bexar-rep-1001',
          jurisdictionKey: unitKey,
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      refs: [
        officeRef('tx-bexar-rep-1001', {
          jurisdiction_kind: 'party',
          jurisdiction_key: unitKey,
          county_geoid: '48029',
          district_key: district,
          office_type_id: 'party-precinct-committee',
          ramp: 'precinct',
          template_key: 'precinct-chair',
          party: 'republican',
          party_selection: 'primary_ballot',
          seats: 1,
          template_seats: 1,
          partisan: true,
          schedule: 'tx_party_primary',
          track_set: 'tx_party_office',
        }),
      ],
      records: new Map([
        [
          'tx-bexar-rep-1001',
          {
            title: unitName + ' Precinct Chair, Precinct 1001',
            partisan: true,
            placeholder: false,
            district_key: district,
          },
        ],
      ]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [TX_BEXAR_GOP_CFG.key]: 'ok' },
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
    const streamed = await readBexarGopParty(
      fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') }),
    );
    expect(streamed.kind === 'ok' && streamed.rows.length).toBe(88);
  });

  it('refuses terms links and fails closed on header drift', () => {
    const html = bexarHtml();
    expect(
      parseBexarGopParty(html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'), today)
        .kind,
    ).toBe('refused');
    expect(parseBexarGopParty(html.replace('PRECINCT CHAIR', 'LEADER'), today).kind).toBe('format');
  });
});

describe('Brazos, Smith, Ellis, Randall, and Kendall Republican precinct chairs', () => {
  it('parses Brazos CSV keeping only Active chairs and padding codes', () => {
    const lines = ['"precinct_number","chair_name","status"'];
    for (let i = 1; i <= 40; i++) {
      const status = i % 2 === 0 ? 'Vacant' : 'Active';
      const name = status === 'Vacant' ? '(Vacant)' : syntheticName(i);
      lines.push(`"${String(i)}","${name}","${status}"`);
    }
    const read = parseBrazosGopCsv(lines.join('\n'), today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(20);
    expect(read.rows[0]?.seat).toBe('0001');
    expect(read.counts.droppedContact).toBe(0);
    expect(parseBrazosGopCsv('bad,header,only\n1,A,Active', today).kind).toBe('format');
  });

  it('parses Smith table omitting officers, Vacant rows, City and Email', () => {
    const rows = [
      '<tr><td>Taylor Officer</td><td>Chair</td><td>Sampleton</td><td>chair@example.test</td></tr>',
      '<tr><td>Morgan Officer</td><td>Vice Chair</td><td>Sampleton</td><td>vc@example.test</td></tr>',
    ];
    for (let i = 0; i < 20; i++) {
      const name = i === 3 ? 'Vacant' : syntheticName(i);
      rows.push(
        `<tr><td>${name}</td><td>2026 Election Precinct ${String(100 + i)} (PDF)</td><td>Sampleton</td><td>p${String(i)}@example.test</td></tr>`,
      );
    }
    const html = `<html><head><title>Precinct Chairs – Smith County Republican Party</title></head><body>
      <table><tr><th>Name</th><th>Office</th><th>City</th><th>Email</th></tr>${rows.join('')}</table></body></html>`;
    const read = parseSmithGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(19);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/example\.test|Sampleton|Taylor Officer/);
  });

  it('parses Ellis cards stripping obfuscated emails, vice chairs, and vacant entries', () => {
    const cards = Array.from({ length: 24 }, (_, i) => {
      const code = String(1001 + i);
      const desc =
        i === 0
          ? '<p>VACANT</p>'
          : i === 1
            ? '<p>Precinct has no residents in accordance with Election Office requirements</p>'
            : `<p><span>${syntheticName(i)} - sample${String(i)} @example.test</span></p><p>Vice Chair - Robin Deputy - deputy @example.test</p>`;
      return `<h4 data-aid="MENU_SECTION0_ITEM${String(i)}_TITLE">${code} (SD 22)</h4><div data-aid="MENU_SECTION0_ITEM${String(i)}_DESC">${desc}</div>`;
    });
    const html = `<html><head><title>Precincts</title></head><body>${cards.join('')}</body></html>`;
    const read = parseEllisGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(22);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/@|example\.test|Robin Deputy/);
  });

  it('parses Randall cards requiring matching URL and heading precinct numbers', () => {
    const cards = Array.from({ length: 14 }, (_, i) => {
      const code = String(101 + i);
      const label = i === 0 ? 'Currently Open' : syntheticName(i);
      return `<a href="https://randallcountygop.com/precinct-chairs/precinct-chair-${code}/"><h3>${code} ${label}</h3><span>Learn More</span></a>`;
    });
    const html = `<html><head><title>Precinct Chairs – Randall County GOP</title></head><body>${cards.join('')}</body></html>`;
    const read = parseRandallGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(13);
    expect(read.rows[0]?.seat).toBe('0102');
    expect(
      parseRandallGopParty(html.replace('precinct-chair-101', 'precinct-chair-999'), today).kind,
    ).toBe('format');
  });

  it('parses Kendall list items omitting emails and VACANT seats', () => {
    const items = Array.from({ length: 10 }, (_, i) => {
      const code = String(1010 + i * 10);
      const name = i === 2 ? 'VACANT' : syntheticName(i);
      return `<li class="list-item"><div class="list-item-content"><h2 class="list-item-content__title">${name}</h2><div class="list-item-content__description"><p>Precinct ${code}</p><p>Email: test${String(i)}@example.test</p></div></div></li>`;
    });
    const html = `<html><head><title>Precinct Chairs — Kendall County Republican Party</title></head><body><ul>${items.join('')}</ul></body></html>`;
    const read = parseKendallGopParty(html, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(9);
    expect(read.counts.droppedContact).toBe(0);
    expect(JSON.stringify(read.rows)).not.toMatch(/@|example\.test/);
  });
});
