import { describe, expect, it } from 'vitest';
import {
  loadOfficialSiteTables,
  officialSiteTableCandidatesForState,
} from '../../lib/official-site-tables.ts';
import {
  CA_LAFCO_COMMISSIONS,
  CA_LAFCO_DISTRICTS,
  SOURCE_IDS,
  normalizeLafcoDistrictName,
  normalizeLafcoDistrictUrl,
  parseCaLafcoDirectoryHtml,
} from './ca-lafco-districts.ts';

const SAMPLE_MENDOCINO_LAFCO_HTML = `
<html>
  <head><title>Mendocino LAFCO Special District Directory</title></head>
  <body>
    <table>
      <tr><th>District</th><th>Mailing Address</th><th>Website</th></tr>
      <tr>
        <td>Covelo Community Services District</td>
        <td>100 Sample St, Covelo CA (555) 555-0100 clerk@example.test</td>
        <td><a href="https://ccsd.roundvalley.org/">Visit Site</a></td>
      </tr>
      <tr>
        <td>Calpella County Water District</td>
        <td>PO Box 100, Sample CA</td>
        <td><a href="https://cityofukiah.com/uvwa/">Ukiah Valley Water Agency</a></td>
      </tr>
      <tr>
        <td>Millview County Water District</td>
        <td>PO Box 200, Sample CA</td>
        <td><a href="https://cityofukiah.com/uvwa/">Ukiah Valley Water Agency</a></td>
      </tr>
      <tr>
        <td>East Kern Resource Conservation District (Appointed)</td>
        <td>PO Box 300, Sample CA</td>
        <td><a href="https://eastkernrcd.example.org/">Visit Site</a></td>
      </tr>
      <tr>
        <td>Honey Lake Valley Resource Conservation District</td>
        <td>PO Box 400, Sample CA</td>
        <td><a href="https://www.honeylakevalleyrcd.us/">Visit Site</a></td>
      </tr>
      <tr>
        <td>Albion-Little River Fire Protection District</td>
        <td>PO Box 500, Sample CA</td>
        <td><a href="http://www.albionfire.com">Visit Site</a></td>
      </tr>
    </table>
  </body>
</html>
`;

describe('California LAFCO special-district link-list reader', () => {
  it('declares ca-lafco-districts source ID and covers all 5 starter counties plus additional commissions', () => {
    expect(SOURCE_IDS).toEqual(['ca-lafco-districts']);
    expect(CA_LAFCO_DISTRICTS.cadence).toBe('monthly');
    const starters = CA_LAFCO_COMMISSIONS.filter((c) => c.priorityStarter).map((c) => c.county);
    expect(starters).toEqual(['Kern', 'Mendocino', 'Lassen', 'Trinity', 'Modoc']);
    expect(CA_LAFCO_COMMISSIONS.length).toBeGreaterThanOrEqual(10);
  });

  it('extracts elected district names and URLs only, drops mailing/contact details and appointed districts, and handles Ukiah Valley shared hub pages', () => {
    const parsed = parseCaLafcoDirectoryHtml(SAMPLE_MENDOCINO_LAFCO_HTML, {
      county: 'Mendocino',
      sourceUrl: 'https://www.mendolafco.org/special-districts',
      readOn: '2026-12-30',
    });

    // East Kern RCD and Honey Lake Valley RCD are appointed -> strictly excluded!
    expect(parsed.excludedAppointed).toBe(2);
    expect(parsed.links.map((l) => l.districtName)).toEqual([
      'Albion-Little River Fire Protection District',
      'Calpella County Water District',
      'Covelo Community Services District',
      'Millview County Water District',
    ]);

    // Shared Ukiah Valley Water Agency hub keeps each district distinct and flagged isSharedHub=true
    const calpella = parsed.links.find((l) => l.districtName === 'Calpella County Water District');
    const millview = parsed.links.find((l) => l.districtName === 'Millview County Water District');
    expect(calpella?.isSharedHub).toBe(true);
    expect(millview?.isSharedHub).toBe(true);
    expect(calpella?.websiteUrl).toBe('https://cityofukiah.com/uvwa/');

    // HTTP link upgraded cleanly to HTTPS; ZERO mailing/phone/email text leaks into DirectoryRow quotes
    const albion = parsed.links.find((l) => l.districtName.includes('Albion'));
    expect(albion?.websiteUrl).toBe('https://www.albionfire.com/');
    for (const row of parsed.rows) {
      expect(row.quote).not.toMatch(/PO Box|555-0100|@|Sample St/i);
      expect(row.unit.state).toBe('CA');
      expect(row.unit.kind).toBe('special_district');
      expect(row.unit.county).toBe('Mendocino County');
    }
  });

  it('wires eligible elected CA LAFCO districts into data/official-site-tables.json with strict identity enabled', () => {
    const index = loadOfficialSiteTables();
    const ca = officialSiteTableCandidatesForState('CA', index);

    const coveloCsd = ca.get('census:189671');
    expect(
      coveloCsd?.some((c) => c.url === 'https://ccsd.roundvalley.org/' && c.requireStrictIdentity),
    ).toBe(true);

    const gualalaCsd = ca.get('census:142413');
    expect(
      gualalaCsd?.some(
        (c) => c.url === 'https://gcsdca.specialdistrict.org/' && c.requireStrictIdentity,
      ),
    ).toBe(true);

    const doyleFpd = ca.get('census:205917');
    expect(
      doyleFpd?.some((c) => c.url === 'https://doylefpd.org/' && c.requireStrictIdentity),
    ).toBe(true);

    // Helper checks
    expect(normalizeLafcoDistrictName('Elk Co. Water Dist.')).toBe('elk county water district');
    expect(
      normalizeLafcoDistrictUrl('https://www.mendolafco.org/about', 'www.mendolafco.org'),
    ).toBeNull();
    expect(
      normalizeLafcoDistrictUrl('https://go.boarddocs.com/ca/x/Board.nsf', 'www.mendolafco.org'),
    ).toBeNull();
  });
});
