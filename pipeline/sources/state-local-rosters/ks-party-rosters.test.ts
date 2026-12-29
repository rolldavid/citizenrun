import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KS_PARTY_ROSTER_SOURCES,
  extractChasePdfUrl,
  extractFordPdfUrls,
  extractHarveyPdfUrls,
  extractShawneePdfUrls,
  isFreshKsPartyTerm,
  ksPartyRosterPeriod,
  parseAtchisonPartyPages,
  parseChasePartyPages,
  parseFordPartyPages,
  parseHarveyPartyPages,
  parseKansasDemCountyChairsHtml,
  parseKsElvisRosterPages,
  parseMcPhersonPartyPages,
  parseRileyPartyPages,
  parseShawneePartyPages,
  parseThomasCountyHtml,
  readKsSumnerPrecinctCommittee,
  readKsThomasPrecinctCommittee,
} from './ks-party-rosters.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: 0 };
}

function assertNoPii(
  rows: readonly { readonly quote: string; readonly holder?: { readonly full: string } | null }[],
): void {
  for (const r of rows) {
    expect(rowCarriesContact(r as never)).toBe(false);
    expect(r.quote).not.toMatch(/@|555-|\bMain St\b|\bOak Ave\b|\b66\d{3}\b/iu);
    if (r.holder) {
      expect(r.holder.full).not.toMatch(/@|555-|\bMain St\b/iu);
    }
  }
}

describe('ks-party-rosters (sitting county clerk rosters + KS Dem county chairs)', () => {
  it('registers all 11 sources and bounds the 2026-2028 term window', () => {
    expect(KS_PARTY_ROSTER_SOURCES.map((s) => s.key)).toEqual([
      'ks-shawnee-precinct-committee',
      'ks-harvey-precinct-committee',
      'ks-sumner-precinct-committee',
      'ks-ford-precinct-committee',
      'ks-mcpherson-precinct-committee',
      'ks-riley-precinct-committee',
      'ks-atchison-precinct-committee',
      'ks-thomas-precinct-committee',
      'ks-chase-precinct-committee',
      'ks-stevens-precinct-committee',
      'ks-democratic-county-chairs',
    ]);
    expect(ksPartyRosterPeriod('2026-08-04')).toBe(false);
    expect(ksPartyRosterPeriod('2026-08-05')).toBe(true);
    expect(ksPartyRosterPeriod('2028-08-31')).toBe(true);
    expect(ksPartyRosterPeriod('2028-09-01')).toBe(false);
  });

  it('rejects expired 2024-2026 county lists (Stafford, Pottawatomie, Dickinson) and accepts 2026-2028 editions', () => {
    // Stale editions that must NEVER enter:
    expect(isFreshKsPartyTerm('https://www.staffordcounty.org/2024_precinct_spreadsheet.pdf')).toBe(
      false,
    );
    expect(isFreshKsPartyTerm('Pottawatomie County Precinct Committee List 2024-2026')).toBe(false);
    expect(
      isFreshKsPartyTerm('Dickinson County Precinct Committee Updated November 2025', '2025-11-12'),
    ).toBe(false);
    expect(isFreshKsPartyTerm('Updated 07/15/2026', '2026-07-15')).toBe(false);

    // Current post-August-2026 term editions:
    expect(isFreshKsPartyTerm('Elected 8/4/2026 Term ends 7/31/2028')).toBe(true);
    expect(isFreshKsPartyTerm('August 2026 - August 2028')).toBe(true);
    expect(isFreshKsPartyTerm('Precinct Committees Aug 2026-Updated 12.22.26.pdf')).toBe(true);
    expect(isFreshKsPartyTerm('https://example.test/doc.pdf', '2026-10-19')).toBe(true);
  });

  it('discovers official PDF links from Shawnee, Harvey, Ford, and Chase hub HTML', () => {
    const shawneeHtml = `
      <a href="https://cdn.snco.gov/election/document/Dem_Precinct_Committee.pdf">Democratic Precinct Committee List</a>
      <a href="https://cdn.snco.gov/election/document/Rep_Precinct_Committee.pdf">Republican Precinct Committee List</a>
      <a href="https://evil.example/Dem_Precinct_Committee.pdf">Democratic Precinct Committee Untrusted</a>
    `;
    expect(extractShawneePdfUrls(shawneeHtml)).toEqual({
      democratic: 'https://cdn.snco.gov/election/document/Dem_Precinct_Committee.pdf',
      republican: 'https://cdn.snco.gov/election/document/Rep_Precinct_Committee.pdf',
    });

    const harveyHtml = `
      <a href="/files/dem.pdf">Precinct Committee List - Democrat</a>
      <a href="/files/rep.pdf">Precinct Committee List - Republican</a>
    `;
    expect(extractHarveyPdfUrls(harveyHtml)).toEqual({
      democratic: 'https://www.hvcoksvote.gov/files/dem.pdf',
      republican: 'https://www.hvcoksvote.gov/files/rep.pdf',
    });

    const fordHtml = `
      <a href="/DocumentCenter/View/100/Dem-Committeemen-H115">Dem Committeemen H115</a>
      <a href="/DocumentCenter/View/101/Rep-Committeewomen-H119">Rep Committeewomen H119</a>
    `;
    expect(extractFordPdfUrls(fordHtml)).toEqual([
      {
        party: 'democratic',
        url: 'https://www.fordcounty.net/DocumentCenter/View/100/Dem-Committeemen-H115',
      },
      {
        party: 'republican',
        url: 'https://www.fordcounty.net/DocumentCenter/View/101/Rep-Committeewomen-H119',
      },
    ]);

    const chaseHtml = `<a href="/files/PrecinctCommittee2026.pdf">August 2026 Precinct Committeemen</a>`;
    expect(extractChasePdfUrl(chaseHtml)).toBe(
      'https://chasecountyks.com/files/PrecinctCommittee2026.pdf',
    );
  });

  it('parses Shawnee PDF pages with ** appointment marks and strips address/phone/email columns', () => {
    const page: PdfItem[] = [
      item(
        'Shawnee County Democratic Precinct Committee (Elected 8/4/2026, Term ends 7/31/2028) 12/15/2026',
        20,
        760,
      ),
      item('Code', 20, 740),
      item('Township Name', 75, 740),
      item('Committeeman/Woman', 185, 740),
      item('Address', 300, 740),
      item('Phone', 440, 740),
      item('Email', 520, 740),
      // Elected row with synthetic PII in clipped columns
      item('TP-01 (F)', 20, 720),
      item('Topeka Ward 1 Precinct 1', 75, 720),
      item('Avery Shawnee', 185, 720),
      item('100 Main St Topeka KS 66603', 300, 720),
      item('785-555-0100', 440, 720),
      item('avery@example.test', 520, 720),
      // Appointed row (`**`)
      item('TP-01 (M)', 20, 700),
      item('Topeka Ward 1 Precinct 1', 75, 700),
      item('Morgan Appointed **', 185, 700),
      item('200 Oak Ave Topeka KS 66604', 300, 700),
      item('785-555-0101', 440, 700),
      // Vacant row skipped
      item('TP-02 (F)', 20, 680),
      item('Topeka Ward 1 Precinct 2', 75, 680),
      item('VACANT', 185, 680),
    ];

    const rows = parseShawneePartyPages('democratic', [page], 'https://cdn.snco.gov/test.pdf', DAY);
    expect(rows).not.toBeNull();
    if (!rows) return;
    expect(rows).toHaveLength(2);
    assertNoPii(rows);
    expect(
      rows.map((r) => ({
        role: r.role,
        seat: r.seat,
        holder: r.holder?.full,
        selection: r.selection,
        asOf: r.asOf,
      })),
    ).toEqual([
      {
        role: 'Precinct Committeewoman',
        seat: 'Topeka Ward 1 Precinct 1',
        holder: 'Avery Shawnee',
        selection: 'elected',
        asOf: '2026-12-15',
      },
      {
        role: 'Precinct Committeeman',
        seat: 'Topeka Ward 1 Precinct 1',
        holder: 'Morgan Appointed',
        selection: 'appointed',
        asOf: '2026-12-15',
      },
    ]);
  });

  it('parses Harvey, Sumner/Stevens (ELVIS), Ford, McPherson, Riley, Atchison, and Chase PDFs with zero PII', () => {
    // Harvey
    const harveyPage: PdfItem[] = [
      item('Harvey County Precinct Committee August 2026 - August 2028', 20, 760),
      item('Precinct Name', 20, 740),
      item('Name', 120, 740),
      item('Address', 240, 740),
      item('Newton Ward 1', 20, 720),
      item('Casey Harvey', 120, 720),
      item('300 Main St Newton KS 67114', 240, 720),
    ];
    const harvey = parseHarveyPartyPages(
      'republican',
      [harveyPage],
      'https://www.hvcoksvote.gov/test.pdf',
      DAY,
    );
    expect(harvey).toHaveLength(1);
    if (harvey) {
      assertNoPii(harvey);
      expect(harvey[0]?.holder?.full).toBe('Casey Harvey');
      expect(harvey[0]?.party).toBe('republican');
    }

    // Sumner ELVIS multi-page (page 2 omits header row)
    const sumnerP1: PdfItem[] = [
      item('Sumner County Precinct Committees Aug 2026 - Updated 12.22.26', 20, 760),
      item('Precinct', 20, 740),
      item('Party', 100, 740),
      item('First', 225, 740),
      item('Address', 390, 740),
      item('Date', 688, 740),
      item('WELLINGTON W1', 20, 720),
      item('Republican Committeeman', 100, 720),
      item('Jordan Sumner', 225, 720),
      item('400 Main St Wellington KS', 390, 720),
      item('08/04/2026 Elected', 688, 720),
    ];
    const sumnerP2: PdfItem[] = [
      item('BELLE PLAINE', 20, 720),
      item('Democratic Committeewoman', 100, 720),
      item('Taylor Sumner', 225, 720),
      item('500 Oak Ave Belle Plaine KS', 390, 720),
      item('11/10/2026 Appointed', 688, 720),
    ];
    const sumner = parseKsElvisRosterPages(
      { key: 'ks-sumner-precinct-committee', county: 'Sumner', publisher: 'Sumner County Clerk' },
      [sumnerP1, sumnerP2],
      'https://webgen1files1.revize.com/sumnercountryks/Precinct%20Committees%20Aug%202026.pdf',
      DAY,
    );
    expect(sumner.kind).toBe('ok');
    if (sumner.kind === 'ok') {
      expect(sumner.rows).toHaveLength(2);
      assertNoPii(sumner.rows);
      expect(sumner.rows.map((r) => [r.party, r.selection, r.holder?.full])).toEqual([
        ['democratic', 'appointed', 'Taylor Sumner'],
        ['republican', 'elected', 'Jordan Sumner'],
      ]);
    }

    // Ford (handles double-t Committeeman spelling + Precint typo)
    const fordPage: PdfItem[] = [
      item('Ford County Precinct Committee Updated 8/6/2026', 20, 760),
      item('PRECINCT', 20, 740),
      item('NAME', 300, 740),
      item('ADDRESS', 380, 740),
      item('Dodge City Precint 1 Committeeman', 20, 720),
      item('Parker Ford', 300, 720),
      item('600 Main St Dodge City KS', 380, 720),
    ];
    const ford = parseFordPartyPages(
      'republican',
      [fordPage],
      'https://www.fordcounty.net/test.pdf',
      DAY,
    );
    expect(ford).toHaveLength(1);
    if (ford) {
      assertNoPii(ford);
      expect(ford[0]?.seat).toBe('Dodge City Precinct 1');
      expect(ford[0]?.holder?.full).toBe('Parker Ford');
    }

    // McPherson (E/A tags + wrapped Ward line; address lines below are skipped)
    const mcPage: PdfItem[] = [
      item('McPherson County Republican Central Committee 12/21/2026', 20, 760),
      item('McPHERSON CITY', 20, 740),
      item('Committeeman', 200, 725),
      item('Committeewoman', 400, 725),
      item('McPherson', 20, 705),
      item('Quinn McPherson E', 195, 705),
      item('Riley McPherson A', 395, 705),
      item('Ward 1', 20, 692),
      item('700 Main St McPherson KS 67460', 195, 692),
      item('800 Oak Ave McPherson KS 67460', 395, 692),
    ];
    const mc = parseMcPhersonPartyPages(
      'republican',
      [mcPage],
      'https://mcphersoncountyks.us/test.pdf',
      DAY,
    );
    expect(mc).toHaveLength(2);
    if (mc) {
      assertNoPii(mc);
      expect(mc.map((r) => [r.role, r.seat, r.selection, r.holder?.full])).toEqual([
        ['Precinct Committeeman', 'McPherson Ward 1', 'elected', 'Quinn McPherson'],
        ['Precinct Committeewoman', 'McPherson Ward 1', 'appointed', 'Riley McPherson'],
      ]);
    }

    // Riley
    const rileyPage: PdfItem[] = [
      item('Riley County Democratic Precinct Committee Updated 10-19-2026', 20, 760),
      item('Position', 20, 740),
      item('District', 165, 740),
      item('Party', 290, 740),
      item('Fname', 350, 740),
      item('Address', 490, 740),
      item('Prec. Comm. Woman', 20, 720),
      item('Manhattan W1 P1', 165, 720),
      item('DEM', 290, 720),
      item('Drew Riley', 350, 720),
      item('900 Main St Manhattan KS', 490, 720),
      item('Appointed', 1030, 720),
    ];
    const riley = parseRileyPartyPages(
      'democratic',
      [rileyPage],
      'https://www.rileycountyks.gov/test.pdf',
      DAY,
    );
    expect(riley).toHaveLength(1);
    if (riley) {
      assertNoPii(riley);
      expect(riley[0]?.selection).toBe('appointed');
      expect(riley[0]?.holder?.full).toBe('Drew Riley');
    }

    // Atchison
    const atchisonPage: PdfItem[] = [
      item('PRECINCT COMMITTEEWOMAN', 20, 740),
      item('Address', 250, 740),
      item('Alex Atchison (Atchison North)', 20, 720),
      item('101 Main St Atchison KS 66002', 250, 720),
    ];
    const atchison = parseAtchisonPartyPages(
      'democratic',
      [atchisonPage],
      'https://www.atchisoncountyks.org/DocumentCenter/View/3871',
      DAY,
      '2026-09-10',
    );
    expect(atchison).toHaveLength(1);
    if (atchison) {
      assertNoPii(atchison);
      expect(atchison[0]?.seat).toBe('Atchison North');
      expect(atchison[0]?.holder?.full).toBe('Alex Atchison');
    }

    // Chase
    const chasePage: PdfItem[] = [
      item('Chase County Republican Precinct Committeemen August 2026', 20, 760),
      item('Township', 20, 740),
      item('Falls', 20, 720),
      item('Committeeman', 60, 720),
      item('Sam Chase', 195, 720),
      item('202 Main St Cottonwood Falls KS', 300, 720),
    ];
    const chase = parseChasePartyPages([chasePage], 'https://chasecountyks.com/test.pdf', DAY);
    expect(chase.kind).toBe('ok');
    if (chase.kind === 'ok') {
      expect(chase.rows).toHaveLength(1);
      assertNoPii(chase.rows);
      expect(chase.rows[0]?.seat).toBe('Falls Township');
      expect(chase.rows[0]?.holder?.full).toBe('Sam Chase');
    }
  });

  it('parses Thomas County HTML (filtering by Aug 2028 term) and Kansas Democratic County Chairs (named + vacant)', () => {
    const thomasHtml = `
      <h3>Colby Wards</h3>
      <table>
        <tr><th>Ward</th><th>Position</th><th>Name</th><th>Term Ends</th></tr>
        <tr><td>1</td><td>REP - Committeeman</td><td>Avery Thomas (Chair)</td><td>Aug 2028</td></tr>
        <tr><td>2</td><td>DEM - Committeewoman</td><td>Expired Officer</td><td>Aug 2026</td></tr>
        <tr><td>3</td><td>REP - Committeewoman</td><td>VACANT</td><td>Aug 2028</td></tr>
      </table>
    `;
    const thomas = parseThomasCountyHtml(
      thomasHtml,
      'https://www.thomascountyks.gov/1228/Precinct-Committeepersons',
      DAY,
    );
    expect(thomas.kind).toBe('ok');
    if (thomas.kind === 'ok') {
      expect(thomas.rows).toHaveLength(1);
      assertNoPii(thomas.rows);
      expect(thomas.rows[0]?.seat).toBe('Colby Ward 1');
      expect(thomas.rows[0]?.holder?.full).toBe('Avery Thomas');
    }

    const chairsHtml = `
      <h2>Douglas County</h2>
      <div>
        <p>Chair: Morgan Douglas</p>
        <p>Email: chair@example.test</p>
        <p>Phone: 785-555-0199</p>
      </div>
      <h2>Greeley County</h2>
      <div>
        <p>Chair position vacant</p>
      </div>
    `;
    const chairs = parseKansasDemCountyChairsHtml(
      chairsHtml,
      'https://kansasdems.org/counties',
      DAY,
    );
    expect(chairs.kind).toBe('ok');
    if (chairs.kind === 'ok') {
      expect(chairs.rows).toHaveLength(2);
      assertNoPii(chairs.rows);
      expect(
        chairs.rows.map((r) => ({
          unit: r.unit.name,
          officeTitle: r.officeTitle,
          role: r.role,
          holder: r.holder?.full ?? null,
          party: r.party,
        })),
      ).toEqual([
        {
          unit: 'Douglas County Democratic Party',
          officeTitle: 'County Chair',
          role: 'County Chair',
          holder: 'Morgan Douglas',
          party: 'democratic',
        },
        {
          unit: 'Greeley County Democratic Party',
          officeTitle: 'County Chair',
          role: 'Vacant',
          holder: null,
          party: 'democratic',
        },
      ]);
    }
  });

  it('streams Kansas county party rosters transiently in memory without calling fetch() or writing raw files to the bucket', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const streamedOpts: { readonly url: string; readonly transientStream: boolean | undefined }[] =
      [];
    const thomasHtml = `
      <h3>Colby Wards</h3>
      <table>
        <tr><th>Ward</th><th>Position</th><th>Name</th><th>Term Ends</th></tr>
        <tr><td>1</td><td>REP - Committeeman</td><td>Avery Thomas</td><td>Aug 2028</td></tr>
      </table>
    `;
    const fakePdf = Buffer.from('%PDF-1.4\n/ModDate (D:20261215120000Z)\n%%EOF');

    const fetcher: Fetcher = {
      fetch() {
        throw new Error('fetch() must not be called for KS precinct rosters');
      },
      download() {
        throw new Error('download() must not be called for KS precinct rosters');
      },
      async stream(req, consume) {
        streamedOpts.push({ url: req.url, transientStream: req.transientStream });
        const payload = req.url.includes('thomascountyks.gov')
          ? Buffer.from(thomasHtml, 'utf-8')
          : fakePdf;
        const status = await consume(Readable.from([payload]), {
          status: 200,
          finalUrl: req.url,
          contentType: req.url.includes('thomascountyks.gov') ? 'text/html' : 'application/pdf',
          contentLength: payload.byteLength,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          contentType: req.url.includes('thomascountyks.gov') ? 'text/html' : 'application/pdf',
          bytes: payload.byteLength,
          aborted: status === 'abort',
        };
      },
    };

    const ctx = createRunContext({
      env: {} as PipelineEnv,
      bucket,
      fetcher,
      log,
      now: new Date('2026-12-27T12:00:00.000Z'),
    });

    const thomas = await readKsThomasPrecinctCommittee(ctx);
    expect(thomas.kind).toBe('ok');
    if (thomas.kind === 'ok') {
      expect(thomas.rows).toHaveLength(1);
      assertNoPii(thomas.rows);
    }

    const sumner = await readKsSumnerPrecinctCommittee(ctx, {
      pdfItems: () =>
        Promise.resolve([
          [
            item('Updated Dec 2026', 20, 760),
            item('Wellington 1', 20, 720),
            item('Democratic', 120, 720),
            item('Committeeman', 200, 720),
            item('Jordan Sumner', 310, 720),
            item('123 Elm St Wellington KS 67152', 450, 720),
          ],
        ]),
    });
    expect(sumner.kind).toBe('ok');
    if (sumner.kind === 'ok') {
      expect(sumner.rows).toHaveLength(1);
      assertNoPii(sumner.rows);
    }

    expect(streamedOpts).toHaveLength(2);
    expect(streamedOpts.every((o) => o.transientStream === true)).toBe(true);
    expect(bucket.keys()).toEqual([]);
  });
});
