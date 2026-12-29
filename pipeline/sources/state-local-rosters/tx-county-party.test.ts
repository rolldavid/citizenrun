import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { parseBastropParty, readBastropParty } from './tx-bastrop-party.ts';
import { comalChairPdfUrl, parseComalPartyPages } from './tx-comal-party.ts';
import {
  TX_DENTON_CFG,
  extractPrintedPartyVacancies,
  txCountyPartyFallback,
  txCountyPartyUnitKey,
  txCountyPartyUnitName,
} from './tx-county-party.ts';
import { parseDentonParty, readDentonParty } from './tx-denton-party.ts';
import { parseMcLennanParty } from './tx-mclennan-party.ts';
import type { PdfItem } from './va.ts';

const today = '2026-12-22';

function syntheticName(i: number): string {
  const a = String.fromCharCode(65 + Math.floor(i / 26));
  const b = String.fromCharCode(97 + (i % 26));
  return `Alex Sample${a}${b}`;
}

describe('Denton County Republican precinct chairs', () => {
  function dentonHtml(extraRows: readonly string[] = []): string {
    const rows: string[] = [];
    for (let i = 0; i < 105; i++) {
      const code = String(1000 + i);
      const chair =
        i === 2
          ? 'Vacant'
          : i === 3
            ? 'Application In'
            : i === 4
              ? 'Jamie Demo, Jr.'
              : syntheticName(i);
      rows.push(`<tr><td>${code}</td><td>${chair}</td><td>Exampleville</td><td>76266</td></tr>`);
    }
    rows.push(...extraRows);
    return `<html><head><title>Precinct Chairs - Denton County GOP</title></head><body>
      <table class="tablepress"><thead><tr><th>Precinct Number</th><th>Precinct Chair</th><th>City</th><th>ZIP</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></body></html>`;
  }

  it('parses sitting chairs and explicit printed Vacant rows while stripping city, ZIP, pending applications and duplicates', () => {
    const read = parseDentonParty(
      dentonHtml([
        '<tr><td>1200</td><td>Morgan Duplicate</td><td>Sample City</td><td>76201</td></tr>',
        '<tr><td>1201</td><td>Morgan Duplicate</td><td>Sample City</td><td>76201</td></tr>',
        '<tr><td>1202</td><td>Taylor person@example.test</td><td>Sample City</td><td>76201</td></tr>',
      ]),
      today,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(104);
    expect(read.counts.holders).toBe(103);
    expect(read.counts.droppedContact).toBe(0);
    const vacantRow = read.rows.find((r) => r.seat === '1002');
    expect(vacantRow).toMatchObject({
      directory: 'tx-denton-republican-precinct-chairs',
      party: 'republican',
      seat: '1002',
      holder: null,
      role: 'Vacant',
      quote: `Precinct Chairs - Denton County GOP … Precinct 1002 … Vacant … ${today}`,
    });
    expect(read.rows.map((r) => r.seat)).not.toContain('1003');
    expect(read.rows.map((r) => r.seat)).not.toContain('1200');
    expect(read.rows.map((r) => r.seat)).not.toContain('1201');
    expect(read.rows.map((r) => r.seat)).not.toContain('1202');
    expect(JSON.stringify(read.rows)).not.toMatch(/Exampleville|76266|@/);
    expect(read.rows[0]).toMatchObject({
      directory: 'tx-denton-republican-precinct-chairs',
      party: 'republican',
      seat: '1000',
      officeTitle: 'Precinct Chair, Precinct 1000',
      holder: { middle: null },
      unit: { state: 'TX', kind: null, name: 'Denton County Republican Party', county: null },
    });

    // Converts explicit printed Vacant rows into VacancyRow while holding offices with a current holder.
    const storedVacant = vacantRow ? directoryHolderOf(vacantRow) : null;
    expect(storedVacant).not.toBeNull();
    if (storedVacant) {
      const vacancies = extractPrintedPartyVacancies({
        rows: [storedVacant],
        officeByRow: (r) => (r.seat === '1002' ? 'tx-denton-rep-1002' : null),
        currentHolderOffices: new Set(),
        checkedAt: `${today}T12:00:00.000Z`,
      });
      expect(vacancies).toEqual([
        {
          office_key: 'tx-denton-rep-1002',
          seat_label: '1002',
          start: today,
          end: null,
          source_url: TX_DENTON_CFG.url,
          checked_at: `${today}T12:00:00.000Z`,
        },
      ]);
      // Held when another source (such as the state chair list) names a sitting chair.
      expect(
        extractPrintedPartyVacancies({
          rows: [storedVacant],
          officeByRow: () => 'tx-denton-rep-1002',
          currentHolderOffices: new Set(['tx-denton-rep-1002']),
          checkedAt: `${today}T12:00:00.000Z`,
        }),
      ).toEqual([]);
    }
  });

  it('refuses when unexpected terms link appears and fails closed on layout drift', () => {
    const html = dentonHtml();
    expect(
      parseDentonParty(html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'), today)
        .kind,
    ).toBe('refused');
    expect(parseDentonParty(html.replace('Precinct Chair', 'Leader'), today).kind).toBe('format');
    expect(parseDentonParty(html, '2028-01-01').kind).toBe('format');
  });

  it('stops on HTTP refusal without writing to bucket', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' as const }),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') });
    expect((await readDentonParty(ctx)).kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);
  });
});

describe('McLennan County Republican precinct chairs', () => {
  function mclennanHtml(extraLines: readonly string[] = []): string {
    const lines: string[] = [];
    for (let i = 1; i <= 25; i++) {
      const sep = i % 2 === 0 ? ' – ' : ' - ';
      const name = i === 7 ? 'Taylor (Tay) Example' : syntheticName(i);
      lines.push(`${String(i)}${sep}${name}`);
    }
    lines.push(...extraLines);
    return `<html><head><title>Precinct Chairs – McLennan County Republican Party</title></head><body>
      <div class="fl-rich-text"><div style="columns: 2;">${lines.join('<br />')}</div></div></body></html>`;
  }

  it('pads 1-3 digit precinct numbers to 4 digits and preserves nicknames', () => {
    const read = parseMcLennanParty(mclennanHtml(['30 -Jordan Sample']), today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(26);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.find((r) => r.seat === '0007')?.holder?.full).toBe('Taylor (Tay) Example');
    expect(read.rows.find((r) => r.seat === '0030')?.holder?.full).toBe('Jordan Sample');
  });

  it('refuses unexpected terms links and rejects malformed blocks', () => {
    const html = mclennanHtml();
    expect(
      parseMcLennanParty(
        html.replace('</body>', '<a href="/tos">Terms of Service</a></body>'),
        today,
      ).kind,
    ).toBe('refused');
    expect(parseMcLennanParty(mclennanHtml(['not a precinct line']), today).kind).toBe('format');
  });
});

describe('Bastrop County Republican precinct chairs', () => {
  function bastropHtml(): string {
    const cards: string[] = [];
    for (let i = 0; i < 12; i++) {
      const code = String(1001 + i);
      const name = i === 1 ? 'Vacant' : syntheticName(i);
      cards.push(
        `<div data-precinct="${code}" data-name="${name.toLowerCase()}"><div><span>${code}</span><h3>${name}</h3><a href="/contact/?to=demo">Contact</a></div></div>`,
      );
    }
    return `<html><head><title>Precinct Chairs | Bastrop County Republican Party</title></head><body>${cards.join('')}</body></html>`;
  }

  it('parses filled cards, skips Vacant, and drops contact links', () => {
    const read = parseBastropParty(bastropHtml(), today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(11);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => r.seat)).not.toContain('1002');
    expect(JSON.stringify(read.rows)).not.toContain('/contact/');
  });

  it('fails closed on mismatched card attributes and streams cleanly', async () => {
    expect(
      parseBastropParty(
        bastropHtml().replace('data-precinct="1001"', 'data-precinct="9999"'),
        today,
      ).kind,
    ).toBe('format');
    const bucket = createMemoryBucket();
    const html = bastropHtml();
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
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T12:00:00Z') });
    const res = await readBastropParty(ctx);
    expect(res.kind === 'ok' && res.rows.length).toBe(11);
  });
});

describe('Comal County Democratic precinct chairs', () => {
  const pdfUrl = 'https://www.comaldemocrats.org/_files/ugd/efcc52_example.pdf';

  it('resolves the unique PDF link from the landing page', () => {
    const landing = `<html><head><title>Precinct Chairs | Comal Democratic Party</title></head><body>
      <a href="${pdfUrl}">Click Here to Find Your Precinct Chair</a>
      <a href="https://www.comaldemocrats.org/_files/ugd/other.pdf"></a></body></html>`;
    expect(comalChairPdfUrl(landing)).toEqual({ kind: 'ok', url: pdfUrl });
    expect(
      comalChairPdfUrl(landing.replace('</body>', '<a href="/terms">Terms of Use</a></body>')),
    ).toEqual({ kind: 'refused' });
    expect(comalChairPdfUrl(landing.replace('Find Your Precinct Chair', 'Other'))).toBeNull();
  });

  it('parses PDF rows, omits email column, captains, vacancies, adopted precincts and duplicates', () => {
    const items: PdfItem[] = [
      { str: 'PRECINCT', x: 50, y: 700, width: 40 },
      { str: 'CHAIR / CAPTAIN', x: 150, y: 700, width: 80 },
      { str: 'EMAIL ADDRESS', x: 350, y: 700, width: 80 },
    ];
    for (let i = 0; i < 24; i++) {
      const y = 680 - i * 16;
      const code = String(101 + i);
      const name =
        i === 0
          ? 'VACANT'
          : i === 1
            ? 'Jordan Sample, Captain'
            : i === 2
              ? 'Adopted by Example Club'
              : i === 3 || i === 4
                ? 'Robin Repeated'
                : syntheticName(i);
      items.push({ str: code, x: 50, y, width: 20 });
      items.push({ str: name, x: 150, y, width: 100 });
      items.push({ str: `chair${code}@example.test`, x: 350, y, width: 120 });
    }
    const read = parseComalPartyPages([items], pdfUrl, today);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(19);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => r.seat)).not.toContain('0101');
    expect(read.rows.map((r) => r.seat)).not.toContain('0102');
    expect(read.rows.map((r) => r.seat)).not.toContain('0103');
    expect(read.rows.map((r) => r.seat)).not.toContain('0104');
    expect(read.rows.map((r) => r.seat)).not.toContain('0105');
    expect(JSON.stringify(read.rows)).not.toContain('@');
    expect(read.rows[0]?.bodyPage).toBe(pdfUrl);
  });
});

describe('s09-local placement for direct TX county party rosters', () => {
  it('places sitting chairs onto exact TX 2026 primary precinct offices with party propagation', () => {
    const dentonCfg = TX_DENTON_CFG;
    const html = `<html><head><title>Precinct Chairs - Denton County GOP</title></head><body>
      <table class="tablepress"><thead><tr><th>Precinct Number</th><th>Precinct Chair</th><th>City</th><th>ZIP</th></tr></thead><tbody>
      ${Array.from({ length: 100 }, (_, i) => `<tr><td>${String(1000 + i)}</td><td>${syntheticName(i)}</td><td>City</td><td>76266</td></tr>`).join('')}
      </tbody></table></body></html>`;
    const read = parseDentonParty(html, today);
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('missing denton fixture row');
    const saved = directoryHolderOf(read.rows[0]);
    if (!saved) throw Error('missing stored holder');
    expect(saved.roster_party).toBe('republican');
    expect(saved.middle).toBeNull();

    const unitKey = txCountyPartyUnitKey(dentonCfg);
    const unitName = txCountyPartyUnitName(dentonCfg);
    const unit = jurisdiction(unitKey, { kind: 'party', state: 'TX', name: unitName });
    const district = 'precinct:TX:48121:1211000';
    const office = {
      slug: 'tx-denton-rep-1000',
      jurisdictionKey: unitKey,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const record = {
      title: unitName + ' Precinct Chair, Precinct 1000',
      partisan: true,
      placeholder: false,
      district_key: district,
    };
    const ref = officeRef(office.slug, {
      jurisdiction_kind: 'party',
      jurisdiction_key: unitKey,
      county_geoid: '48121',
      district_key: district,
      office_type_id: office.officeTypeId,
      ramp: 'precinct',
      template_key: 'precinct-chair',
      party: 'republican',
      party_selection: 'primary_ballot',
      seats: 1,
      template_seats: 1,
      partisan: true,
      schedule: 'tx_party_primary',
      track_set: 'tx_party_office',
    });
    const baseInput = {
      rows: [saved],
      units: [unit],
      offices: [office],
      refs: [ref],
      records: new Map([[office.slug, record]]),
      today,
      checkedAt: today + 'T06:00:00Z',
      outcomes: { [dentonCfg.key]: 'ok' },
    };
    const placed = placeDirectoryRows(baseInput);
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: office.slug,
      name: 'Alex SampleAa',
      rosterParty: 'republican',
      seatLabel: '1000',
      since: null,
      termEnd: null,
    });

    // Rejects wrong party, placeholder office, stale read, or non-ok status
    expect(
      placeDirectoryRows({
        ...baseInput,
        refs: [{ ...ref, party: 'democratic' as const }],
      }).holdings,
    ).toEqual([]);
    expect(
      placeDirectoryRows({
        ...baseInput,
        records: new Map([[office.slug, { ...record, placeholder: true }]]),
      }).holdings,
    ).toEqual([]);
    expect(
      placeDirectoryRows({
        ...baseInput,
        outcomes: { [dentonCfg.key]: 'fetch_error' },
      }).holdings,
    ).toEqual([]);
    expect(
      placeDirectoryRows({
        ...baseInput,
        today: '2026-12-30',
        checkedAt: '2026-12-30T06:00:00Z',
        attemptedAt: { [dentonCfg.key]: '2026-12-22T06:00:00Z' },
      }).holdings,
    ).toEqual([]);

    // Carried rows are retained through day 60 and expire on day 61
    for (const dayCheck of ['2026-12-30', '2027-02-20'] as const) {
      const carried = placeDirectoryRows({
        ...baseInput,
        today: dayCheck,
        checkedAt: dayCheck + 'T06:00:00Z',
        attemptedAt: { [dentonCfg.key]: dayCheck + 'T06:00:00Z' },
        retainedChecks: { [dentonCfg.key]: today + 'T06:00:00Z' },
        outcomes: { [dentonCfg.key]: 'fetch_error' },
      });
      expect(carried.holdings, dayCheck).toHaveLength(1);
      expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
      expect(carried.holdings[0]?.proof.checked_at, dayCheck).toBe(today + 'T06:00:00Z');
    }
    expect(
      placeDirectoryRows({
        ...baseInput,
        today: '2027-02-21',
        checkedAt: '2027-02-21T06:00:00Z',
        attemptedAt: { [dentonCfg.key]: '2027-02-21T06:00:00Z' },
        retainedChecks: { [dentonCfg.key]: today + 'T06:00:00Z' },
        outcomes: { [dentonCfg.key]: 'fetch_error' },
      }).holdings,
    ).toEqual([]);

    // Never displaces an existing current holder or vacancy
    const direct = { officeKey: office.slug, proof: { source_url: dentonCfg.url } };
    expect(txCountyPartyFallback([direct], [{ office_key: office.slug, until: null }], [])).toEqual(
      [],
    );
    expect(txCountyPartyFallback([direct], [], [{ office_key: office.slug }])).toEqual([]);
    expect(
      txCountyPartyFallback([direct], [{ office_key: office.slug, until: '2026-06-14' }], []),
    ).toEqual([direct]);
  });
});
