import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  EXCLUDED_TX_CENSUS_DISTRICT_SITES,
  TX_CENSUS_OPEN_DISTRICT_SITES,
  TX_MONTGOMERY_INACTIVE_DISTRICTS,
  TX_MONTGOMERY_TAX_DISTRICTS,
  TX_MONTGOMERY_TAX_INDEX_URL,
  TX_WILLIAMSON_OPEN_BOARDS,
  discoverTxDallasDistrictPdfLinks,
  discoverTxMontgomeryFormLinks,
  discoverTxWilliamsonPdfUrl,
  normalizeTxMontgomeryDistrictName,
  parseTxDallasDistrictPdfText,
  parseTxDistrictBoardPageHtml,
  parseTxMontgomeryPdfFormFields,
  parseTxWilliamsonPdfText,
  readTxMontgomeryTaxDistricts,
} from './tx-county-tax-districts.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-26';

describe('Texas county tax-office district lists and Census-address sites', () => {
  it('discovers the newest Williamson County PDF link and loads only the 10 open water boards, excluding ESDs and PII', () => {
    const indexHtml = `
      <a href="/Portals/0/2025%20Taxing%20Units%20Governing%20Body.pdf">2025 Governing Body</a>
      <a href="/Portals/0/2026%20Taxing%20Units%20Governing%20Body.pdf">2026 Governing Body</a>
    `;
    expect(discoverTxWilliamsonPdfUrl(indexHtml)).toBe(
      'https://tax.wilcotx.gov/Portals/0/2026%20Taxing%20Units%20Governing%20Body.pdf',
    );

    const pdfText = [
      'Williamson County ESD #1',
      'President: Appointed Fire Chief 512-555-0100 chief@example.org',
      'Williamson County MUD #19D',
      'President: Jordan Alvarez 512-555-0142 jordan@example.org',
      'Vice President: Morgan Reid 100 Oak St, Georgetown TX',
      'Secretary: Vacant',
      'Lower Bushy Creek WC&ID',
      'President: Casey Lane',
      'Woodside MUD',
      'Chair: Avery Brooks',
      // Closed/already-covered board MUST be omitted (open boards only!)
      'Brushy Creek MUD',
      'President: Occupied Director',
    ].join('\n');

    // Enforces minimum board floor when full county PDF is truncated.
    const truncated = parseTxWilliamsonPdfText(pdfText, {
      sourceUrl: 'https://tax.wilcotx.gov/Portals/0/2026%20Taxing%20Units%20Governing%20Body.pdf',
      readOn: READ_ON,
      minBoardsParsed: 90,
    });
    expect(truncated.belowBoardFloor).toBe(true);
    expect(truncated.rows).toHaveLength(0);

    const parsed = parseTxWilliamsonPdfText(pdfText, {
      sourceUrl: 'https://tax.wilcotx.gov/Portals/0/2026%20Taxing%20Units%20Governing%20Body.pdf',
      readOn: READ_ON,
      minBoardsParsed: 5,
    });
    expect(parsed.belowBoardFloor).toBe(false);
    expect(parsed.totalBoardsParsed).toBe(5);
    expect(parsed.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Lower Brushy Creek Water Control and Improvement District', 'Casey Lane', 'President'],
      ['Williamson County Municipal Utility District 19D', 'Jordan Alvarez', 'President'],
      ['Williamson County Municipal Utility District 19D', 'Morgan Reid', 'Vice President'],
      ['Woodside Mud 1', 'Avery Brooks', 'Chair'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(
      /512-555-0142|jordan@example\.org|Occupied Director|Appointed Fire/i,
    );
    expect(Object.keys(TX_WILLIAMSON_OPEN_BOARDS).length).toBeGreaterThanOrEqual(10);
  });

  it('discovers Dallas County special-district PDFs (excluding cities and schools) and parses names cleanly without PII', () => {
    const html = `
      <a href="/Assets/uploads/docs/tax/2026/Dallas-County-Flood-Control-District-1.pdf">Dallas County Flood Control District 1</a>
      <a href="/Assets/uploads/docs/tax/2026/City-of-Dallas.pdf">City of Dallas</a>
      <a href="/Assets/uploads/docs/tax/2026/Dallas-ISD.pdf">Dallas ISD</a>
      <a href="/Assets/uploads/docs/tax/2025/Old-Flood-Control-District.pdf">Old Flood Control District</a>
    `;
    const links = discoverTxDallasDistrictPdfLinks(html, { year: 2026 });
    expect(links).toHaveLength(1);
    const firstLink = links[0];
    expect(firstLink?.districtName).toBe('Dallas County Flood Control District 1');
    if (firstLink === undefined) throw new Error('expected a Dallas district PDF link');

    // On Jan 1, 2027 (before 2027 papers are posted), picks the newest available year folder (2026).
    const linksIn2027 = discoverTxDallasDistrictPdfLinks(html);
    expect(linksIn2027).toHaveLength(1);
    expect(linksIn2027[0]?.year).toBe(2026);
    const linksWith2027Max = discoverTxDallasDistrictPdfLinks(html, { year: 2027 });
    expect(linksWith2027Max).toHaveLength(1);
    expect(linksWith2027Max[0]?.year).toBe(2026);

    const text = [
      'Governing Body Information',
      'Dallas County Flood Control District 1',
      'President: Riley Wilson 214-555-0188 riley@example.org',
      'Drew Sample, Vice President',
      'Vacant',
    ].join('\n');
    const parsed = parseTxDallasDistrictPdfText(text, {
      districtName: 'Dallas County Flood Control District 1',
      sourceUrl: firstLink.url,
      readOn: READ_ON,
    });
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Drew Sample', 'Vice President'],
      ['Riley Wilson', 'President'],
    ]);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads Montgomery County AcroForm Member Name fields while discarding email, phone, address, and title fields', () => {
    const fields: Record<string, string> = {
      'Taxing Unit Name': 'Montgomery County MUD 191',
      'Member NameRow1': 'Jordan Alvarez',
      'Member NameRow2': 'Morgan Reid',
      'Member NameRow3': 'Vacant',
      'Member TitleRow1': 'President',
      'Member PhoneRow1': '936-555-0142',
      'Member EmailRow1': 'member@example.invalid',
      'Mailing Address': '123 Main St, Conroe TX 77301',
    };
    const parsed = parseTxMontgomeryPdfFormFields(fields, {
      districtName: 'Montgomery County MUD 191',
      tceqDistrictNumber: '5857770',
      sourceUrl: 'https://www.mctotx.org/Document%20Center/MC%20MUD%20191.pdf',
      readOn: READ_ON,
    });
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Jordan Alvarez', 'Morgan Reid']);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(/936-555-0142|member@example\.invalid|123 Main/i);
  });

  it('discovers Montgomery County forms dynamically across 2025/2026 folders, keeps newest timestamps, holds inactive districts, and handles empty-field forms', async () => {
    expect(TX_MONTGOMERY_TAX_DISTRICTS.cadence).toBe('weekly');
    expect(TX_MONTGOMERY_INACTIVE_DISTRICTS.has('montgomery county mud 188')).toBe(true);
    expect(TX_MONTGOMERY_INACTIVE_DISTRICTS.has('montgomery county mud 190')).toBe(true);
    expect(TX_MONTGOMERY_INACTIVE_DISTRICTS.has('firefly mud 3')).toBe(true);

    const indexHtml = `
      <ul>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2025/Audubon%20MUD%204%20-%202025%20Governing%20Body%20Information.pdf?t=202607290930000">Audubon MUD 4</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2025/Audubon%20MUD%202%20-%202025%20Governing%20Body%20Information.pdf?t=202607290928000">Audubon MUD 2</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20100%20-%202026%20Governing%20Body%20Information.pdf?t=202607291001000">MC MUD 100 Old</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/Mont%20MUD%20100_Governing%20Body%20Information.pdf?t=202611191200000">MC MUD 100 New</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/EMC%20MUD%2012%20-%202026%20Governing%20Body%20Information.pdf?t=202607291005000">East Montgomery County MUD 12</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20162%20-%202026%20Governing%20Body%20Information.pdf?t=202607291011000">MC MUD 162</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20174%20-%202026%20Governing%20Body%20Information.pdf?t=202607291012000">MC MUD 174</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20211%20-%202026%20Governing%20Body%20Information.pdf?t=202607291018000">MC MUD 211</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/Drainage%20District%206%20-%202026%20Governing%20Body%20Information.pdf?t=202608251100000">Drainage District 6</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20DD%2010%20-%202026%20Governing%20Body%20Information.pdf?t=202608251105000">Drainage District 10</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20188%20-%202026%20Governing%20Body%20Information.pdf?t=202607291015000">MC MUD 188</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/MC%20MUD%20190%20-%202026%20Governing%20Body%20Information.pdf?t=202607291015300">MC MUD 190</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/Firefly%20MUD%203%20-%202026%20Governing%20Body%20Information.pdf?t=202611241234000">Firefly MUD 3</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/City%20of%20Conroe%20-%202026%20Governing%20Body%20Information.pdf?t=202608010900000">City of Conroe</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2026/Montgomery%20County%20ESD%201%20-%202026%20Governing%20Body%20Information.pdf?t=202608010905000">ESD 1</a></li>
        <li><a href="/Document%20Center/Property/Tax%20Rate%20Information/2026/Tax%20Rate%20Worksheet.pdf">Worksheet</a></li>
      </ul>
    `;

    const discovered = discoverTxMontgomeryFormLinks(indexHtml);
    expect(discovered.active.map((f) => [f.name, f.asOf])).toEqual([
      ['Audubon MUD 2', '2026-07-29'],
      ['Audubon MUD 4', '2026-07-29'],
      ['East Montgomery County MUD 12', '2026-07-29'],
      ['Montgomery County Drainage District 10', '2026-08-25'],
      ['Montgomery County Drainage District 6', '2026-08-25'],
      ['Montgomery County MUD 100', '2026-11-19'],
      ['Montgomery County MUD 162', '2026-07-29'],
      ['Montgomery County MUD 174', '2026-07-29'],
      ['Montgomery County MUD 211', '2026-07-29'],
    ]);
    // Keeps newest form for MUD 100 (2026-11-19, not 2026-07-29).
    expect(discovered.active.find((f) => f.name === 'Montgomery County MUD 100')?.url).toContain(
      't=202611191200000',
    );
    // Inactive districts in the state register are held rather than published.
    expect(discovered.heldInactive.map((f) => f.name).sort()).toEqual([
      'Firefly MUD 3',
      'Montgomery County MUD 188',
      'Montgomery County MUD 190',
    ]);
    expect(
      normalizeTxMontgomeryDistrictName(
        '707 - Roman Forest PUD 4 - 2026 Governing Body Information.pdf',
      ),
    ).toBe('Roman Forest PUD 4');

    // Empty-field form (Audubon MUD 2) and inactive district (Firefly MUD 3) fail safely.
    const emptyParsed = parseTxMontgomeryPdfFormFields(
      {},
      {
        districtName: 'Audubon MUD 2',
        sourceUrl: 'https://www.mctotx.org/a2.pdf',
        readOn: READ_ON,
      },
    );
    expect(emptyParsed.emptyForm).toBe(true);
    expect(emptyParsed.rows).toEqual([]);

    const inactiveParsed = parseTxMontgomeryPdfFormFields(
      { 'Taxing Unit Name': 'Firefly MUD 3', 'Member NameRow1': 'Temp Director' },
      { sourceUrl: 'https://www.mctotx.org/ff3.pdf', readOn: READ_ON },
    );
    expect(inactiveParsed.heldInactive).toBe(true);
    expect(inactiveParsed.rows).toEqual([]);

    // End-to-end weekly index read with Audubon MUD 4 (5 directors) + empty Audubon MUD 2.
    const audubon4Url =
      'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2025/Audubon%20MUD%204%20-%202025%20Governing%20Body%20Information.pdf?t=202607290930000';
    const audubon2Url =
      'https://www.mctotx.org/Document%20Center/Property/Tax%20Rate%20Information/Governing%20Body%20Information/2025/Audubon%20MUD%202%20-%202025%20Governing%20Body%20Information.pdf?t=202607290928000';
    const miniIndex = `<a href="${audubon4Url}">A4</a><a href="${audubon2Url}">A2</a>`;
    const responses: Record<string, string> = {
      [TX_MONTGOMERY_TAX_INDEX_URL]: miniIndex,
      [audubon4Url]: 'AUDUBON4',
      [audubon2Url]: 'AUDUBON2',
    };
    const bucket = createMemoryBucket();
    const baseCtx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-26T12:00:00Z'),
    });
    const ctx = {
      ...baseCtx,
      fetcher: {
        ...baseCtx.fetcher,
        async stream(
          req: Parameters<typeof baseCtx.fetcher.stream>[0],
          onBody: Parameters<typeof baseCtx.fetcher.stream>[1],
        ) {
          const text = responses[req.url];
          if (text === undefined) {
            return {
              kind: 'streamed' as const,
              status: 404,
              finalUrl: req.url,
              aborted: false,
              bytes: 0,
            };
          }
          const buf = Buffer.from(text, 'utf8');
          const verdict = await onBody(Readable.from([buf]), {
            status: 200,
            contentType: req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: buf.length,
          });
          return {
            kind: 'streamed' as const,
            status: 200,
            finalUrl: req.url,
            aborted: verdict === 'abort',
            bytes: buf.length,
          };
        },
      },
    };

    const read = await readTxMontgomeryTaxDistricts(ctx, undefined, {
      extractFields: (bytes) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === 'AUDUBON2') return Promise.resolve({});
        return Promise.resolve({
          'Taxing Unit Name': 'Audubon MUD 4',
          'Member NameRow1': 'Avery Sample',
          'Member NameRow2': 'Blake Sample',
          'Member NameRow3': 'Casey Sample',
          'Member NameRow4': 'Devon Sample',
          'Member NameRow5': 'Ellis Sample',
          'Member EmailRow1': 'private@example.invalid',
          'Member PhoneRow1': '936-555-0199',
        });
      },
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(5);
      expect(read.rows.every((r) => r.unit.name === 'Audubon MUD 4')).toBe(true);
      expect(read.rows.every((r) => r.asOf === '2026-07-29')).toBe(true);
      expect(read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
      expect(JSON.stringify(read.rows)).not.toMatch(/private@example\.invalid|936-555-0199/i);
    }
  });

  it('explicitly excludes Woodside MUD 1 (woodlandswater.org/mud-1) and all held/stale Census-address sites', () => {
    expect(EXCLUDED_TX_CENSUS_DISTRICT_SITES.has('census:253252')).toBe(true);
    expect(TX_CENSUS_OPEN_DISTRICT_SITES.some((s) => s.unitKey === 'census:253252')).toBe(false);
    expect(TX_CENSUS_OPEN_DISTRICT_SITES.some((s) => s.url.includes('woodlandswater.org'))).toBe(
      false,
    );

    const woodsideAttempt = parseTxDistrictBoardPageHtml(
      '<h2>Board of Directors</h2><p>President: Wrong County Person (Term ends: May 2028)</p>',
      {
        unitName: 'Woodside Mud 1',
        unitKey: 'census:253252',
        county: 'Williamson County',
        seats: 5,
        url: 'https://woodlandswater.org/mud-1/',
        officeTitle: 'Board of Directors',
      },
      { sourceUrl: 'https://woodlandswater.org/mud-1/', readOn: READ_ON },
    );
    expect(woodsideAttempt.rows).toHaveLength(0);

    const validTarget = TX_CENSUS_OPEN_DISTRICT_SITES.find((s) => s.unitKey === 'census:157772');
    if (validTarget === undefined) throw new Error('expected Bridgestone MUD target');
    const validParsed = parseTxDistrictBoardPageHtml(
      `
        <h2>Board of Directors</h2>
        <p>President: Casey Lane (Term ends: May 2028)</p>
        <p>Secretary: Old Member (Term ends: May 2026)</p>
        <p>Director: Vacant</p>
      `,
      validTarget,
      { sourceUrl: validTarget.url, readOn: READ_ON },
    );
    expect(validParsed.rows).toHaveLength(1);
    expect(validParsed.rows[0]?.holder?.full).toBe('Casey Lane');
    expect(validParsed.rows[0]?.termEnd).toBe('2028-05-06');
    expect(validParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Orange County ESD 3 heading-card board commissioners and stops before command staff', () => {
    const target = TX_CENSUS_OPEN_DISTRICT_SITES.find((s) => s.unitKey === 'census:158195');
    if (target === undefined) throw new Error('expected Orange County ESD 3 target');
    const html = `
      <section>
        <h2>OCESD3 BOARD OF COMMISSIONERS</h2>
        <div><h4>Jordan Vale</h4><h6>President</h6></div>
        <div><h4>Avery Brooks</h4><h6>Vice President</h6></div>
        <div><h4>Morgan Reid</h4><h6>Treasurer</h6></div>
        <div><h4>Casey Ellis</h4><h6>Secretary</h6></div>
        <div><h4>Taylor Quinn</h4><h6>Commissioner</h6></div>
        <h2>COMMAND STAFF</h2>
        <div><h4>Riley Chief</h4><h6>Fire Chief</h6></div>
        <div><h4>Drew Officer</h4><h6>Deputy Chief</h6></div>
      </section>
    `;
    const parsed = parseTxDistrictBoardPageHtml(html, target, {
      sourceUrl: target.url,
      readOn: READ_ON,
    });
    expect(parsed.unread).toEqual([]);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Avery Brooks', 'Vice President'],
      ['Casey Ellis', 'Secretary'],
      ['Jordan Vale', 'President'],
      ['Morgan Reid', 'Treasurer'],
      ['Taylor Quinn', 'Commissioner'],
    ]);
    expect(JSON.stringify(parsed.rows)).not.toMatch(/Riley Chief|Drew Officer/i);
  });
});
