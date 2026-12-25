import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_FAC_COUNTIES,
  FL_FAC_COUNTIES_API_URL,
  FL_FAC_COUNTIES_PAGE_URL,
  extractFac26Payload,
  parseFlFacWpPageJson,
  readFlFacCounties,
} from './fl-fac-counties.ts';

const FAC26_OBJECT = {
  counties: [
    {
      county: 'Alachua',
      races: [
        {
          office: 'County Commissioner',
          district: 'District 2',
          up: true,
          candidates: [
            {
              name: 'Marihelen Wheeler',
              party: 'Dem',
              elected: true,
              newMember: true,
              email: 'mwheeler@example.test',
              phone: '352-555-0101',
            },
            { name: 'Challenger Example', party: 'Rep', elected: false },
          ],
        },
        {
          office: 'Property Appraiser',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'Ayesha Solomon', party: 'Dem', seatNotUp: true }],
        },
        {
          office: 'Tax Collector',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'John Power', party: 'Dem', seatNotUp: true }],
        },
        {
          office: 'Clerk of the Circuit Court',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'J.K. Irby', party: 'Dem', seatNotUp: true }],
        },
      ],
    },
    {
      county: 'Duval',
      races: [
        {
          office: 'Property Appraiser',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'Joyce Morgan', party: 'Dem', seatNotUp: true }],
        },
        {
          office: 'Tax Collector',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'Jim Overton', party: 'Rep', seatNotUp: true }],
        },
      ],
    },
    {
      county: 'Escambia',
      races: [
        {
          office: 'County Commissioner District 4',
          up: true,
          status: 'Recount pending',
          candidates: [{ name: 'Ashlee Hofberger', party: 'Rep', elected: true }],
        },
        {
          office: 'County Commissioner District 2',
          up: true,
          candidates: [{ name: 'Mike Kohler', party: 'Rep', status: 'Won in General' }],
        },
      ],
    },
    {
      county: 'Volusia',
      races: [
        {
          office: 'County Council District 2',
          up: true,
          candidates: [
            { name: 'Matt Reinhart', party: 'Nonpartisan', elected: true, newMember: true },
          ],
        },
        {
          office: 'Property Appraiser',
          up: false,
          seatNotUp: true,
          candidates: [{ name: 'Larry Bartlett', party: 'Rep', seatNotUp: true }],
        },
      ],
    },
  ],
};

function wpPageFixture(): string {
  const escaped = JSON.stringify(FAC26_OBJECT).replaceAll('"', '&quot;');
  return JSON.stringify({
    modified: '2026-11-05T19:00:00',
    content: {
      rendered: `<div id="fac-app"></div><script>window.FAC26=${escaped}; console.log("ready");</script>`,
    },
  });
}

describe('Florida Association of Counties elected county officials adapter', () => {
  it('unescapes HTML entities and extracts window.FAC26 JSON safely', () => {
    const html = `<script>window.FAC26={&quot;counties&quot;:[{&quot;county&quot;:&quot;Alachua&quot;}]};</script>`;
    expect(extractFac26Payload(html)).toEqual({ counties: [{ county: 'Alachua' }] });
  });

  it('seats elected and seatNotUp county officials, maps Duval to Jacksonville, holds recounts and Volusia pre-January transitions, and strips PII', () => {
    const parsed = parseFlFacWpPageJson(wpPageFixture(), {
      sourceUrl: FL_FAC_COUNTIES_PAGE_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      [
        'Alachua County',
        'county',
        'Clerk of the Circuit Court',
        null,
        'J.K. Irby',
        'Democratic',
        '2029-01-02',
      ],
      [
        'Alachua County',
        'county',
        'County Commissioner',
        'District 2',
        'Marihelen Wheeler',
        'Democratic',
        '2030-11-19',
      ],
      [
        'Alachua County',
        'county',
        'Property Appraiser',
        null,
        'Ayesha Solomon',
        'Democratic',
        '2029-01-02',
      ],
      ['Alachua County', 'county', 'Tax Collector', null, 'John Power', 'Democratic', '2029-01-02'],
      [
        'Escambia County',
        'county',
        'County Commissioner',
        'District 2',
        'Mike Kohler',
        'Republican',
        '2028-11-21',
      ],
      [
        'Jacksonville',
        'city',
        'Property Appraiser',
        null,
        'Joyce Morgan',
        'Democratic',
        '2027-06-30',
      ],
      ['Jacksonville', 'city', 'Tax Collector', null, 'Jim Overton', 'Republican', '2027-06-30'],
      [
        'Volusia County',
        'county',
        'Property Appraiser',
        null,
        'Larry Bartlett',
        'Republican',
        '2029-01-02',
      ],
    ]);

    expect(parsed?.unread).toContain(
      'Escambia County | recount_held | County Commissioner District 4',
    );
    expect(parsed?.unread).toContain(
      'Volusia County | pending_term_start:County Council District 2:2027-01-05',
    );

    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(/555-|example\.test/iu);
  });

  it('parses raw JSON with embedded HTML entities and cands arrays, and resolves per-office term ends safely', () => {
    const liveLikePayload = {
      counties: [
        {
          county: 'Duval',
          races: [
            {
              office: 'City Council District 4',
              up: false,
              seatNotUp: true,
              cands: [{ name: 'Kevin Carrico', party: 'Rep', seatNotUp: true }],
            },
            {
              office: 'County Mayor',
              up: false,
              seatNotUp: true,
              cands: [{ name: 'Donna &quot;Mayor&quot; Deegan', party: 'Dem', seatNotUp: true }],
            },
          ],
        },
        {
          county: 'Miami-Dade',
          races: [
            {
              office: 'County Mayor',
              up: false,
              seatNotUp: true,
              cands: [{ name: 'Daniella Levine Cava', party: 'Dem', seatNotUp: true }],
            },
          ],
        },
        {
          county: 'Orange',
          races: [
            {
              office: 'County Mayor',
              up: true,
              cands: [{ name: 'Jerry Demings', party: 'Dem', elected: true }],
            },
          ],
        },
        {
          county: 'Brevard',
          races: [
            {
              office: 'County Commissioner District 1',
              up: true,
              cands: [{ name: 'Katie Delaney', party: 'Rep', elected: true }],
            },
          ],
        },
        {
          county: 'Lee',
          races: [
            {
              office: 'County Commissioner District 5',
              up: true,
              status: 'Special Election',
              cands: [{ name: 'Mike Greenwell', party: 'Rep', elected: true }],
            },
          ],
        },
      ],
    };

    const wpJson = JSON.stringify({
      modified: '2026-11-05T19:00:00',
      content: {
        rendered: `<script>window.FAC26=${JSON.stringify(liveLikePayload)};</script>`,
      },
    });
    const parsed = parseFlFacWpPageJson(wpJson, {
      sourceUrl: FL_FAC_COUNTIES_PAGE_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Brevard County', 'County Commissioner', 'District 1', 'Katie Delaney', null],
      ['Jacksonville', 'County Council', 'District 4', 'Kevin Carrico', '2027-06-30'],
      ['Jacksonville', 'County Mayor', null, 'Donna "Mayor" Deegan', '2027-06-30'],
      ['Lee County', 'County Commissioner', 'District 5', 'Mike Greenwell', null],
      ['Miami-Dade County', 'County Mayor', null, 'Daniella Levine Cava', '2028-11-21'],
      ['Orange County', 'County Mayor', null, 'Jerry Demings', '2030-12-03'],
    ]);
  });

  it('releases Volusia newly elected council winners on and after January 5, 2027', () => {
    const parsed = parseFlFacWpPageJson(wpPageFixture(), {
      sourceUrl: FL_FAC_COUNTIES_PAGE_URL,
      readOn: '2027-01-06',
    });
    const volusiaCouncil = parsed?.rows.find(
      (r) => r.unit.name === 'Volusia County' && r.officeTitle === 'County Council',
    );
    expect(volusiaCouncil?.holder?.full).toBe('Matt Reinhart');
    expect(volusiaCouncil?.termEnd).toBe('2031-01-07');
  });

  it('enforces per-county commission seat caps without dropping constitutional officers in the same county', () => {
    const overCapPayload = {
      counties: [
        {
          county: 'Baker',
          races: [
            ...Array.from({ length: 6 }, (_, i) => ({
              office: `County Commissioner District ${String(i + 1)}`,
              up: false,
              seatNotUp: true,
              candidates: [{ name: `Alex Member${String.fromCharCode(65 + i)}`, seatNotUp: true }],
            })),
            {
              office: 'Sheriff',
              up: false,
              seatNotUp: true,
              candidates: [{ name: 'Scotty Rhoden', party: 'Rep', seatNotUp: true }],
            },
          ],
        },
      ],
    };
    const wpJson = JSON.stringify({
      modified: '2026-11-05T19:00:00',
      content: { rendered: `<script>window.FAC26=${JSON.stringify(overCapPayload)};</script>` },
    });
    const parsed = parseFlFacWpPageJson(wpJson, {
      sourceUrl: FL_FAC_COUNTIES_PAGE_URL,
      readOn: '2026-12-24',
    });
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'Scotty Rhoden'],
    ]);
    expect(parsed?.unread).toContain('Baker County | commission_cap_exceeded:6/5');
  });

  it('streams WordPress JSON strictly via transientStream: true', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const payload = Buffer.from(wpPageFixture(), 'utf8');
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream')),
      download: () => Promise.reject(new Error('must use transientStream')),
      async stream(req, consume) {
        requests.push(req);
        const outcome = await consume(Readable.from([payload]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: payload.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const read = await readFlFacCounties(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') }),
    );
    expect(requests.map((r) => r.url)).toEqual([FL_FAC_COUNTIES_API_URL]);
    expect(requests[0]?.transientStream).toBe(true);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: FL_FAC_COUNTIES.key,
      counts: { documents: 1, rows: 8, holders: 8, droppedContact: 0, unread: 2 },
    });
  });
});
