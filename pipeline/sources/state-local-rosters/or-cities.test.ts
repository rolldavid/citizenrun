import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OR_BLUEBOOK_CITIES,
  OR_BLUEBOOK_CITIES_API,
  parseOrBlueBookCitiesJson,
  parseOrBlueBookCityHtml,
  readOrBlueBookCities,
} from './or-cities.ts';

describe('or-cities', () => {
  it('parses mayor, county, and normalized root website while dropping street address and phone', () => {
    const html = `
      <h2>Contact</h2>
      <p>Address&#58; PO Box 100, 123 Main St., 97301<br>
      Phone&#58; 503-555-0199<br>
      Web&#58; <a href="http://www.medfordoregon.gov/Home" target="_blank">medfordoregon.gov</a></p>
      <h2>About</h2>
      <p>County&#58; <a href="/blue-book/government/Pages/jackson.aspx">Jackson</a><br>
      Population (2020)&#58; 85,824<br>
      Mayor&#58; Morgan (Mo) Vance</p>
    `;

    const parsed = parseOrBlueBookCityHtml(
      'Incorporated Cities: Medford',
      html,
      '/blue-book/government/Pages/medford.aspx',
    );
    expect(parsed).toEqual({
      city: 'Medford',
      county: 'Jackson',
      mayor: {
        full: 'Morgan (Mo) Vance',
        first: 'Morgan',
        middle: null,
        last: 'Vance',
        suffix: null,
        nickname: 'Mo',
      },
      unitSite: 'https://www.medfordoregon.gov/',
      sourceUrl: 'https://sos.oregon.gov/blue-book/government/Pages/medford.aspx',
    });
  });

  it('skips vacant, interim, pro tem mayors and rejects county/social fallback websites', () => {
    const payload = JSON.stringify({
      value: [
        {
          Title: 'Incorporated Cities: Condon',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/condon.aspx' },
          Half_x0020_Column_x0020_1: `
            <h2>Contact</h2>
            <p>Address&#58; 100 Main St., 97823<br>Phone&#58; 541-555-0100<br>
            Web&#58; <a href="https://cityofcondon.com/">cityofcondon.com</a></p>
            <h2>About</h2>
            <p>County&#58; <a href="/blue-book/government/Pages/gilliam.aspx">Gilliam</a><br>
            Mayor&#58; Vacant</p>
          `,
        },
        {
          Title: 'Incorporated Cities: Spray',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/spray.aspx' },
          Half_x0020_Column_x0020_1: `
            <h2>Contact</h2>
            <p>Web&#58; <a href="https://www.facebook.com/sprayoregon">Facebook</a></p>
            <h2>About</h2>
            <p>County&#58; <a href="/blue-book/government/Pages/wheeler.aspx">Wheeler</a><br>
            Mayor&#58; Casey Miller (Interim)</p>
          `,
        },
        {
          Title: 'Incorporated Cities: Enterprise',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/enterprise.aspx' },
          Half_x0020_Column_x0020_1: `
            <h2>Contact</h2>
            <p>Web&#58; <a href="https://www.enterpriseoregon.gov/">enterpriseoregon.gov</a></p>
            <h2>About</h2>
            <p>County&#58; <a href="/blue-book/government/Pages/wallowa.aspx">Wallowa</a><br>
            Mayor Pro-Tem&#58; Jordan Reyes</p>
          `,
        },
        {
          Title: 'Incorporated Cities: Unity',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/unity.aspx' },
          Half_x0020_Column_x0020_1: `
            <h2>Contact</h2>
            <p>Web&#58; <a href="https://www.bakercountyor.gov/">bakercountyor.gov</a></p>
            <h2>About</h2>
            <p>County&#58; <a href="/blue-book/government/Pages/baker.aspx">Baker</a><br>
            General Manager&#58; Riley Brooks</p>
          `,
        },
        {
          Title: 'Incorporated Cities: Portland',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/portland.aspx' },
          Half_x0020_Column_x0020_1: `
            <h2>Contact</h2>
            <p>Address&#58; 1221 SW Fourth Ave., 97204<br>Phone&#58; 503-555-0140<br>
            Web&#58; <a href="https://www.portland.gov/">portland.gov</a></p>
            <h2>About</h2>
            <p>County&#58; <a href="/blue-book/government/Pages/multnomah.aspx">Multnomah</a> | <a href="/blue-book/government/Pages/washington.aspx">Washington</a><br>
            Mayor&#58; Avery Chen</p>
          `,
        },
      ],
    });

    const parsed = parseOrBlueBookCitiesJson(payload, '2026-12-22');
    expect(parsed).not.toBeNull();
    // Condon (site only), Enterprise (site only), Portland (mayor + site); Spray & Unity skipped.
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.droppedContact).toBe(0);

    const condon = parsed?.rows.find((r) => r.unit.name === 'Condon');
    expect(condon).toMatchObject({
      directory: OR_BLUEBOOK_CITIES.key,
      officeTitle: null,
      holder: null,
      unitSite: 'https://cityofcondon.com/',
    });

    const enterprise = parsed?.rows.find((r) => r.unit.name === 'Enterprise');
    expect(enterprise).toMatchObject({
      officeTitle: null,
      holder: null,
      unitSite: 'https://www.enterpriseoregon.gov/',
    });

    const portland = parsed?.rows.find((r) => r.unit.name === 'Portland');
    expect(portland).toMatchObject({
      unit: { state: 'OR', name: 'Portland', kind: 'city', county: 'Multnomah' },
      officeTitle: 'Mayor',
      holder: { full: 'Avery Chen', first: 'Avery', last: 'Chen' },
      unitSite: 'https://www.portland.gov/',
      sourceUrl: 'https://sos.oregon.gov/blue-book/government/Pages/portland.aspx',
    });
    expect(portland?.quote).not.toContain('1221 SW Fourth Ave');
    expect(portland?.quote).not.toContain('503-555-0140');
  });

  it('fetches and parses the REST endpoint through the fetcher with JSON Accept header', async () => {
    const jsonBody = Buffer.from(
      JSON.stringify({
        value: [
          {
            Title: 'Incorporated Cities: Albany',
            File: { ServerRelativeUrl: '/blue-book/government/Pages/albany.aspx' },
            Half_x0020_Column_x0020_1:
              '<p>Web&#58; <a href="https://albanyoregon.gov/">albanyoregon.gov</a></p><p>County&#58; <a href="/blue-book/government/Pages/linn.aspx">Linn</a><br>Mayor&#58; Taylor Grant II</p>',
          },
        ],
      }),
      'utf8',
    );

    const ctx = {
      today: '2026-12-22',
      fetcher: {
        fetch(req: { url: string; headers?: Record<string, string> }) {
          expect(req.url).toBe(OR_BLUEBOOK_CITIES_API);
          expect(req.headers?.Accept).toBe('application/json;odata=nometadata');
          return Promise.resolve({
            kind: 'ok' as const,
            finalUrl: req.url,
            cacheKey: 'k1',
            contentType: 'application/json',
          });
        },
      },
      bucket: {
        getBytes(key: string) {
          return Promise.resolve(key === 'k1' ? jsonBody : null);
        },
      },
    } as unknown as RunContext;

    const result = await readOrBlueBookCities(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.counts).toMatchObject({ documents: 1, rows: 1, holders: 1, droppedContact: 0 });
      expect(result.rows[0]?.holder?.full).toBe('Taylor Grant II');
    }
  });
});
