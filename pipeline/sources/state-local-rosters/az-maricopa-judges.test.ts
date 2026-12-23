import { describe, expect, it } from 'vitest';
import { AZ_MARICOPA_JUDGES_URL, parseAzMaricopaJudgesHtml } from './az-maricopa-judges.ts';

describe('az-maricopa-judges', () => {
  it('retains strictly Superior Court Judge entries and excludes Commissioners and Special Masters', () => {
    const html = `
      <div>
        <p class="jo"><strong><a href="/bio?1">BENNETT, Avery</a></strong> Superior Court Judge</p>
        <p class="jo"><strong><a href="/bio?2">HARPER, Jordan</a></strong> Court Commissioner</p>
        <p class="jo"><strong><a href="/bio?3">ELLIS, Morgan</a></strong> Night Court Commissioner</p>
        <p class="jo"><strong><a href="/bio?4">VANCE, Robin</a></strong> Special Water Master</p>
        <p class="jo"><strong><a href="/bio?5">MERCER, Casey</a></strong> Superior Court Judge</p>
      </div>
    `;
    const result = parseAzMaricopaJudgesHtml(html, {
      sourceUrl: AZ_MARICOPA_JUDGES_URL,
      readOn: '2026-12-22',
    });
    expect(result?.rows).toHaveLength(2);
    expect(result?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Maricopa County', 'Judge of the Superior Court, Maricopa County', 'Avery Bennett'],
      ['Maricopa County', 'Judge of the Superior Court, Maricopa County', 'Casey Mercer'],
    ]);
  });

  it('returns null when no p.jo entries exist', () => {
    expect(
      parseAzMaricopaJudgesHtml('<div>empty</div>', {
        sourceUrl: AZ_MARICOPA_JUDGES_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
