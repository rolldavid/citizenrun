import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_ETHICS_LOCAL,
  SC_ETHICS_POSITIONS_URL,
  SC_ETHICS_SEI_SEARCH_URL,
  buildScEthicsLocalSearchBody,
  classifyScEthicsFilerStatus,
  classifyScLocalBody,
  extractScEthicsLocalFilers,
  isScEthicsWaitingRoomOrChallenge,
  normalizeScEthicsFilerName,
  parseScEthicsFilingDate,
  parseScEthicsLocalBodyFilers,
  readScEthicsLocal,
  selectScLocalPositionTargets,
} from './sc-ethics-local.ts';
import { rowCarriesContact } from './types.ts';

type StreamHandler = (
  req: FetchRequest,
) => { status: number; body: string } | Exclude<StreamResult, { kind: 'streamed' }>;

function makeStreamFetcher(handler: StreamHandler): {
  readonly fetcher: Fetcher;
  readonly requests: FetchRequest[];
} {
  const requests: FetchRequest[] = [];
  const unused = (): Promise<FetchResult> =>
    Promise.resolve({ kind: 'error', status: null, reason: 'network' });
  const fetcher: Fetcher = {
    fetch: unused,
    download: unused,
    stream: async (req, consume) => {
      requests.push(req);
      const outcome = handler(req);
      if ('kind' in outcome) return outcome;
      const bytes = Buffer.byteLength(outcome.body, 'utf8');
      const body = Readable.from([Buffer.from(outcome.body, 'utf8')]);
      const done = await consume(body, {
        status: outcome.status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        status: outcome.status,
        finalUrl: req.url,
        bytes,
        aborted: done === 'abort',
      };
    },
  };
  return { fetcher, requests };
}

describe('South Carolina State Ethics Commission local elected members reader', () => {
  it('classifies conservation, special, municipal, and school bodies and queries school districts by row Office', () => {
    const catalog = [
      {
        id: 1,
        governmentEntity: 'Cherokee County Conservation District',
        officeName: 'Commissioner',
      },
      {
        id: 2,
        governmentEntity: 'Hilltop Area Fire District',
        officeName: 'Board/Commission Member',
      },
      { id: 3, governmentEntity: 'Town of Pelzer', officeName: 'City Council' },
      {
        id: 4,
        governmentEntity: 'SC Department of Education',
        officeName: 'Richland School District 1 Board of Trustees',
      },
      { id: 5, governmentEntity: 'South Carolina Senate', officeName: 'SC Senate District 12' },
    ];

    const targets = selectScLocalPositionTargets(catalog);
    expect(targets).not.toBeNull();
    expect(targets?.map((t) => [t.category, t.queryMode, t.positionSearch])).toEqual([
      ['conservation_district', 'government_entity', 'Cherokee County Conservation District'],
      ['municipality', 'government_entity', 'Town of Pelzer'],
      ['school_district', 'office', 'Richland School District 1 Board of Trustees'],
      ['special_district', 'government_entity', 'Hilltop Area Fire District'],
    ]);

    const schoolTarget = targets?.find((t) => t.category === 'school_district');
    expect(schoolTarget).toBeDefined();
    if (schoolTarget) {
      const body = buildScEthicsLocalSearchBody(schoolTarget, 2026);
      expect(body).toMatchObject({
        officeSearch: 'Richland School District 1 Board of Trustees',
        positionSearch: 'Richland School District 1 Board of Trustees',
        reportYear: 2026,
      });
      expect('governmentEntity' in body).toBe(false);
    }

    const townTarget = targets?.find((t) => t.category === 'municipality');
    if (townTarget) {
      const body = buildScEthicsLocalSearchBody(townTarget, 2026);
      expect(body).toMatchObject({
        governmentEntity: 'Town of Pelzer',
        reportYear: 2026,
      });
    }

    expect(classifyScLocalBody('SC House of Representatives', 'SC House District 5')).toBeNull();
  });

  it('extracts ONLY name, body, post, Elected/Appointed status, and filingDate and strips all PII/finances', () => {
    const rawPayload = {
      result: [
        {
          filerName: 'Brooks, Elena M.',
          governmentEntity: 'Cherokee County Conservation District',
          officeName: 'Commissioner',
          officeType: 'Elected',
          filingDate: '3/12/2026',
          // Sensitive fields that MUST NEVER be read, stored, or emitted:
          homeAddress: '123 Main St, Gaffney SC 29340',
          email: 'elena@example.invalid',
          phone: '555-0199',
          spouseName: 'Jordan Brooks',
          dependents: ['Alex Brooks'],
          finances: { realEstate: 'Sample Parcel 99', incomeSources: ['Private Consulting LLC'] },
        },
        {
          firstName: 'Morgan',
          lastName: 'Hale',
          governmentEntity: 'Cherokee County Conservation District',
          officeName: 'Commissioner',
          officeType: 'Appointed',
          filingDate: '2026-03-14T00:00:00',
          homeAddress: '123 Main St, Sample SC 29340',
        },
        {
          filerName: 'Avery Stone',
          governmentEntity: 'Cherokee County Conservation District',
          officeName: 'Commissioner',
          officeType: 'Candidate',
          filingDate: '2026-03-15',
        },
        {
          filerName: 'Casey Brook',
          governmentEntity: 'Cherokee County Conservation District',
          officeName: 'District Administrator',
          officeType: 'Employee',
          filingDate: '2026-03-16',
        },
      ],
    };

    const filers = extractScEthicsLocalFilers(rawPayload, 'Cherokee County Conservation District');
    expect(filers).toEqual([
      {
        name: 'Elena M. Brooks',
        body: 'Cherokee County Conservation District',
        post: 'Commissioner',
        status: 'Elected',
        filingDate: '2026-03-12',
      },
      {
        name: 'Morgan Hale',
        body: 'Cherokee County Conservation District',
        post: 'Commissioner',
        status: 'Appointed',
        filingDate: '2026-03-14',
      },
      {
        name: 'Avery Stone',
        body: 'Cherokee County Conservation District',
        post: 'Commissioner',
        status: 'Candidate',
        filingDate: '2026-03-15',
      },
      {
        name: 'Casey Brook',
        body: 'Cherokee County Conservation District',
        post: 'District Administrator',
        status: 'Employee',
        filingDate: '2026-03-16',
      },
    ]);

    const parsed = parseScEthicsLocalBodyFilers({
      bodyName: 'Cherokee County Conservation District',
      category: 'conservation_district',
      filers: filers ?? [],
      sourceUrl: SC_ETHICS_SEI_SEARCH_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.rows).toHaveLength(1);
    const firstRow = parsed.rows[0];
    expect(firstRow).toMatchObject({
      directory: SC_ETHICS_LOCAL.key,
      officeTitle: 'Commissioner',
      selection: 'elected',
      asOf: '2026-03-12',
      holder: expect.objectContaining({ full: 'Elena M. Brooks' }),
    });
    if (firstRow !== undefined) {
      expect(rowCarriesContact(firstRow)).toBe(false);
    }

    const serialized = JSON.stringify({ filers, parsed });
    for (const forbidden of [
      '123 Main St',
      '29340',
      'example.invalid',
      '555-0199',
      'Jordan Brooks',
      'Alex Brooks',
      'Sample Parcel 99',
      'Private Consulting LLC',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('classifies appointed-only boards (Broadway, St. Pauls, Startex, Metropolitan sewer) as appointed with zero elected seats', () => {
    const appointedBoards = [
      'Broadway Water and Sewerage District',
      'St. Pauls Fire District',
      'Startex Area Fire District',
      'Metropolitan Sewer Subdistrict',
    ];

    for (const board of appointedBoards) {
      const parsed = parseScEthicsLocalBodyFilers({
        bodyName: board,
        category: 'special_district',
        filers: [
          {
            name: 'Quinn Park',
            body: board,
            post: 'Board/Commission Member',
            status: 'Appointed',
            filingDate: '2026-03-10',
          },
          {
            name: 'Riley Shaw',
            body: board,
            post: 'Board/Commission Member',
            status: 'Appointed',
            filingDate: '2026-03-22',
          },
        ],
        sourceUrl: SC_ETHICS_SEI_SEARCH_URL,
        readOn: '2026-12-30',
      });

      expect(parsed.boardStatuses[0]).toMatchObject({
        body: board,
        classification: 'appointed',
        electedCount: 0,
        appointedCount: 2,
      });
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0]).toMatchObject({
        selection: 'appointed',
        holder: null,
        officeTitle: null,
        asOf: '2026-03-22',
      });
    }
  });

  it('stops cleanly for the day on HTTP 403/429/503, fetcher challenge, or waiting-room HTML without retrying', async () => {
    expect(
      isScEthicsWaitingRoomOrChallenge('<html><title>Virtual Waiting Room</title></html>'),
    ).toBe(true);
    expect(isScEthicsWaitingRoomOrChallenge('<html>Queue-it: You are in line</html>')).toBe(true);
    expect(isScEthicsWaitingRoomOrChallenge('{"result":[]}')).toBe(false);

    const targets = selectScLocalPositionTargets([
      { id: 1, governmentEntity: 'Town of Pelzer', officeName: 'Town Council' },
      { id: 2, governmentEntity: 'Town of Campobello', officeName: 'Mayor' },
    ]);
    expect(targets).not.toBeNull();
    if (targets === null) return;

    const cases: readonly { label: string; handler: StreamHandler }[] = [
      {
        label: 'HTTP 403',
        handler: () => ({ status: 403, body: 'Forbidden' }),
      },
      {
        label: 'HTTP 429',
        handler: () => ({ status: 429, body: 'Too Many Requests' }),
      },
      {
        label: 'HTTP 503',
        handler: () => ({ status: 503, body: 'Service Unavailable' }),
      },
      {
        label: 'fetcher challenge',
        handler: () => ({ kind: 'challenge', status: 403 }),
      },
      {
        label: 'waiting room HTML',
        handler: () => ({
          status: 200,
          body: '<!doctype html><html><title>Waiting Room</title><body>You are in the virtual waiting room</body></html>',
        }),
      },
    ];

    for (const c of cases) {
      const { fetcher, requests } = makeStreamFetcher(c.handler);
      const ctx = fixtureContext({
        bucket: createMemoryBucket(),
        fetcher,
        now: new Date('2026-12-30T12:00:00.000Z'),
      });
      const out = await readScEthicsLocal(ctx, { targets, reportYear: 2026 });
      expect(out.kind, c.label).toBe('refused');
      // Must stop on the VERY FIRST refused/waiting-room response without probing the second body.
      expect(requests, c.label).toHaveLength(1);
    }
  });

  it('reads catalog and bodies sequentially through readScEthicsLocal and normalizes names/dates/statuses', async () => {
    expect(normalizeScEthicsFilerName('Mercer, Jr., Jordan')).toBe('Jordan Mercer Jr.');
    expect(parseScEthicsFilingDate('3/9/2026')).toBe('2026-03-09');
    expect(classifyScEthicsFilerStatus('Elected Official')).toBe('Elected');
    expect(classifyScEthicsFilerStatus('Appointed Board Member')).toBe('Appointed');

    const { fetcher, requests } = makeStreamFetcher((req) => {
      if (req.url === SC_ETHICS_POSITIONS_URL) {
        return {
          status: 200,
          body: JSON.stringify([
            { id: 1, governmentEntity: 'Town of Pelzer', officeName: 'Town Council' },
            { id: 2, governmentEntity: 'Startex Area Fire District', officeName: 'Board Member' },
          ]),
        };
      }
      const parsedBody = JSON.parse(new TextDecoder().decode(req.body)) as {
        governmentEntity?: string;
      };
      if (parsedBody.governmentEntity === 'Town of Pelzer') {
        return {
          status: 200,
          body: JSON.stringify({
            result: [
              {
                filerName: 'Diaz, Morgan',
                governmentEntity: 'Town of Pelzer',
                officeName: 'Town Council',
                officeType: 'Elected',
                filingDate: '03/25/2026',
              },
            ],
          }),
        };
      }
      return {
        status: 200,
        body: JSON.stringify({
          result: [
            {
              filerName: 'Patel, Avery',
              governmentEntity: 'Startex Area Fire District',
              officeName: 'Board Member',
              officeType: 'Appointed',
              filingDate: '03/18/2026',
            },
          ],
        }),
      };
    });

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    const out = await readScEthicsLocal(ctx, { reportYear: 2026 });
    expect(out.kind).toBe('ok');
    if (out.kind !== 'ok') return;
    expect(requests).toHaveLength(3);
    expect(out.rows).toHaveLength(2);
    const pelzer = out.rows.find((r) => r.unit.name === 'Pelzer');
    const startex = out.rows.find((r) => r.unit.name === 'Startex Area Fire District');
    expect(pelzer).toMatchObject({
      selection: 'elected',
      holder: expect.objectContaining({ full: 'Morgan Diaz' }),
      asOf: '2026-03-25',
    });
    expect(startex).toMatchObject({
      selection: 'appointed',
      holder: null,
      asOf: '2026-03-18',
    });
  });
});
