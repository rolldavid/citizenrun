import { describe, expect, it } from 'vitest';
import {
  CO_SPECIAL_DISTRICT_BOARD_READERS,
  CO_SPECIAL_DISTRICT_BOARD_SOURCES,
  CO_SPECIAL_DISTRICT_CONFIGS,
  SOURCE_IDS,
  parseCoSpecialDistrictBoardHtml,
  parseTermLabel,
} from './co-special-district-boards.ts';
import type { CoSpecialDistrictId } from './co-special-district-boards.ts';

function cfgOf(id: CoSpecialDistrictId) {
  const found = CO_SPECIAL_DISTRICT_CONFIGS.find((c) => c.key === id);
  if (found === undefined) throw new Error(`missing config ${id}`);
  return found;
}

const SOURCE = { sourceUrl: 'https://www.southmetro.org/board-of-directors', readOn: '2026-12-23' };

const SOUTH_METRO_HTML = `<!doctype html><html><body>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Jim Albee</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Chair - District 3 / Pension Board of Trustees - Chair<br><strong>Term:</strong> 2027</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Renee Anderson</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Vice Chair - District 5 / Pension Board of Trustees - Director<br><strong>Term:</strong> 2027</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Bill Shriver</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Treasurer - District 7 / Pension Board of Trustees - Treasurer<br><strong>Term:</strong> 2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Sue Roche</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Secretary - District 1 / Pension Board of Trustees - Director<br><strong>Term:</strong> 2027</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Kevin Leung</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Director - District 6 / Pension Board of Trustees - Secretary<br><strong>Term:</strong> 2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Rich Sokol</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Director - District 2 / Pension Board of Trustees - Director<br><strong>Term:</strong> 2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Phil McCart</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Board Director - District 4 / Pension Board of Trustees - Director<br><strong>Term:</strong> 2027</p></a></article>
</body></html>`;

const PARKER_WATER_HTML = `<!doctype html><html><body>
  <h3 class="subhead2">Merlin Klotz - President (Term 2023-2027)</h3>
  <h3 class="subhead2">Bill Wasserman - Vice President (Term 2023-2027)</h3>
  <h3 class="subhead2">Don Langley - Treasurer (Term 2025-2029)</h3>
  <h3 class="subhead2">Brooke Booth - Secretary (Term 2025-2029)</h3>
  <h3 class="subhead2">Robert Kennah - Director-At-Large (Term 2023-2027)</h3>
  <h3>Loading</h3>
</body></html>`;

const NORTH_WELD_HTML = `<!doctype html><html><body>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Eric Reckentine</span></h3></header>
    <p class="teaser"><strong>Position:</strong> District Manager</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Tad Stout</span></h3></header>
    <p class="teaser"><strong>Position:</strong> President</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>J.G. Milne</span></h3></header>
    <p class="teaser"><strong>Position:</strong> VP/Secretary</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Nels Nelson</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Treasurer</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Matthew Pettinger</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Assistant Secretary</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Ann Hennen</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Assistant Secretary</p></a></article>
</body></html>`;

const ASPEN_FIRE_HTML = `<!doctype html><html><body>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Dave (Wabs) Walbert</span></h3></header>
    <p class="teaser"><strong>Position:</strong> President<br><strong>Term:</strong> 2025-2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Charles Cunniffe</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Vice President<br><strong>Term:</strong> 2023-2027</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Parker Lathrop</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Treasurer<br><strong>Term:</strong> 2025-2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Emily Taylor</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Secretary<br><strong>Term:</strong> 2025-2029</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Jennifer Goldfarb</span></h3></header>
    <p class="teaser"><strong>Position:</strong> Appointed member<br><strong>Term:</strong> 2025-2027</p></a></article>
</body></html>`;

const LITTLE_THOMPSON_HTML = `<!doctype html><html><body>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Jim Walker - Ward 1</span></h3></header><p class="teaser"><strong>Position:</strong> Board Director<br><strong>Term:</strong> 2025 - 2029 (4-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Ed Martens - Ward 2</span></h3></header><p class="teaser"><strong>Position:</strong> Board Director<br><strong>Term:</strong> 2025 - 2029 (4-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Bill Szmyd - Ward 3</span></h3></header><p class="teaser"><strong>Position:</strong> Board Vice-President<br><strong>Term:</strong> 2025 - 2029 (4-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Emily McMurtrey - Ward 4</span></h3></header><p class="teaser"><strong>Position:</strong> Board President<br><strong>Term:</strong> 2023 - 2027 (4-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Garret Maurer - Ward 5</span></h3></header><p class="teaser"><strong>Position:</strong> Board Director<br><strong>Term:</strong> 2025 - 2027 (2-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Ryan Heiland - Ward 6</span></h3></header><p class="teaser"><strong>Position:</strong> Board Director<br><strong>Term:</strong> 2023 - 2027 (4-year term)</p></a></article>
  <article class="poc-instance poc-type-profile"><a class="inner"><header><h3><span>Larry Brandt - Ward 7</span></h3></header><p class="teaser"><strong>Position:</strong> Board Treasurer<br><strong>Term:</strong> 2025 - 2029 (4-year term)</p></a></article>
</body></html>`;

const BRIGHTON_FIRE_HTML = `<!doctype html><html><body><table>
  <tr class="pp-table-row"><th>JEFF JACOBUCCI</th><th>PRESIDENT</th><th>SERVING SINCE 2020</th></tr>
  <tr class="pp-table-row"><th>FRANK SERAFINI</th><th>VICE-PRESIDENT</th><th>SERVING SINCE 2020</th></tr>
  <tr class="pp-table-row"><th>BRIAN ENGLE</th><th>TREASURER</th><th>SERVING SINCE 2023</th></tr>
  <tr class="pp-table-row"><th>ARLIN RIGGI</th><th>SECRETARY</th><th>SERVING SINCE 2025</th></tr>
  <tr class="pp-table-row"><th>SCOTT BELLOMY</th><th>ASSISTANT SECRETARY</th><th>SERVING SINCE 2025</th></tr>
</table></body></html>`;

const EAGLE_RIVER_HTML = `<!doctype html><html><body>
  <h3 class="wp-block-heading">John Halloran <br>Chairman</h3>
  <h3 class="wp-block-heading">Dan Godec- Treasurer, Assistant Chairman, and Assistant Secretary</h3>
  <h3 class="wp-block-heading">David Hyde <br>Assistant Treasurer</h3>
  <h3 class="wp-block-heading">Bill Simmons <br>Secretary</h3>
  <h3 class="wp-block-heading">Lynn Feiger <br>Director</h3>
</body></html>`;

const ECCV_WATER_HTML = `<!doctype html><html><body>
  <p><strong>Director Title Term</strong></p>
  <p>Mrs. Monica Holland Chair May 2029</p>
  <p>Mr. E. Peter Elzi, Jr. Vice Chair May 2029</p>
  <p>Mr. Martin Hill, Jr. Treasurer May 2029</p>
  <p>Mr. O. Karl Kasch Secretary May 2027</p>
  <p>Mr. Mark Vagnerini Assistant Secretary May 2027</p>
  <p><strong>District Manager</strong></p>
  <p>David J. Kaunisto</p>
</body></html>`;

const FCLWD_WATER_HTML = `<!doctype html><html><body>
  <div class="board-menebers-mob"><h2>William Dieterich</h2><p>Chairman of the Board of Directors</p><p>Term Expires in May 2027</p></div>
  <div class="board-menebers-mob"><h2>Peter O'Neill</h2><p>Vice-Chairman of the Board of Directors</p><p>Term Expires in May 2029</p></div>
  <div class="board-menebers-mob"><h2>Denis Symes</h2><p>Treasurer of the Board of Directors</p><p>Term Expires in May 2027</p></div>
  <div class="board-menebers-mob"><h2>James Borland</h2><p>Director</p><p>Term Expires in May 2029</p></div>
  <div class="board-menebers-mob"><h2>Craig Medina</h2><p>Director</p><p>Term Expires in May 2029</p></div>
</body></html>`;

const GRAND_RIVER_HTML = `<!doctype html><html><body>
  <h2>GRHD Board of Directors</h2>
  <div class="elementor-inner-column"><p><strong>Todd Ellis</strong></p><p>President</p></div>
  <div class="elementor-inner-column"><p><strong>Ansley Dennis</strong></p><p>Vice President</p></div>
  <div class="elementor-inner-column"><p><strong>Dr. Bob Derkash</strong></p><p>Secretary/Treasurer</p></div>
  <div class="elementor-inner-column"><p><strong>Kevin Whelan</strong></p></div>
  <div class="elementor-inner-column"><p><strong>Lynn Shore</strong></p></div>
  <div class="elementor-inner-column"><p><strong>Perry Will</strong></p></div>
</body></html>`;

const DELTA_HOSPITAL_HTML = `<!doctype html><html><body>
  <div class="et_pb_team_member"><h4 class="et_pb_module_header">Matt Soper</h4><p class="et_pb_member_position">Board Chairman</p></div>
  <div class="et_pb_team_member"><h4 class="et_pb_module_header">Davis Walton</h4><p class="et_pb_member_position">Board Vice-Chair</p></div>
  <div class="et_pb_team_member"><h4 class="et_pb_module_header">Deborah Shaffer</h4><p class="et_pb_member_position">Board Secretary and Treasurer</p></div>
  <div class="et_pb_team_member"><h4 class="et_pb_module_header">JoAnne O'Fallon</h4><p class="et_pb_member_position">Board Member</p></div>
  <div class="et_pb_team_member"><h4 class="et_pb_module_header">Lucinda Stanley</h4><p class="et_pb_member_position">Board Member</p></div>
</body></html>`;

describe('Colorado special-district board adapters', () => {
  it('registers all 18 Colorado special-district board sources and readers uniquely', () => {
    expect(SOURCE_IDS).toHaveLength(18);
    expect(CO_SPECIAL_DISTRICT_BOARD_SOURCES).toHaveLength(18);
    expect(CO_SPECIAL_DISTRICT_BOARD_READERS).toHaveLength(18);
    expect(new Set(CO_SPECIAL_DISTRICT_BOARD_SOURCES.map((s) => s.key)).size).toBe(18);
    expect(new Set(CO_SPECIAL_DISTRICT_BOARD_SOURCES.map((s) => s.url)).size).toBe(18);
  });

  it('parses term labels cleanly into ISO years or year-months', () => {
    expect(parseTermLabel('2023-2027')).toEqual({ termStart: '2023', termEnd: '2027' });
    expect(parseTermLabel('4 Year Term ( 2025 - 2029)')).toEqual({
      termStart: '2025',
      termEnd: '2029',
    });
    expect(parseTermLabel('Expires 2029')).toEqual({ termStart: null, termEnd: '2029' });
    expect(parseTermLabel('Term Expires in May 2027')).toEqual({
      termStart: null,
      termEnd: '2027-05',
    });
  });

  it('parses South Metro Fire (7 directors with District 1-7 seats and terms)', () => {
    const res = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-south-metro-fire-board'),
      SOUTH_METRO_HTML,
      SOURCE,
    );
    expect(res?.rows).toHaveLength(7);
    expect(res?.rows.find((r) => r.holder?.full === 'Jim Albee')).toMatchObject({
      directory: 'co-south-metro-fire-board',
      seat: 'District 3',
      role: 'Chair',
      termEnd: '2027',
      selection: 'elected',
    });
    expect(res?.rows.find((r) => r.holder?.full === 'Bill Shriver')).toMatchObject({
      seat: 'District 7',
      role: 'Treasurer',
      termEnd: '2029',
    });
  });

  it('parses Parker Water (5 directors with roles, at-large seat, and term ranges)', () => {
    const res = parseCoSpecialDistrictBoardHtml(cfgOf('co-parker-water-board'), PARKER_WATER_HTML, {
      sourceUrl: 'https://www.pwsd.org/532/Board-Members',
      readOn: '2026-12-23',
    });
    expect(res?.rows).toHaveLength(5);
    expect(res?.rows.find((r) => r.holder?.full === 'Merlin Klotz')).toMatchObject({
      role: 'President',
      termStart: '2023',
      termEnd: '2027',
    });
    expect(res?.rows.find((r) => r.holder?.full === 'Robert Kennah')).toMatchObject({
      seat: 'At-Large',
      termStart: '2023',
      termEnd: '2027',
    });
  });

  it('filters out staff (District Manager), marks appointed members, and parses Ward seats', () => {
    const nwcwd = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-north-weld-water-board'),
      NORTH_WELD_HTML,
      { sourceUrl: 'https://www.nwcwd.org/board-members', readOn: '2026-12-23' },
    );
    expect(nwcwd?.rows).toHaveLength(5);
    expect(nwcwd?.rows.some((r) => r.holder?.full.includes('Reckentine'))).toBe(false);

    const aspen = parseCoSpecialDistrictBoardHtml(cfgOf('co-aspen-fire-board'), ASPEN_FIRE_HTML, {
      sourceUrl: 'https://www.aspenfire.com/board-of-directors',
      readOn: '2026-12-23',
    });
    expect(aspen?.rows).toHaveLength(5);
    expect(aspen?.rows.find((r) => r.holder?.full === 'Jennifer Goldfarb')).toMatchObject({
      selection: 'appointed',
      termStart: '2025',
      termEnd: '2027',
    });

    const ltwd = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-little-thompson-water-board'),
      LITTLE_THOMPSON_HTML,
      { sourceUrl: 'https://www.littlethompsonwd.gov/meet-the-board', readOn: '2026-12-23' },
    );
    expect(ltwd?.rows).toHaveLength(7);
    expect(ltwd?.rows.find((r) => r.holder?.full === 'Emily McMurtrey')).toMatchObject({
      seat: 'Ward 4',
      role: 'President',
      termStart: '2023',
      termEnd: '2027',
    });
  });

  it('parses Brighton Fire, Eagle River Fire, ECCV Water, FCLWD Water, Grand River Hospital, and Delta Hospital', () => {
    const brighton = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-brighton-fire-board'),
      BRIGHTON_FIRE_HTML,
      { sourceUrl: 'https://brightonfire.org/about-us/board-of-directors/', readOn: '2026-12-23' },
    );
    expect(brighton?.rows).toHaveLength(5);
    expect(brighton?.rows.find((r) => r.holder?.full === 'Jeff Jacobucci')).toMatchObject({
      role: 'President',
      termStart: '2020',
    });

    const eagle = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-eagle-river-fire-board'),
      EAGLE_RIVER_HTML,
      { sourceUrl: 'https://eagleriverfire.org/board-of-directors/', readOn: '2026-12-23' },
    );
    expect(eagle?.rows).toHaveLength(5);
    expect(eagle?.rows.find((r) => r.holder?.full === 'John Halloran')?.role).toBe('Chairman');

    const eccv = parseCoSpecialDistrictBoardHtml(cfgOf('co-eccv-water-board'), ECCV_WATER_HTML, {
      sourceUrl: 'https://www.eccv.org/board-members',
      readOn: '2026-12-23',
    });
    expect(eccv?.rows).toHaveLength(5);
    expect(eccv?.rows.some((r) => r.holder?.full.includes('Kaunisto'))).toBe(false);
    expect(eccv?.rows.find((r) => r.holder?.full === 'Monica Holland')).toMatchObject({
      role: 'Chair',
      termEnd: '2029-05',
    });

    const fclwd = parseCoSpecialDistrictBoardHtml(cfgOf('co-fclwd-water-board'), FCLWD_WATER_HTML, {
      sourceUrl: 'https://fclwd.com/who-we-are/board-of-directors/board-members/',
      readOn: '2026-12-23',
    });
    expect(fclwd?.rows).toHaveLength(5);
    expect(fclwd?.rows.find((r) => r.holder?.full === 'William Dieterich')?.termEnd).toBe(
      '2027-05',
    );

    const grandRiver = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-grand-river-hospital-board'),
      GRAND_RIVER_HTML,
      {
        sourceUrl: 'https://grandriverhealth.org/your-hospital-district/board-of-directors/',
        readOn: '2026-12-23',
      },
    );
    expect(grandRiver?.rows).toHaveLength(6);
    expect(grandRiver?.rows.find((r) => r.holder?.full === 'Bob Derkash')?.role).toBe(
      'Secretary/Treasurer',
    );

    const delta = parseCoSpecialDistrictBoardHtml(
      cfgOf('co-delta-hospital-board'),
      DELTA_HOSPITAL_HTML,
      { sourceUrl: 'https://deltahealthco.org/board-directors/', readOn: '2026-12-23' },
    );
    expect(delta?.rows).toHaveLength(5);
    expect(delta?.rows.find((r) => r.holder?.full === 'Matt Soper')?.role).toBe('Chairman');
  });

  it('rejects hijacked gambling or parked pages immediately', () => {
    const hijacked =
      '<!doctype html><html><head><title>Situs Slot Gacor</title></head><body><h1>Link Alternatif</h1>' +
      SOUTH_METRO_HTML +
      '</body></html>';
    expect(
      parseCoSpecialDistrictBoardHtml(cfgOf('co-south-metro-fire-board'), hijacked, SOURCE),
    ).toBeNull();
  });
});
