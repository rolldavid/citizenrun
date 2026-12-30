import { describe, expect, it } from 'vitest';
import type { FetchRequest } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  KY_DLG_CITIES,
  KY_DLG_CITY_LIST_URL,
  KY_DLG_CITY_VIEW_BASE,
  parseKyDlgCityListHtml,
  parseKyDlgCityPageHtml,
  readKyDlgCities,
} from './ky-dlg-cities.ts';

function mockContext(
  responses: Readonly<Record<string, string>>,
  requests: FetchRequest[],
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-29',
    now: new Date('2026-12-29T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: FetchRequest) => {
        requests.push(req);
        const body = responses[req.url];
        if (body === undefined) {
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        }
        const key = `mock:${req.url}`;
        const bytes = new TextEncoder().encode(body);
        bytesByKey.set(key, bytes);
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          sha256: '0'.repeat(64),
          bytes: bytes.byteLength,
          cacheKey: key,
        });
      },
    },
  } as unknown as RunContext;
}

const SAMPLE_LIST_HTML = `<!DOCTYPE html>
<html>
<body>
  <table class="CityList">
    <tr><td>Cave City</td><td><a href="16_CityView.cfm?City_ID=73">VIEW</a></td></tr>
    <tr><td>Fort Thomas</td><td><a href="16_CityView.cfm?City_ID=150">VIEW</a></td></tr>
    <tr><td>Duplicate Cave City</td><td><a href="16_CityView.cfm?City_ID=73">VIEW</a></td></tr>
    <tr><td>External</td><td><a href="https://example.org/16_CityView.cfm?City_ID=999">VIEW</a></td></tr>
    <tr><td>Bad ID</td><td><a href="16_CityView.cfm?City_ID=abc">VIEW</a></td></tr>
  </table>
</body>
</html>`;

const SAMPLE_MAYOR_COUNCIL_HTML = `<!DOCTYPE html>
<html>
<body>
  <h1 align="center">City of Cave City</h1>
  <div id="LeftSection">
    <div class="BlueGroup">
      <table>
        <tr><td>City Name:</td><td class="BlueLetter">Cave City</td></tr>
        <tr><td>Address:</td><td class="BlueLetter">100 Sample Main St</td></tr>
        <tr><td>City:</td><td class="BlueLetter">Cave City</td></tr>
        <tr><td>Zip:</td><td class="BlueLetter">40000</td></tr>
        <tr><td>Phone:</td><td class="BlueLetter">(555) 010-1234</td></tr>
      </table>
    </div>
  </div>
  <div id="RightSection">
    <div class="BlueGroup">
      <table>
        <tr><td>Gov. Type:</td><td class="BlueLetter">Mayor/Council</td></tr>
        <tr><td>Population:</td><td class="BlueLetter">2,500</td></tr>
        <tr><td>County:</td><td class="BlueLetter">Barren</td></tr>
        <tr><td>e-Mail:</td><td class="BlueLetter">clerk@example.invalid</td></tr>
      </table>
    </div>
  </div>
  <div class="BlueGroup" id="BigOnly">
    <table>
      <tr>
        <td>FIRST NAME</td><td>LAST NAME</td><td>TITLE</td><td>PHONE</td><td>EMAIL</td>
      </tr>
      <tr>
        <td></td><td></td><td>City Manager</td><td>(555) 010-1111</td><td><a href="mailto:"></a></td>
      </tr>
      <tr>
        <td>Morgan</td><td>Holloway</td><td>Mayor</td><td>(555) 010-2222</td><td><a href="mailto:mayor@example.invalid">mayor@example.invalid</a></td>
      </tr>
      <tr>
        <td>Casey</td><td>Alder</td><td>City Council</td><td>(555) 010-3333</td><td><a href="mailto:calder@example.invalid">calder@example.invalid</a></td>
      </tr>
      <tr>
        <td>Jordan</td><td>Vance</td><td>City Council</td><td></td><td><a href="mailto:jvance@example.invalid">jvance@example.invalid</a></td>
      </tr>
      <tr>
        <td>Vacant</td><td>Seat</td><td>City Council</td><td></td><td></td>
      </tr>
      <tr>
        <td>Taylor</td><td>Mercer</td><td>City Clerk</td><td>(555) 010-4444</td><td><a href="mailto:tmercer@example.invalid">tmercer@example.invalid</a></td>
      </tr>
      <tr>
        <td>Riley</td><td>Sutton</td><td>Police Chief</td><td>(555) 010-5555</td><td><a href="mailto:rsutton@example.invalid">rsutton@example.invalid</a></td>
      </tr>
    </table>
  </div>
  <div class="BlueGroup" id="SmallOnly">
    <table>
      <tr><td>FIRST NAME</td><td>LAST NAME</td><td>TITLE</td><td>PHONE</td></tr>
      <tr><td>Morgan</td><td>Holloway</td><td>Mayor</td><td>(555) 010-2222</td></tr>
      <tr><td>Casey</td><td>Alder</td><td>City Council</td><td>(555) 010-3333</td></tr>
      <tr><td>Jordan</td><td>Vance</td><td>City Council</td><td></td></tr>
    </table>
  </div>
</body>
</html>`;

const SAMPLE_COMMISSION_HTML = `<!DOCTYPE html>
<html>
<body>
  <h1 align="center">City of Fort Thomas</h1>
  <div id="LeftSection">
    <table><tr><td>City Name:</td><td>Fort Thomas</td></tr></table>
  </div>
  <div id="RightSection">
    <table>
      <tr><td>Gov. Type:</td><td>City Manager</td></tr>
      <tr><td>County:</td><td>Campbell</td></tr>
    </table>
  </div>
  <div id="BigOnly">
    <table>
      <tr><td>FIRST NAME</td><td>LAST NAME</td><td>TITLE</td><td>PHONE</td><td>EMAIL</td></tr>
      <tr><td>Hon. Avery</td><td>Quinlan</td><td>Mayor</td><td>(555) 019-0001</td><td>a@example.invalid</td></tr>
      <tr><td>Devon</td><td>Kestrel</td><td>City Commission</td><td>(555) 019-0002</td><td>d@example.invalid</td></tr>
      <tr><td>Quinn</td><td>Harlow</td><td>Vice Mayor</td><td>(555) 019-0003</td><td>q@example.invalid</td></tr>
      <tr><td>Pat</td><td>Linden</td><td>City Attorney</td><td>(555) 019-0004</td><td>p@example.invalid</td></tr>
    </table>
  </div>
</body>
</html>`;

const UNINCORPORATED_HTML = `<!DOCTYPE html>
<html>
<body>
  <div id="LeftSection"><table><tr><td>City Name:</td><td>Woodford County (UNINC)</td></tr></table></div>
  <div id="BigOnly"><table><tr><td>FIRST NAME</td><td>LAST NAME</td><td>TITLE</td></tr></table></div>
</body>
</html>`;

describe('ky-dlg-cities directory reader', () => {
  it('extracts unique sorted Kentucky DLG city view URLs and rejects external or invalid links', () => {
    const links = parseKyDlgCityListHtml(SAMPLE_LIST_HTML);
    expect(links).toEqual([
      { cityId: '73', url: `${KY_DLG_CITY_VIEW_BASE}?City_ID=73` },
      { cityId: '150', url: `${KY_DLG_CITY_VIEW_BASE}?City_ID=150` },
    ]);
  });

  it('parses Mayor and City Council members, skips #SmallOnly duplicates and appointed staff, and drops all contact details', () => {
    const parsed = parseKyDlgCityPageHtml(SAMPLE_MAYOR_COUNCIL_HTML, {
      sourceUrl: `${KY_DLG_CITY_VIEW_BASE}?City_ID=73`,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.cityName).toBe('Cave City');
    expect(parsed?.county).toBe('Barren');
    expect(parsed?.govType).toBe('Mayor/Council');
    expect(parsed?.rows).toHaveLength(3);

    expect(
      parsed?.rows.map((r) => ({
        city: r.unit.name,
        county: r.unit.county,
        officeTitle: r.officeTitle,
        bodyName: r.bodyName,
        holder: r.holder?.full,
        asOf: r.asOf,
        formOfGovernment: r.formOfGovernment,
      })),
    ).toEqual([
      {
        city: 'Cave City',
        county: 'Barren',
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        holder: 'Casey Alder',
        asOf: null,
        formOfGovernment: 'Mayor/Council',
      },
      {
        city: 'Cave City',
        county: 'Barren',
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        holder: 'Jordan Vance',
        asOf: null,
        formOfGovernment: 'Mayor/Council',
      },
      {
        city: 'Cave City',
        county: 'Barren',
        officeTitle: 'Mayor',
        bodyName: null,
        holder: 'Morgan Holloway',
        asOf: null,
        formOfGovernment: 'Mayor/Council',
      },
    ]);

    // Ensure zero emails, phones, or mailing addresses appear anywhere in emitted rows.
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(/@|555|Sample Main|40000/i);
  });

  it('parses City Manager / Commission cities, strips honorifics, and skips unincorporated county entries', () => {
    const parsed = parseKyDlgCityPageHtml(SAMPLE_COMMISSION_HTML, {
      sourceUrl: `${KY_DLG_CITY_VIEW_BASE}?City_ID=150`,
      readOn: '2026-12-29',
    });
    expect(parsed?.rows.map((r) => [r.officeTitle, r.bodyName, r.holder?.full, r.role])).toEqual([
      ['City Commissioner', 'Board of Commissioners', 'Devon Kestrel', null],
      ['City Commissioner', 'Board of Commissioners', 'Quinn Harlow', 'Vice Mayor'],
      ['Mayor', null, 'Avery Quinlan', null],
    ]);

    expect(
      parseKyDlgCityPageHtml(UNINCORPORATED_HTML, {
        sourceUrl: `${KY_DLG_CITY_VIEW_BASE}?City_ID=999`,
        readOn: '2026-12-29',
      }),
    ).toBeNull();
  });

  it('fetches the municipal list via POST and reads each city page through the fetcher', async () => {
    const requests: FetchRequest[] = [];
    const ctx = mockContext(
      {
        [KY_DLG_CITY_LIST_URL]: SAMPLE_LIST_HTML,
        [`${KY_DLG_CITY_VIEW_BASE}?City_ID=73`]: SAMPLE_MAYOR_COUNCIL_HTML,
        [`${KY_DLG_CITY_VIEW_BASE}?City_ID=150`]: SAMPLE_COMMISSION_HTML,
      },
      requests,
    );

    const result = await readKyDlgCities(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(KY_DLG_CITIES.key);
    expect(result.rows).toHaveLength(6);
    expect(result.counts.droppedContact).toBe(0);
    expect(requests[0]?.method).toBe('POST');
    expect(requests[0]?.url).toBe(KY_DLG_CITY_LIST_URL);
    expect(requests.slice(1).map((r) => r.url)).toEqual([
      `${KY_DLG_CITY_VIEW_BASE}?City_ID=73`,
      `${KY_DLG_CITY_VIEW_BASE}?City_ID=150`,
    ]);
  });
});
