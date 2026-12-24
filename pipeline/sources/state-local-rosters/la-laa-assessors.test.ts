import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  LA_LAA_ASSESSORS,
  LA_LAA_ASSESSORS_URL,
  laLaaAssessorTitle,
  parseLaLaaAssessorsHtml,
  readLaLaaAssessors,
} from './la-laa-assessors.ts';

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
          cacheKey: 'mock:la-laa',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Louisiana LAA parish assessors adapter', () => {
  it('maps parish assessor rows to canonical Louisiana template titles', () => {
    expect(laLaaAssessorTitle('Acadia Parish', 'Assessor')).toBe('Acadia Parish Assessor');
    expect(laLaaAssessorTitle('Acadia Parish', 'Sheriff')).toBeNull();
    expect(laLaaAssessorTitle('Acadia County', 'Assessor')).toBeNull();
  });

  it('parses parish blocks, normalizes nicknames and DeSoto, and discards contact lines and deputies', () => {
    const html = `
      <div class="et_pb_text_inner">
        <h3>Acadia Parish</h3>
        <h4>Jordan J. ''Jordy'' Mercer - Assessor</h4>
        <p>500 Court Circle, Crowley, LA 70527</p>
        <p>Phone: 337-555-0100 | Email: mercer@example.gov</p>
        <p>Casey Quinn - Chief Deputy</p>
      </div>
      <div class="et_pb_text_inner">
        <h3>DeSoto</h3>
        <h4>Taylor Brooks, CLA - Assessor</h4>
      </div>
    `;
    const parsed = parseLaLaaAssessorsHtml(
      html,
      { sourceUrl: LA_LAA_ASSESSORS_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Acadia Parish', 'Assessor', 'Jordan J. "Jordy" Mercer'],
      ['De Soto Parish', 'Assessor', 'Taylor Brooks'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Court Circle');
    }
  });

  it('fails closed when fewer than minimum expected parishes are returned', async () => {
    const html = `<div><h3>Acadia Parish</h3><h4>Jordan Mercer - Assessor</h4></div>`;
    const res = await readLaLaaAssessors(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: LA_LAA_ASSESSORS.key,
      url: LA_LAA_ASSESSORS_URL,
    });
  });
});
