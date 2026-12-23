import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  RI_SOS_MUNICIPAL_OFFICIALS,
  RI_SOS_MUNI_INDEX_URL,
  parseRiMuniDetailHtml,
  parseRiMuniIndexHtml,
  readRiSosMunicipalOfficials,
} from './ri-sos-municipal-officials.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Rhode Island SOS municipal officials adapter', () => {
  it('parses the cities and towns index while excluding non-municipal entries', () => {
    const html = `
      <table>
        <tr><td><a href="#" onclick="return GOVDirectoryMeetingInfo(232,4);"><span>Barrington, Town of</span></a></td></tr>
        <tr><td><a href="#" onclick="return GOVDirectoryMeetingInfo(3803,4);"><span>Warwick, City of</span></a></td></tr>
        <tr><td><a href="#" onclick="return GOVDirectoryMeetingInfo(9999,4);"><span>Narragansett Indian Tribe</span></a></td></tr>
      </table>
    `;
    expect(parseRiMuniIndexHtml(html)).toEqual([
      {
        entityId: '232',
        name: 'Barrington',
        kind: 'town',
        url: 'https://opengov.sos.ri.gov/GOVDirectoryPublic/GOVDirectoryMeetingDetails?EntityID=232',
      },
      {
        entityId: '3803',
        name: 'Warwick',
        kind: 'city',
        url: 'https://opengov.sos.ri.gov/GOVDirectoryPublic/GOVDirectoryMeetingDetails?EntityID=3803',
      },
    ]);
  });

  it('parses Mayor, Council, and School Committee members while ignoring appointed staff and contact columns', () => {
    const html = `
      <table class="Summary table">
        <thead><tr><th>Administration</th><th></th><th></th></tr></thead>
        <tbody>
          <tr><td class="left">Mayor, Jordan K. Mercer</td><td>(555)010-1000</td><td>example@example.invalid</td></tr>
          <tr><td class="left">Chief of Staff, Alex Staff</td><td>(555)010-1001</td><td>staff@example.invalid</td></tr>
        </tbody>
      </table>
      <table class="Summary table">
        <thead><tr><th>Council</th><th></th><th></th></tr></thead>
        <tbody>
          <tr><td class="left">Casey R Vance</td><td>(555)010-1002</td><td>c@example.invalid</td></tr>
          <tr><td class="left">Vacant</td><td></td><td></td></tr>
        </tbody>
      </table>
      <table class="Summary table">
        <thead><tr><th>School Committee</th><th></th><th></th></tr></thead>
        <tbody>
          <tr><td class="left">Morgan L. Ellis, Esq.</td><td>(555)010-1003</td><td>m@example.invalid</td></tr>
        </tbody>
      </table>
    `;
    const parsed = parseRiMuniDetailHtml(
      html,
      { name: 'Warwick', kind: 'city' },
      {
        sourceUrl:
          'https://opengov.sos.ri.gov/GOVDirectoryPublic/GOVDirectoryMeetingDetails?EntityID=3803',
        readOn: '2026-12-23',
      },
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.bodyName,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Warwick', 'city', 'Mayor', null, 'Jordan K. Mercer'],
      ['Warwick', 'city', 'City Councilor', 'City Council', 'Casey R. Vance'],
      [
        'Warwick School Department',
        'school_district',
        'School Committee Member',
        'School Committee',
        'Morgan L. Ellis',
      ],
    ]);
    expect(parsed?.unread).toEqual(['Warwick City Councilor | Vacant']);
  });

  it('fails closed when fewer than the minimum expected municipalities appear in the index', async () => {
    const html = `<a href="#" onclick="return GOVDirectoryMeetingInfo(232,4);"><span>Barrington, Town of</span></a>`;
    const ctx = mockContext({ [RI_SOS_MUNI_INDEX_URL]: { status: 200, body: html } });
    expect(await readRiSosMunicipalOfficials(ctx)).toEqual({
      kind: 'format',
      directory: RI_SOS_MUNICIPAL_OFFICIALS.key,
      url: RI_SOS_MUNI_INDEX_URL,
    });
  });
});
