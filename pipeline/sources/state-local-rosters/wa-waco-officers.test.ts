import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WA_WACO_DIRECTORY_URL,
  WA_WACO_OFFICERS,
  parseWaWacoOfficersHtml,
  readWaWacoOfficers,
  waWacoOfficerTitle,
} from './wa-waco-officers.ts';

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
          cacheKey: 'mock:wa-waco',
          contentType: 'text/html',
        }),
    },
  } as unknown as RunContext;
}

describe('Washington WACO county officers adapter', () => {
  it('maps county officer roles to canonical Washington county template titles', () => {
    expect(waWacoOfficerTitle('Douglas County', 'Treasurer')).toBe('Douglas County Treasurer');
    expect(waWacoOfficerTitle('King County', 'Prosecuting Attorney')).toBe(
      'King County Prosecuting Attorney',
    );
    expect(waWacoOfficerTitle('Pierce County', 'Assessor-Treasurer')).toBe(
      'Pierce County Assessor-Treasurer',
    );
    expect(waWacoOfficerTitle('Unknown County', 'Treasurer')).toBeNull();
    expect(waWacoOfficerTitle('Douglas County', 'Executive Director')).toBeNull();
  });

  it('parses county officer cards, strips credentials and contact fields, and skips statewide-only rows', () => {
    const html = `
      <ul>
        <li class="list-group-item">
          <a href="/m/directory/employee?eid=1">Jordan Mercer</a>
          <div class="d-sm-block">Treasurer</div>
          <ul class="departments">
            <li><a href="/m/directory/department?did=62">County Treasurers</a></li>
          </ul>
          <div class="staff-contact">509-555-0101 mercer@example.gov</div>
        </li>
        <li class="list-group-item">
          <a href="/m/directory/employee?eid=2">Jordan Mercer</a>
          <div class="d-sm-block">Treasurer</div>
          <ul class="departments">
            <li><a href="/m/directory/department?did=62">County Treasurers</a></li>
            <li><a href="/m/directory/department?did=71">Douglas County</a></li>
          </ul>
          <div class="staff-contact">509-555-0101 mercer@example.gov</div>
        </li>
        <li class="list-group-item">
          <a href="/m/directory/employee?eid=3">Taylor Brooks, D-ABMDI</a>
          <div class="d-sm-block">Coroner</div>
          <ul class="departments">
            <li><a href="/m/directory/department?did=65">Benton County</a></li>
          </ul>
        </li>
        <li class="list-group-item">
          <a href="/m/directory/employee?eid=4">Vacant TBA</a>
          <div class="d-sm-block">Treasurer</div>
          <ul class="departments">
            <li><a href="/m/directory/department?did=75">Grant County</a></li>
          </ul>
        </li>
      </ul>
    `;
    const parsed = parseWaWacoOfficersHtml(
      html,
      { sourceUrl: WA_WACO_DIRECTORY_URL, readOn: '2026-12-23' },
      null,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedContact).toBe(0);
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Benton County', 'Coroner', 'Taylor Brooks', 'elected'],
      ['Douglas County', 'Treasurer', 'Jordan Mercer', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Grant County | Treasurer | Vacant TBA']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('@');
    }
  });

  it('fails closed when fewer than minimum expected rows are returned', async () => {
    const html = `<li class="list-group-item"><a href="/m/directory/employee?eid=1">Jordan Mercer</a><div class="d-sm-block">Treasurer</div><ul class="departments"><li><a>Adams County</a></li></ul></li>`;
    const res = await readWaWacoOfficers(mockContext(html));
    expect(res).toEqual({
      kind: 'format',
      directory: WA_WACO_OFFICERS.key,
      url: WA_WACO_DIRECTORY_URL,
    });
  });
});
