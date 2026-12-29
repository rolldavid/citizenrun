import { describe, expect, it } from 'vitest';
import {
  EXCLUDED_TX_CENSUS_DISTRICT_SITES,
  TX_CENSUS_OPEN_DISTRICT_SITES,
  TX_WILLIAMSON_OPEN_BOARDS,
  discoverTxDallasDistrictPdfLinks,
  discoverTxWilliamsonPdfUrl,
  parseTxDallasDistrictPdfText,
  parseTxDistrictBoardPageHtml,
  parseTxMontgomeryPdfFormFields,
  parseTxWilliamsonPdfText,
} from './tx-county-tax-districts.ts';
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
      'Member EmailRow1': 'member@example.org',
      'Mailing Address': '500 Pine St, Conroe TX 77301',
    };
    const parsed = parseTxMontgomeryPdfFormFields(fields, {
      districtName: 'Montgomery County MUD 191',
      tceqDistrictNumber: '5857770',
      sourceUrl: 'https://www.mctotx.org/Document%20Center/MC%20MUD%20191.pdf',
      readOn: READ_ON,
    });
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Jordan Alvarez', 'Morgan Reid']);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(parsed)).not.toMatch(/936-555-0142|member@example\.org|500 Pine/i);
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
