import { describe, expect, it } from 'vitest';
import { matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import type { DirectoryUnitRef } from '../../stages/local/directory-match.ts';
import {
  AZ_MARICOPA_SCHOOL_BOARDS_URL,
  normalizeMaricopaSchoolName,
  parseAzMaricopaSchoolBoardsHtml,
} from './az-maricopa-school-boards.ts';

function districtCard(opts: {
  readonly type: string;
  readonly name: string;
  readonly sub: string;
  readonly boardHref: string;
  readonly agendaHref?: string;
  readonly siteHref: string;
}): string {
  return `
    <li class="gb-card" data-type="${opts.type}">
      <h3 class="gb-name">${opts.name}</h3>
      <p class="gb-sub">${opts.sub}</p>
      <div class="gb-actions">
        <a class="gb-btn primary" href="${opts.boardHref}">Governing Board</a>
        ${opts.agendaHref ? `<a class="gb-btn outline" href="${opts.agendaHref}">Agendas &amp; Minutes</a>` : ''}
      </div>
      <a class="gb-site" href="${opts.siteHref}">District website</a>
    </li>
  `;
}

describe('az-maricopa-school-boards', () => {
  it('parses district governing board pages and skips agenda vendor links', () => {
    const html = `
      <ul class="gb-grid">
        ${districtCard({
          type: 'hs',
          name: 'Agua Fria Union',
          sub: 'High School District No. 216',
          boardHref: 'https://www.aguafria.org/our-schools/governing-board',
          agendaHref: 'https://go.boarddocs.com/az/aguafria/Board.nsf/Public',
          siteHref: 'https://www.aguafria.org/',
        })}
        ${districtCard({
          type: 'elem',
          name: 'Buckeye',
          sub: 'Elementary School District No. 33',
          boardHref: 'https://www.besd33.org/our-district/governing-board',
          agendaHref: 'https://besd-33.community.highbond.com/Portal/',
          siteHref: 'https://www.besd33.org/',
        })}
        ${districtCard({
          type: 'hs',
          name: 'Buckeye Union',
          sub: 'High School District No. 201',
          boardHref: 'https://www.buhsd.org/page/governing-board',
          siteHref: 'https://www.buhsd.org/',
        })}
        ${districtCard({
          type: 'unif',
          name: 'Queen Creek',
          sub: 'Unified School District No. 95',
          boardHref: 'https://www.qcusd.org/Governing-Board',
          siteHref: 'https://www.qcusd.org/',
        })}
        ${districtCard({
          type: 'elem',
          name: 'Palo Verde',
          sub: 'Elementary School District No. 49',
          boardHref: 'https://www.pvesd.org/departments/governing-board',
          siteHref: 'http://paloverdeschools.org/',
        })}
        ${districtCard({
          type: 'cted',
          name: 'East Valley Institute of Technology',
          sub: 'Career & Technical Education District No. 401',
          boardHref: 'https://www.evit.edu/about-evit/governing-board',
          siteHref: 'https://www.evit.edu/',
        })}
        ${districtCard({
          type: 'cted',
          name: 'Western Maricopa Education Center (West-MEC)',
          sub: 'Career & Technical Education District No. 402',
          boardHref: 'https://www.west-mec.edu/about-us/governing-board',
          siteHref: 'https://www.west-mec.edu/',
        })}
      </ul>
    `;

    const parsed = parseAzMaricopaSchoolBoardsHtml(html, {
      sourceUrl: AZ_MARICOPA_SCHOOL_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite, r.bodyPage])).toEqual([
      [
        'Agua Fria Union High School District',
        'https://www.aguafria.org/',
        'https://www.aguafria.org/our-schools/governing-board',
      ],
      [
        'Buckeye Elementary School District',
        'https://www.besd33.org/',
        'https://www.besd33.org/our-district/governing-board',
      ],
      [
        'Buckeye Union High School District',
        'https://www.buhsd.org/',
        'https://www.buhsd.org/page/governing-board',
      ],
      [
        'East Valley Institute of Technology District',
        'https://www.evit.edu/',
        'https://www.evit.edu/about-evit/governing-board',
      ],
      [
        'Palo Verde Elementary School District',
        'https://www.pvesd.org/',
        'https://www.pvesd.org/departments/governing-board',
      ],
      [
        'Queen Creek Unified School District',
        'https://www.qcusd.org/',
        'https://www.qcusd.org/Governing-Board',
      ],
      [
        'Western Maricopa Education Center',
        'https://www.west-mec.edu/',
        'https://www.west-mec.edu/about-us/governing-board',
      ],
    ]);

    // Verify unambiguous matching against Census-style AZ school district names.
    const units: readonly DirectoryUnitRef[] = [
      {
        source_key: 'census:115660',
        kind: 'school_district',
        name: 'Agua Fria Union High School District',
      },
      { source_key: 'census:115664', kind: 'school_district', name: 'Buckeye Elementary District' },
      {
        source_key: 'census:115665',
        kind: 'school_district',
        name: 'Buckeye Union High School District',
      },
      {
        source_key: 'census:188128',
        kind: 'school_district',
        name: 'East Valley Institute of Technology District',
      },
      {
        source_key: 'census:115673',
        kind: 'school_district',
        name: 'Palo Verde Elementary District',
      },
      {
        source_key: 'census:115676',
        kind: 'school_district',
        name: 'Queen Creek Unified District',
      },
      {
        source_key: 'census:215044',
        kind: 'school_district',
        name: 'Western Maricopa Education Center',
      },
    ];
    for (const row of parsed?.rows ?? []) {
      const matched = matchDirectoryUnit(
        {
          unit_name: row.unit.name,
          unit_kind: row.unit.kind,
          county: row.unit.county,
        },
        units,
      );
      expect(matched, row.unit.name).not.toBeNull();
    }
  });

  it('drops forbidden vendor links while keeping an allowed district website fallback', () => {
    const html = `
      <ul class="gb-grid">
        ${districtCard({
          type: 'elem',
          name: 'Fixture',
          sub: 'Elementary School District No. 99',
          boardHref: 'https://go.boarddocs.com/az/fixture/Board.nsf/Public',
          siteHref: 'https://www.fixtureesd.org/',
        })}
      </ul>
    `;
    const parsed = parseAzMaricopaSchoolBoardsHtml(html, {
      sourceUrl: AZ_MARICOPA_SCHOOL_BOARDS_URL,
      readOn: '2026-12-26',
    });
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]?.bodyPage).toBeNull();
    expect(parsed?.rows[0]?.unitSite).toBe('https://www.fixtureesd.org/');
  });

  it('normalizes district names and returns null when no cards exist', () => {
    expect(normalizeMaricopaSchoolName('Mesa', 'Unified School District No. 4', 'unif')).toBe(
      'Mesa Unified School District',
    );
    expect(
      parseAzMaricopaSchoolBoardsHtml('<div>empty</div>', {
        sourceUrl: AZ_MARICOPA_SCHOOL_BOARDS_URL,
        readOn: '2026-12-26',
      }),
    ).toBeNull();
  });
});
