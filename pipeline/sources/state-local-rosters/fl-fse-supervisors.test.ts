import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_FSE_SUPERVISORS,
  FL_FSE_SUPERVISORS_URL,
  flFseSupervisorTitle,
  parseFlFseSupervisorsHtml,
  readFlFseSupervisors,
} from './fl-fse-supervisors.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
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

describe('Florida FSE supervisors of elections adapter', () => {
  it('maps county supervisor titles to the canonical Florida county template title', () => {
    expect(flFseSupervisorTitle('Alachua County', 'Supervisor of Elections')).toBe(
      'Alachua County Supervisor of Elections',
    );
    expect(flFseSupervisorTitle('Alachua County', 'Sheriff')).toBeNull();
    expect(flFseSupervisorTitle('Tampa', 'Supervisor of Elections')).toBeNull();
  });

  it('parses accordion paragraphs into supervisor rows with normalized https office pages', () => {
    const html = `
      <div class="accordion-content">
        <p><a href="http://www.votealachua.example.gov/">Alachua County</a>, Jordan K. Mercer</p>
        <p><a href="https://www.votecitrus.example.gov/">Citrus County</a>, Casey "Mo" Vance</p>
        <p><a href="https://www.votebaker.example.gov/">Baker County</a>, Vacant</p>
      </div>
    `;
    const parsed = parseFlFseSupervisorsHtml(
      html,
      { sourceUrl: FL_FSE_SUPERVISORS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.officePage,
        r.selection,
      ]),
    ).toEqual([
      [
        'Alachua County',
        'Supervisor of Elections',
        'Jordan K. Mercer',
        'https://www.votealachua.example.gov/',
        'elected',
      ],
      [
        'Citrus County',
        'Supervisor of Elections',
        'Casey "Mo" Vance',
        'https://www.votecitrus.example.gov/',
        'elected',
      ],
    ]);
    expect(parsed?.unread).toEqual(['Baker County | Vacant']);
  });

  it('fails closed when fewer than 67 counties are present', async () => {
    const html = `
      <div class="accordion-content">
        <p><a href="https://www.votealachua.example.gov/">Alachua County</a>, Jordan K. Mercer</p>
      </div>
    `;
    const ctx = mockContext({ [FL_FSE_SUPERVISORS_URL]: { status: 200, body: html } });
    expect(await readFlFseSupervisors(ctx)).toEqual({
      kind: 'format',
      directory: FL_FSE_SUPERVISORS.key,
      url: FL_FSE_SUPERVISORS_URL,
    });
  });
});
