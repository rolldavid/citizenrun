import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NE_DOR_ASSESSORS,
  NE_DOR_ASSESSORS_URL,
  neDorAssessorTitle,
  normalizeNeCountySite,
  parseNeDorAssessorsHtml,
  readNeDorAssessors,
} from './ne-dor-assessors.ts';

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

describe('Nebraska DOR county assessors adapter', () => {
  it('maps county assessor titles and unwraps SafeLinks county URLs', () => {
    expect(neDorAssessorTitle('Adams County', 'Assessor')).toBe('Adams County Assessor');
    expect(neDorAssessorTitle('Box Butte County', 'Assessor')).toBe('Box Butte County Assessor');
    expect(neDorAssessorTitle('Adams County', 'Treasurer')).toBeNull();

    expect(
      normalizeNeCountySite(
        'https://gcc02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fcassne.org%2Fassessor&data=abc',
        'cassne.org/assessor',
      ),
    ).toBe('https://cassne.org/');
    expect(
      normalizeNeCountySite('https://adams.nebraskaassessors.com/', 'adams.nebraskaassessors.com'),
    ).toBeNull();
  });

  it('parses county cards for sitting assessors and websites while dropping addresses and phones', () => {
    const html = `
      <html><body>
        <div class="card" id="adams">
          <h2 class="card-header">Adams County Assessor</h2>
          <div class="card-body">
            <p>Jordan K. Mercer<br>300 Main St<br>Room 204<br>Hastings, NE 68901<br>402-555-0100</p>
            <p><a href="http://www.adamscounty.org/county-assessor">www.adamscounty.org/county-assessor</a></p>
            <hr>
            <p><strong>Parcel Search:</strong> <a href="https://adams.nebraskaassessors.com/">adams.nebraskaassessors.com</a></p>
          </div>
        </div>
        <div class="card" id="cass">
          <h2 class="card-header">Cass County Assessor</h2>
          <div class="card-body">
            <p>Casey R. Vance<br>100 Oak Ave<br>Plattsmouth, NE 68048<br>402-555-0101</p>
            <p><a href="https://gcc02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fwww.cassne.org%2Fassessor">www.cassne.org/assessor</a></p>
          </div>
        </div>
        <div class="card" id="dodge">
          <h2 class="card-header">Dodge County Assessor</h2>
          <div class="card-body">
            <p>Vacant<br>400 Court St<br>402-555-0102</p>
            <p><a href="https://dodgecounty.nebraska.gov/assessor">dodgecounty.nebraska.gov</a></p>
          </div>
        </div>
      </body></html>
    `;

    const parsed = parseNeDorAssessorsHtml(
      html,
      { sourceUrl: NE_DOR_ASSESSORS_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full ?? null, r.unitSite]),
    ).toEqual([
      ['Adams County', null, null, 'https://www.adamscounty.org/'],
      ['Adams County', 'Assessor', 'Jordan K. Mercer', null],
      ['Cass County', null, null, 'https://www.cassne.org/'],
      ['Cass County', 'Assessor', 'Casey R. Vance', null],
      ['Dodge County', null, null, 'https://dodgecounty.nebraska.gov/'],
    ]);
    expect(parsed?.unread).toEqual(['Dodge County | Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Main St');
    }
  });

  it('fails closed when the page does not contain all 93 counties', async () => {
    const html = `
      <div class="card" id="adams">
        <h2 class="card-header">Adams County Assessor</h2>
        <div class="card-body"><p>Jordan K. Mercer</p></div>
      </div>
    `;
    const ctx = mockContext({ [NE_DOR_ASSESSORS_URL]: { status: 200, body: html } });
    expect(await readNeDorAssessors(ctx)).toEqual({
      kind: 'format',
      directory: NE_DOR_ASSESSORS.key,
      url: NE_DOR_ASSESSORS_URL,
    });
  });
});
