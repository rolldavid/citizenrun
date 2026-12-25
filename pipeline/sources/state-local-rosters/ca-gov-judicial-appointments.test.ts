import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CA_GOV_JUDICIAL_APPOINTMENTS,
  caGovJudicialPageUrl,
  parseCaGovJudicialPosts,
  readCaGovJudicialAppointments,
  type CaGovWpPost,
} from './ca-gov-judicial-appointments.ts';

const SAMPLE_POSTS: readonly CaGovWpPost[] = [
  {
    id: 101,
    date: '2023-05-12T16:00:00',
    link: 'https://www.gov.ca.gov/2023/05/12/governor-newsom-announces-judicial-appointments-5-12-23/',
    title: { rendered: 'Governor Newsom Announces Judicial Appointments 5.12.23' },
    content: {
      rendered: `
        <p>Elena Alvarez, 47, of Pasadena, has been appointed to serve as a Judge in the Los Angeles County Superior Court. She fills the vacancy created by the retirement of Judge Robert Tanaka. She is a Democrat. Contact: 213-555-0199 or elena@example.test.</p>
        <p>Marcus Bennett, 52, of Markleeville, has been appointed to serve as a Judge in the Alpine County Superior Court. He fills the vacancy created by the retirement of Judge Thomas Wright. He is registered without party preference.</p>
        <p>Hannah Cho, 44, of Markleeville, has been appointed to serve as a Judge in the Alpine County Superior Court. She fills a new position created on July 1, 2023.</p>
      `,
    },
  },
  {
    id: 205,
    date: '2025-09-18T14:30:00',
    link: 'https://www.gov.ca.gov/2025/09/18/governor-newsom-announces-judicial-appointments-9-18-25/',
    title: { rendered: 'Governor Newsom Announces Judicial Appointments 9.18.25' },
    content: {
      rendered: `
        <p>David Morales, 49, of Santa Monica, has been appointed to serve as a Judge in the Los Angeles County Superior Court. He fills the vacancy created by the elevation of Judge Elena Alvarez.</p>
        <p>Elena Alvarez, 49, of Pasadena, has been appointed to serve as an Associate Justice of the Second District Court of Appeal, Division Four. She fills the vacancy created by the retirement of Justice Arthur Grant.</p>
        <p>Claire Reynolds, 51, of Markleeville, has been appointed to serve as a Judge in the Alpine County Superior Court. She fills a new position created by statute.</p>
      `,
    },
  },
];

describe('California Governor judicial appointments adapter', () => {
  it('parses appointments, drops replaced/elevated judges, strips biographical/contact PII, and trims over-subscribed courts without dropping the whole court', () => {
    const parsed = parseCaGovJudicialPosts(SAMPLE_POSTS, { readOn: '2026-12-24' });
    expect(parsed).not.toBeNull();

    // Alpine County has a statutory cap of 2 judgeships; 3 active appointments were parsed,
    // so the 2 most recent (Claire Reynolds 2025-09-18 and Hannah Cho 2023-05-12 — tie-broken by name)
    // are retained while only the 1 overflow entry is trimmed (the court is NOT dropped whole!).
    // Elena Alvarez was elevated from LA Superior Court to 2nd District Court of Appeal, so she
    // is removed from LA Superior Court and appears on the Court of Appeal while David Morales takes LA.
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termStart]),
    ).toEqual([
      ['Alpine County', 'Alpine County Superior Court Judge', 'Claire Reynolds', '2025-09-18'],
      ['Alpine County', 'Alpine County Superior Court Judge', 'Hannah Cho', '2023-05-12'],
      [
        'California',
        'Justice of the Second District Court of Appeal, Division Four',
        'Elena Alvarez',
        '2025-09-18',
      ],
      [
        'Los Angeles County',
        'Los Angeles County Superior Court Judge',
        'David Morales',
        '2025-09-18',
      ],
    ]);

    expect(parsed?.departedJudges.map((d) => [d.courtKey, d.name, d.replacedOn])).toEqual([
      ['appellate:second:four', 'Arthur Grant', '2025-09-18'],
      ['superior:alpine', 'Thomas Wright', '2023-05-12'],
      ['superior:los angeles', 'Elena Alvarez', '2025-09-18'],
      ['superior:los angeles', 'Robert Tanaka', '2023-05-12'],
    ]);

    expect(parsed?.unread).toEqual(['court_seat_cap_trimmed:superior:alpine:kept_2_of_3']);

    // Zero biographical/contact PII leaked
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(/Pasadena|Santa Monica|Democrat|555-|example\.test/iu);
  });

  it('streams WordPress API pages strictly via transientStream: true', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const payload = Buffer.from(JSON.stringify(SAMPLE_POSTS), 'utf8');
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream')),
      download: () => Promise.reject(new Error('must use transientStream')),
      async stream(req, consume) {
        requests.push(req);
        if (req.url === caGovJudicialPageUrl(1)) {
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
        }
        return { kind: 'error', status: 400, reason: 'http_status' };
      },
    };

    const read = await readCaGovJudicialAppointments(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') }),
    );
    expect(requests.map((r) => r.url)).toEqual([caGovJudicialPageUrl(1)]);
    expect(requests[0]?.transientStream).toBe(true);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: CA_GOV_JUDICIAL_APPOINTMENTS.key,
      counts: { documents: 1, rows: 4, holders: 4, droppedContact: 0, unread: 1 },
    });
  });
});
