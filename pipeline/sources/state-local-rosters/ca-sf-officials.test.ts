import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CA_SF_OFFICIALS,
  SF_ASSESSOR_URL,
  SF_BOARD_URL,
  SF_MAYOR_URL,
  parseSfOfficialsPages,
  readSfOfficials,
} from './ca-sf-officials.ts';

const DAY = '2026-12-22';

function nextHtml(payload: unknown): string {
  return `<!doctype html><html><head><title>SF.gov</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script></body></html>`;
}

function boardPayload(
  profiles: Array<{ title: string; district: string; role?: string; live?: boolean }>,
): unknown {
  return {
    props: {
      pageProps: {
        page: {
          title: 'Board of Supervisors',
          people: [
            {
              value: {
                title: 'Board of Supervisors',
                profiles: profiles.map((p) => ({
                  value: {
                    role: p.role ?? 'Supervisor',
                    profile_page: {
                      title: p.title,
                      live: p.live ?? true,
                      primary_job_title_line_2: p.district,
                      primary_agency: { title: 'Board of Supervisors' },
                    },
                  },
                })),
              },
            },
          ],
        },
      },
    },
  };
}

function officerPayload(name: string): unknown {
  return {
    props: {
      pageProps: {
        page: {
          people: [
            {
              value: {
                profiles: [
                  {
                    value: {
                      role: '',
                      profile_page: { title: name, live: true },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  };
}

describe('San Francisco SF.gov officials adapter', () => {
  it('parses sitting Supervisors, Mayor, and Assessor-Recorder while skipping non-live or vacant entries', () => {
    const result = parseSfOfficialsPages(
      {
        boardHtml: nextHtml(
          boardPayload([
            { title: 'Claire Bennett', district: 'District 1' },
            { title: 'Marcus Delgado', district: 'District 2', role: 'President of the Board' },
            { title: 'Vacant Seat', district: 'District 3' },
            { title: 'Former Official', district: 'District 4', live: false },
          ]),
        ),
        mayorHtml: nextHtml(officerPayload('Elena Alvarez')),
        assessorHtml: nextHtml(officerPayload('David Park')),
      },
      DAY,
    );
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(4);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        office: r.officeTitle,
        body: r.bodyName,
        seat: r.seat,
        role: r.role,
        holder: r.holder?.full,
      })),
    ).toEqual([
      {
        unit: 'San Francisco city',
        office: 'Supervisor',
        body: 'Board of Supervisors',
        seat: 'District 1',
        role: null,
        holder: 'Claire Bennett',
      },
      {
        unit: 'San Francisco city',
        office: 'Supervisor',
        body: 'Board of Supervisors',
        seat: 'District 2',
        role: 'President of the Board',
        holder: 'Marcus Delgado',
      },
      {
        unit: 'San Francisco city',
        office: 'Mayor',
        body: null,
        seat: null,
        role: null,
        holder: 'Elena Alvarez',
      },
      {
        unit: 'San Francisco city',
        office: 'Assessor-Recorder',
        body: null,
        seat: null,
        role: null,
        holder: 'David Park',
      },
    ]);
  });

  it('rejects duplicate districts in the Board payload', () => {
    const result = parseSfOfficialsPages(
      {
        boardHtml: nextHtml(
          boardPayload([
            { title: 'Claire Bennett', district: 'District 1' },
            { title: 'Marcus Delgado', district: 'District 1' },
          ]),
        ),
      },
      DAY,
    );
    expect(result.kind).toBe('format');
  });

  it('fetches Board, Mayor, and Assessor pages cleanly', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [SF_BOARD_URL]: {
        body: nextHtml(boardPayload([{ title: 'Claire Bennett', district: 'District 1' }])),
        contentType: 'text/html; charset=utf-8',
      },
      [SF_MAYOR_URL]: {
        body: nextHtml(officerPayload('Elena Alvarez')),
        contentType: 'text/html; charset=utf-8',
      },
      [SF_ASSESSOR_URL]: {
        body: nextHtml(officerPayload('David Park')),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readSfOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(CA_SF_OFFICIALS.key);
    expect(result.rows).toHaveLength(3);
  });
});
