import { describe, expect, it } from 'vitest';
import {
  NY_TOWN_HWYS_INDEX_URL,
  filterNyTownHwysByOfficialResults,
  parseNyTownHwysIndexHtml,
  parseNyTownHwysMemberHtml,
} from './ny-town-highways.ts';

describe('New York town highway superintendents association directory reader', () => {
  it('extracts A-Z letter pagination and individual profile links from index pages', () => {
    const html = `<!doctype html>
      <html><body>
        <div class="letters">
          <a href="/membership-directory/individual?letter=A">A</a>
          <a href="/membership-directory/individual?letter=B">B</a>
        </div>
        <ul class="members">
          <li><a href="/membership-directory/individual/member/1042">Avery Brook</a></li>
          <li><a href="/membership-directory/individual/member/1043">Jordan Lee</a></li>
          <li><a href="https://other.example.test/member/9999">Offsite Link</a></li>
        </ul>
      </body></html>`;

    const parsed = parseNyTownHwysIndexHtml(html, NY_TOWN_HWYS_INDEX_URL);
    expect(parsed.letterUrls).toEqual([
      'https://www.nystownhwys.org/membership-directory/individual?letter=A',
      'https://www.nystownhwys.org/membership-directory/individual?letter=B',
    ]);
    expect(parsed.memberLinks).toEqual([
      {
        url: 'https://www.nystownhwys.org/membership-directory/individual/member/1042',
        memberNumber: 1042,
        displayName: 'Avery Brook',
      },
      {
        url: 'https://www.nystownhwys.org/membership-directory/individual/member/1043',
        memberNumber: 1043,
        displayName: 'Jordan Lee',
      },
    ]);
  });

  it('keeps Town of X entries as association listings, strips PII, drops vendors/counties/villages, and guards duplicate town names', () => {
    const townHtml = `<!doctype html>
      <html><body>
        <h1 class="member-name">Morgan Vance</h1>
        <p>Town of Drybrook</p>
        <p>County: Tompkins</p>
        <p>Email: morgan.vance@example.test</p>
        <p>Phone: (607) 555-0192</p>
        <p>100 Example Road, Drybrook, NY 13053</p>
      </body></html>`;

    const ok = parseNyTownHwysMemberHtml(townHtml, {
      memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/1042',
      readOn: '2026-12-30',
      memberNumber: 1042,
    });
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.row.unit).toEqual({
        state: 'NY',
        name: 'Drybrook',
        kind: 'town',
        county: 'Tompkins',
      });
      expect(ok.row.officeTitle).toBe('Superintendent of Highways');
      expect(ok.row.holder?.full).toBe('Morgan Vance');
      expect(ok.row.quote).toContain('Listed by the association on 2026-12-30');
      expect(ok.row.quote).not.toContain('@');
      expect(ok.row.quote).not.toContain('555-0192');
      expect(ok.row.quote).not.toContain('Example Road');
    }

    const vendorHtml = `<html><body><h1>Casey Reed</h1><p>Apex Paving Equipment LLC</p></body></html>`;
    expect(
      parseNyTownHwysMemberHtml(vendorHtml, {
        memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/1043',
        readOn: '2026-12-30',
      }),
    ).toEqual({ kind: 'skip', reason: 'vendor' });

    const villageHtml = `<html><body><h1>Taylor Cole</h1><p>Village of Skaneateles</p></body></html>`;
    expect(
      parseNyTownHwysMemberHtml(villageHtml, {
        memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/1044',
        readOn: '2026-12-30',
      }),
    ).toEqual({ kind: 'skip', reason: 'vendor' });

    // Duplicate NY town name without county is skipped, but resolves when member number maps to county.
    const dupHtml = `<html><body><h1>Riley Parker</h1><p>Town of Chester</p></body></html>`;
    expect(
      parseNyTownHwysMemberHtml(dupHtml, {
        memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/2015',
        readOn: '2026-12-30',
        memberNumber: 2015,
      }),
    ).toEqual({ kind: 'skip', reason: 'ambiguous_town' });

    const disambiguated = parseNyTownHwysMemberHtml(dupHtml, {
      memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/2015',
      readOn: '2026-12-30',
      memberNumber: 2015,
      countyByMemberNumber: new Map([[2015, 'Warren']]),
    });
    expect(disambiguated.kind).toBe('ok');
    if (disambiguated.kind === 'ok') {
      expect(disambiguated.row.unit.county).toBe('Warren');
    }

    // Official 2025/2026 election results always take precedence over association listings.
    if (ok.kind === 'ok' && disambiguated.kind === 'ok') {
      const kept = filterNyTownHwysByOfficialResults(
        [ok.row, disambiguated.row],
        new Set(['tompkins|drybrook']),
      );
      expect(kept).toHaveLength(1);
      expect(kept[0]?.unit.name).toBe('Chester');
    }
  });

  it('follows /membership-directory/individual/letter/A..Z links and extracts county metadata from member pages', () => {
    const letterIndexHtml = `<!doctype html>
      <html><body>
        <nav class="alpha-nav">
          <a href="/membership-directory/individual/letter/A">A</a>
          <a href="/membership-directory/individual/letter/B">B</a>
          <a href="/membership-directory/individual/letter/Z">Z</a>
        </nav>
        <ul>
          <li><a href="/membership-directory/individual/member/3001">Avery Brooks</a></li>
        </ul>
      </body></html>`;
    const parsedIndex = parseNyTownHwysIndexHtml(letterIndexHtml, NY_TOWN_HWYS_INDEX_URL);
    expect(parsedIndex.letterUrls).toEqual([
      'https://www.nystownhwys.org/membership-directory/individual/letter/A',
      'https://www.nystownhwys.org/membership-directory/individual/letter/B',
      'https://www.nystownhwys.org/membership-directory/individual/letter/Z',
    ]);

    // Paired <dt>/<dd> county metadata resolves a duplicate town name without needing a static map.
    const dlMemberHtml = `<!doctype html>
      <html><body>
        <h1>Avery Brooks</h1>
        <dl>
          <dt>Municipality</dt><dd>Town of Chester</dd>
          <dt>County</dt><dd>Orange County</dd>
        </dl>
      </body></html>`;
    const fromDl = parseNyTownHwysMemberHtml(dlMemberHtml, {
      memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/3001',
      readOn: '2027-01-01',
      memberNumber: 3001,
    });
    expect(fromDl.kind).toBe('ok');
    if (fromDl.kind === 'ok') {
      expect(fromDl.row.unit).toEqual({
        state: 'NY',
        name: 'Chester',
        kind: 'town',
        county: 'Orange',
      });
    }

    // Standalone county line ("Albany County, NY") attaches county without tripping vendor/org exclusion.
    const standaloneCountyHtml = `<!doctype html>
      <html><body>
        <h1>Jordan Mercer</h1>
        <p>Town of Bethlehem</p>
        <p>Albany County, NY</p>
      </body></html>`;
    const fromStandalone = parseNyTownHwysMemberHtml(standaloneCountyHtml, {
      memberUrl: 'https://www.nystownhwys.org/membership-directory/individual/member/3002',
      readOn: '2027-01-01',
      memberNumber: 3002,
    });
    expect(fromStandalone.kind).toBe('ok');
    if (fromStandalone.kind === 'ok') {
      expect(fromStandalone.row.unit.county).toBe('Albany');
    }
  });
});
