import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NM_COUNTIES_COMMISSIONERS,
  NM_COUNTIES_COMMISSIONERS_URL,
  normalizeNmCounty,
  parseNmCommissionerRole,
  parseNmCountiesCommissionersPage,
  readNmCountiesCommissioners,
} from './nm-counties-commissioners.ts';

function mockContext(responses: Readonly<Record<string, string>>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const body = responses[req.url];
        if (body === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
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

describe('nm-counties-commissioners', () => {
  it('normalizes New Mexico county names and extracts district seat labels and chair roles', () => {
    expect(normalizeNmCounty('Dona Ana County')).toBe('Doña Ana County');
    expect(normalizeNmCounty('DeBaca County')).toBe('De Baca County');
    expect(normalizeNmCounty('NMAC')).toBeNull();
    expect(parseNmCommissionerRole('Commissioner - District 4')).toEqual({
      seat: 'District 4',
      role: null,
    });
    expect(parseNmCommissionerRole('Commissioner - District 2, Chair')).toEqual({
      seat: 'District 2',
      role: 'Chair',
    });
    expect(parseNmCommissionerRole('County Manager')).toBeNull();
  });

  it('parses paginated commissioner cards while stripping phones and emails', async () => {
    const page1 = `
      <div class="pagination">
        <div class="nav-previous"><a href="https://www.nmcounties.org/member-directory/?_sft_directory_position=commissioner&amp;sf_paged=2">&gt;</a></div>
      </div>
      <div class="directory-block">
        <h3>Morgan Ellis</h3>
        <p>Commissioner - District 4<br />
          <a href="tel:505-555-0100" class="phone">505-555-0100</a><br />
          <a href="mailto:mellis@example.gov">Email Morgan Ellis</a><br />
          <span class="type">Santa Fe County</span>
          <span class="type">Commissioner</span>
        </p>
      </div>
    `;
    const page2 = `
      <div class="directory-block">
        <h3>Avery Brooks</h3>
        <p>Councilor - Vice Chair<br />
          <a href="tel:505-555-0199" class="phone">505-555-0199</a><br />
          <span class="type">Los Alamos County</span>
          <span class="type">Commissioner</span>
        </p>
      </div>
    `;

    const p1 = parseNmCountiesCommissionersPage(page1, {
      sourceUrl: NM_COUNTIES_COMMISSIONERS_URL,
      readOn: '2026-12-23',
    });
    expect(p1?.droppedContact).toBe(0);
    expect(p1?.nextUrl).toBe(`${NM_COUNTIES_COMMISSIONERS_URL}&sf_paged=2`);

    const ctx = mockContext({
      [NM_COUNTIES_COMMISSIONERS_URL]: page1,
      [`${NM_COUNTIES_COMMISSIONERS_URL}&sf_paged=2`]: page2,
    });
    const res = await readNmCountiesCommissioners(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(NM_COUNTIES_COMMISSIONERS.key);
      expect(res.counts.documents).toBe(2);
      expect(res.counts.droppedContact).toBe(0);
      expect(
        res.rows.map((r) => [r.unit.name, r.bodyName, r.seat, r.role, r.holder?.full]),
      ).toEqual([
        ['Santa Fe County', 'Board of County Commissioners', 'District 4', null, 'Morgan Ellis'],
        ['Los Alamos County', 'County Council', null, 'Vice Chair', 'Avery Brooks'],
      ]);
    }
  });
});
