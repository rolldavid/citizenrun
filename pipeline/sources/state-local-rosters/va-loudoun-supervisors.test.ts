import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  VA_LOUDOUN_SUPERVISORS,
  VA_LOUDOUN_SUPERVISORS_URL,
  parseVaLoudounSupervisorsHtml,
  readVaLoudounSupervisors,
} from './va-loudoun-supervisors.ts';

function mockContext(body: string): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: () => Promise.resolve(bytes) },
    fetcher: {
      fetch: (req: { url: string }) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: 'mock:va-loudoun',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Loudoun County Virginia Board of Supervisors adapter', () => {
  it('parses Chair At-Large and named election district cards cleanly', () => {
    const html = `
      <div class="fr-view">
        <p><strong><a href="/chair">Jordan J. Mercer</a></strong><br><strong>Chair At-Large</strong></p>
        <p><strong><a href="/ashburn">Taylor R. Brooks</a></strong><br><strong>Vice Chair</strong><br><strong>Ashburn District</strong></p>
        <p><strong><a href="/algonkian">Casey E. Quinn</a></strong><br><strong>Algonkian District</strong></p>
      </div>
    `;
    const parsed = parseVaLoudounSupervisorsHtml(
      html,
      { sourceUrl: VA_LOUDOUN_SUPERVISORS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.role])).toEqual([
      ['Loudoun County', 'Algonkian District', 'Casey E. Quinn', null],
      ['Loudoun County', 'Ashburn District', 'Taylor R. Brooks', 'Vice Chair'],
      ['Loudoun County', 'At Large', 'Jordan J. Mercer', 'Chair'],
    ]);
  });

  it('fails closed when fewer than minimum expected seats are returned', async () => {
    const html = `<div class="fr-view"><p><strong><a href="/chair">Jordan Mercer</a></strong><br>Chair At-Large</p></div>`;
    const res = await readVaLoudounSupervisors(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: VA_LOUDOUN_SUPERVISORS.key,
      url: VA_LOUDOUN_SUPERVISORS_URL,
    });
  });
});
