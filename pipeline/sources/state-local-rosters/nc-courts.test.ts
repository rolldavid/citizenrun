import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_COURTS_JUDGES,
  ncJudicialDirectoryUrl,
  parseNcJudicialDirectoryPage,
  readNcCourtsJudges,
} from './nc-courts.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-27',
    now: new Date('2026-12-27T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

function personCard(family: string, given: string, jobTitle: string, phone?: string): string {
  const tel = phone ? `<a itemprop="telephone" href="tel:${phone}">${phone}</a>` : '';
  return `
    <article class="list__item" itemscope="" itemtype="http://schema.org/Person">
      <h3 class="list__title">
        <a itemprop="url" href="/judicial-directory/${given.toLowerCase()}-${family.toLowerCase()}">
          <span itemprop="familyName">${family}</span>,
          <span itemprop="givenName">${given}</span>
        </a>
      </h3>
      <div class="meta">
        <div itemprop="jobTitle">${jobTitle}</div>
        <div itemprop="worksFor">North Carolina Courts</div>
      </div>
      ${tel}
    </article>
  `;
}

describe('North Carolina Judicial Branch directory adapter', () => {
  it('builds paginated statewide and district-filtered directory URLs', () => {
    expect(ncJudicialDirectoryUrl('district', 0)).toBe(
      'https://www.nccourts.gov/judicial-directory?contains=judge&field_judicial_group_target_id=555&field_county_target_id=All&field_district_target_id=All&page=0',
    );
    expect(ncJudicialDirectoryUrl('superior', 2)).toBe(
      'https://www.nccourts.gov/judicial-directory?contains=judge&field_judicial_group_target_id=560&field_county_target_id=All&field_district_target_id=All&page=2',
    );
    expect(ncJudicialDirectoryUrl('district', 0, '57')).toBe(
      'https://www.nccourts.gov/judicial-directory?contains=judge&field_judicial_group_target_id=555&field_county_target_id=All&field_district_target_id=57&page=0',
    );
  });

  it('parses elected District and Superior Court judges, excludes Special and Business Court judges, and omits phone numbers', () => {
    const distHtml = `
      <div class="list__items">
        ${personCard('Adams', 'Frederick', 'Judge District Court', '(336) 779-6608')}
        ${personCard('Southern', 'William', 'Chief Judge District Court', '(336) 386-3712')}
      </div>
      <a rel="next" href="?page=1">Next</a>
    `;
    const dist = parseNcJudicialDirectoryPage(distHtml, 'district', {
      sourceUrl: ncJudicialDirectoryUrl('district', 0),
      readOn: '2026-12-27',
    });
    expect(dist).not.toBeNull();
    expect(dist?.hasNextPage).toBe(true);
    expect(dist?.itemCount).toBe(2);
    expect(dist?.rows.map((r) => [r.holder?.full, r.role, r.officeTitle])).toEqual([
      ['Frederick Adams', 'Judge District Court', 'North Carolina District Court Judge'],
      ['William Southern', 'Chief Judge District Court', 'North Carolina District Court Judge'],
    ]);
    for (const row of dist?.rows ?? []) {
      expect(row.quote).not.toMatch(/336|779|386/u);
    }

    const supHtml = `
      <div class="list__items">
        ${personCard('Adkins', 'Michael', 'Senior Resident Superior Court Judge', '(704) 797-3012')}
        ${personCard('Bedford', 'Jennifer', 'Superior Court Judge')}
        ${personCard('Armstrong', 'Marcia', 'Special Judge')}
        ${personCard('Bledsoe', 'Louis', 'Special Superior Court Judge for Complex Business Cases')}
      </div>
    `;
    const sup = parseNcJudicialDirectoryPage(supHtml, 'superior', {
      sourceUrl: ncJudicialDirectoryUrl('superior', 0),
      readOn: '2026-12-27',
    });
    expect(sup?.itemCount).toBe(4);
    expect(sup?.rows.map((r) => [r.holder?.full, r.role, r.officeTitle])).toEqual([
      [
        'Michael Adkins',
        'Senior Resident Superior Court Judge',
        'North Carolina Superior Court Judge',
      ],
      ['Jennifer Bedford', 'Superior Court Judge', 'North Carolina Superior Court Judge'],
    ]);
  });

  it('paginates both divisions, enforces the minimum judge alarm, and reports 403 refusal', async () => {
    const refused = await readNcCourtsJudges(
      mockContext({ [ncJudicialDirectoryUrl('district', 0)]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NC_COURTS_JUDGES.key,
      url: ncJudicialDirectoryUrl('district', 0),
      status: 403,
    });

    // Under the default 250-judge floor, a tiny directory fails closed as format.
    const tinyCtx = mockContext({
      [ncJudicialDirectoryUrl('district', 0)]: {
        status: 200,
        body: personCard('Adams', 'Frederick', 'Judge District Court'),
      },
      [ncJudicialDirectoryUrl('superior', 0)]: {
        status: 200,
        body: personCard('Adkins', 'Michael', 'Superior Court Judge'),
      },
    });
    const tooFew = await readNcCourtsJudges(tinyCtx);
    expect(tooFew).toEqual({
      kind: 'format',
      directory: NC_COURTS_JUDGES.key,
      url: ncJudicialDirectoryUrl('district', 0),
    });

    // With 260 distinct judges across 20 District pages + 6 Superior pages (10/page), succeeds cleanly.
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const alphaName = (prefix: string, index: number): string => {
      const a = letters[Math.floor(index / 26) % 26] ?? 'A';
      const b = letters[index % 26] ?? 'A';
      return `${prefix}${a.toLowerCase()}${b.toLowerCase()}`;
    };
    const responses: Record<string, { status: number; body: string }> = {};
    for (let page = 0; page < 20; page += 1) {
      const cards = Array.from({ length: 10 }, (_, idx) => {
        const n = page * 10 + idx;
        return personCard(alphaName('Mercer', n), alphaName('Alex', n), 'Judge District Court');
      }).join('');
      const next = page < 19 ? `<a rel="next" href="?page=${String(page + 1)}">Next</a>` : '';
      responses[ncJudicialDirectoryUrl('district', page)] = { status: 200, body: cards + next };
    }
    responses[ncJudicialDirectoryUrl('district', 20)] = { status: 200, body: '' };
    for (let page = 0; page < 6; page += 1) {
      const cards = Array.from({ length: 10 }, (_, idx) => {
        const n = page * 10 + idx;
        return personCard(alphaName('Vance', n), alphaName('Jordan', n), 'Superior Court Judge');
      }).join('');
      const next = page < 5 ? `<a rel="next" href="?page=${String(page + 1)}">Next</a>` : '';
      responses[ncJudicialDirectoryUrl('superior', page)] = { status: 200, body: cards + next };
    }
    responses[ncJudicialDirectoryUrl('superior', 6)] = { status: 200, body: '' };

    const ok = await readNcCourtsJudges(mockContext(responses));
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(260);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
