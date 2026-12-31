import { describe, expect, it } from 'vitest';
import {
  ASSOCIATION_RECIPES_KEY,
  ASSOCIATION_RECIPES_SOURCE,
  AssociationRecipeSchema,
  BLOCKED_ASSOCIATION_RECIPE_IDS,
  FORBIDDEN_ASSOCIATION_HOSTS,
  SOURCE_IDS,
  canAssociationRecipeOverride,
  isBlockedAssociationRecipeId,
  isForbiddenAssociationHost,
  loadAssociationRosterRecipes,
  parseAssociationRecipeDocument,
  readAssociationRecipeRoster,
} from './association-recipes.ts';
import type { AssociationRecipe } from './association-recipes.ts';
import type { RunContext } from '../../lib/runner.ts';

function makeStubContext(): RunContext {
  return {
    today: '2026-12-30',
    fetcher: {
      fetch: () => Promise.resolve({ kind: 'error', status: 500, message: 'unused' }),
      stream: () => Promise.resolve({ kind: 'error', status: 500, message: 'unused' }),
    },
    bucket: {
      getBytes: () => Promise.resolve(null),
    },
  } as unknown as RunContext;
}

describe('association-roster-recipes (DN-175)', () => {
  it('loads and validates all 17 public recipes from data/association-roster-recipes.json', async () => {
    expect(SOURCE_IDS).toEqual(['association-roster-recipes']);
    expect(ASSOCIATION_RECIPES_SOURCE.key).toBe(ASSOCIATION_RECIPES_KEY);

    const catalog = await loadAssociationRosterRecipes();
    expect(catalog.recipes).toHaveLength(17);

    const shapes = new Set(catalog.recipes.map((r) => r.shape));
    expect(shapes).toEqual(
      new Set(['title_then_name', 'name_then_title', 'same_line', 'json_in_page', 'table']),
    );

    for (const recipe of catalog.recipes) {
      expect(() => AssociationRecipeSchema.parse(recipe)).not.toThrow();
      expect(recipe.stopWords.length).toBeGreaterThanOrEqual(1);
      expect(isForbiddenAssociationHost(recipe.listAddress)).toBe(false);
      expect(isBlockedAssociationRecipeId(recipe.id)).toBe(false);
    }

    // Missouri coroners is explicitly excluded from the recipe catalog.
    expect(catalog.recipes.some((r) => r.id.includes('coroner') && r.state === 'MO')).toBe(false);
    expect(catalog.blockedRecipeIds).toContain('mo-coroners');
  });

  it('rejects all 8 private DBs, efdsearch, boarddocs, and Missouri coroners at schema and runtime', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const base = catalog.recipes[0];
    expect(base).toBeDefined();
    if (base === undefined) return;

    const blockedUrls = [
      'https://ballotpedia.org/Municipal_officials',
      'https://www.ballotready.org/roster',
      'https://api.cicerodata.com/v3.1/official',
      'https://www.ncsl.org/legislators',
      'https://www.csg.org/directory',
      'https://littlesis.org/lists',
      'https://www.trackaipac.com/congress',
      'https://legiscan.com/people',
      'https://efdsearch.senate.gov/search/',
      'https://go.boarddocs.com/ny/example/Board.nsf',
      'https://www.mcmea.org/members',
      'https://mocoroners.org/roster',
    ];

    for (const url of blockedUrls) {
      expect(isForbiddenAssociationHost(url), url).toBe(true);
      expect(() => AssociationRecipeSchema.parse({ ...base, listAddress: url }), url).toThrow();
      expect(
        () =>
          parseAssociationRecipeDocument(base, {
            content: 'Elected Officials\nMayor\nAlex Mercer',
            sourceUrl: url,
            readOn: '2026-12-30',
            unitName: 'Northport',
          }),
        url,
      ).toThrow();
    }

    for (const blockedId of BLOCKED_ASSOCIATION_RECIPE_IDS) {
      expect(isBlockedAssociationRecipeId(blockedId)).toBe(true);
      expect(() => AssociationRecipeSchema.parse({ ...base, id: blockedId })).toThrow();
      const read = await readAssociationRecipeRoster(makeStubContext(), blockedId);
      expect(read.kind).toBe('refused');
    }

    // Verify all 8 private DB hosts are present in FORBIDDEN_ASSOCIATION_HOSTS.
    for (const host of [
      'ballotpedia.org',
      'ballotready.org',
      'cicerodata.com',
      'ncsl.org',
      'csg.org',
      'littlesis.org',
      'trackaipac.com',
      'legiscan.com',
    ]) {
      expect(FORBIDDEN_ASSOCIATION_HOSTS).toContain(host);
    }
  });

  it('rejects any recipe missing stopWords so staff sections can never be read as officials', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const base = catalog.recipes[0];
    expect(base).toBeDefined();
    if (base === undefined) return;

    const noStopWords = { ...base, stopWords: [] } as unknown as AssociationRecipe;
    expect(() => AssociationRecipeSchema.parse(noStopWords)).toThrow(/stopWords/i);
    expect(() =>
      parseAssociationRecipeDocument(noStopWords, {
        content: 'Elected Officials\nMayor\nAlex Mercer',
        sourceUrl: 'https://www.gacities.com/gma-cities-districts/northport/100',
        readOn: '2026-12-30',
        unitName: 'Northport',
      }),
    ).toThrow(/stopWords/i);
  });

  it('parses shape 1 (title_then_name): ga-gma-cities stops at Appointed Officials and strips staff/PII', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const recipe = catalog.recipes.find((r) => r.id === 'ga-gma-cities');
    expect(recipe).toBeDefined();
    if (recipe === undefined) return;

    const html = `
      <section>
        <h2>Elected Officials</h2>
        <p>Mayor</p>
        <p>Alex Mercer</p>
        <p>Mayor</p>
        <p>Alex Mercer</p>
        <p>Mayor Pro Tem</p>
        <p>Jordan Vance</p>
        <p>Council Member</p>
        <p>Morgan Ellis (555) 210-3344</p>
        <p>City Clerk</p>
        <p>Casey Lin</p>
        <h2>Appointed Officials</h2>
        <p>Mayor</p>
        <p>Taylor Brooks</p>
      </section>
    `;

    const res = parseAssociationRecipeDocument(recipe, {
      content: html,
      sourceUrl: 'https://www.gacities.com/gma-cities-districts/oakridge/42',
      readOn: '2026-12-30',
      unitName: 'City of Oakridge',
      editionDate: '2026-11-15',
    });

    expect(res.stoppedAt).toBe('Appointed Officials');
    expect(res.rows.map((r) => [r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Mayor', null, 'Alex Mercer'],
      ['City Council', 'Mayor Pro Tem', 'Jordan Vance'],
      ['Council Member', null, 'Morgan Ellis'],
    ]);
    // Undated association list MUST emit asOf: null even when editionDate was supplied.
    expect(res.rows.every((r) => r.asOf === null)).toBe(true);
    // Staff and post-stopWord names must be excluded.
    expect(res.rows.some((r) => r.holder?.full === 'Casey Lin')).toBe(false);
    expect(res.rows.some((r) => r.holder?.full === 'Taylor Brooks')).toBe(false);
    expect(res.droppedContact).toBeGreaterThanOrEqual(1);
    expect(res.skippedStaff).toBeGreaterThanOrEqual(1);
  });

  it('parses shape 2 (name_then_title): il-coroners and pa-clarion-townships with expired term filtering', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const ilRecipe = catalog.recipes.find((r) => r.id === 'il-coroners');
    const paRecipe = catalog.recipes.find((r) => r.id === 'pa-clarion-townships');
    expect(ilRecipe).toBeDefined();
    expect(paRecipe).toBeDefined();
    if (!ilRecipe || !paRecipe) return;

    const ilText = `
      Alex Mercer
      Adams County Coroner
      District 3 Member
      100 Oak St, Quincy, IL
      (555) 111-2222
      Jordan Vance
      Champaign County Coroner
      Associate Members
      Samir Patel
      Cook County Coroner
    `;
    const ilRes = parseAssociationRecipeDocument(ilRecipe, {
      content: ilText,
      sourceUrl: 'https://coronersillinois.org/roster/',
      readOn: '2026-12-30',
    });

    expect(ilRes.stoppedAt).toBe('Associate Members');
    expect(ilRes.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams County', 'County Coroner', 'Alex Mercer'],
      ['Champaign County', 'County Coroner', 'Jordan Vance'],
    ]);
    expect(ilRes.rows.every((r) => r.asOf === null)).toBe(true);

    const paText = `
      Township Supervisor
      Morgan Ellis
      Term: 2024-2029
      Casey Lin
      Term: 2018-2023
      Secretary
      Taylor Brooks
      Contact Information
      Township Supervisor
      Elena Novak
      Term: 2026-2031
    `;
    const paRes = parseAssociationRecipeDocument(paRecipe, {
      content: paText,
      sourceUrl: 'https://www.clarioncountyato.org/ashland-township-officials-information.html',
      readOn: '2026-12-30',
      unitName: 'Ashland Township',
    });

    expect(paRes.stoppedAt).toBe('Contact Information');
    expect(paRes.rows).toHaveLength(1);
    expect(paRes.rows[0]?.holder?.full).toBe('Morgan Ellis');
    expect(paRes.rows[0]?.termStart).toBe('2024');
    expect(paRes.rows[0]?.termEnd).toBe('2029');
    // Expired 2018-2023 term, Secretary staff, and post-stopWord row are dropped.
    expect(paRes.rows.some((r) => r.holder?.full === 'Casey Lin')).toBe(false);
    expect(paRes.rows.some((r) => r.holder?.full === 'Taylor Brooks')).toBe(false);
    expect(paRes.rows.some((r) => r.holder?.full === 'Elena Novak')).toBe(false);
  });

  it('parses shape 3 (same_line): oh-wood-townships, ky-louisville-cities, ar-regional-councils, and signal-only ne-lonm-changes', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const ohWood = catalog.recipes.find((r) => r.id === 'oh-wood-townships');
    const kyLou = catalog.recipes.find((r) => r.id === 'ky-louisville-cities');
    const arReg = catalog.recipes.find((r) => r.id === 'ar-regional-councils');
    const neLonm = catalog.recipes.find((r) => r.id === 'ne-lonm-changes');
    expect(ohWood && kyLou && arReg && neLonm).toBeTruthy();
    if (!ohWood || !kyLou || !arReg || !neLonm) return;

    const ohRes = parseAssociationRecipeDocument(ohWood, {
      content: [
        'Township Officials',
        'Alex Mercer, Trustee',
        'Jordan Vance, Trustee',
        'Morgan Ellis, Trustee',
        'Casey Lin, Fiscal Officer',
        'Taylor Brooks, Zoning Inspector',
        'Contact Information',
        'Samir Patel, Trustee',
      ].join('\n'),
      sourceUrl: 'https://www.woodcountytownships.com/center-township',
      readOn: '2026-12-30',
      unitName: 'Center Township',
      county: 'Wood County',
    });
    expect(ohRes.stoppedAt).toBe('Contact Information');
    expect(ohRes.rows.map((r) => [r.holder?.full, r.officeTitle])).toEqual([
      ['Alex Mercer', 'Trustee'],
      ['Jordan Vance', 'Trustee'],
      ['Morgan Ellis', 'Trustee'],
      ['Casey Lin', 'Fiscal Officer'],
    ]);

    const kyRes = parseAssociationRecipeDocument(kyLou, {
      content: [
        'City of Anchorage - Mayor Elena Novak, 100 Oak St, Anchorage KY 40223',
        'City of Lyndon - Mayor Samir Patel, Sample PO Box 240, Lyndon KY 40222',
      ].join('\n'),
      sourceUrl: 'https://www.jclcky.com/directory/City-Mayors-2026.pdf',
      readOn: '2026-12-30',
      editionDate: '2026-10-15',
    });
    expect(kyRes.rows.map((r) => [r.unit.name, r.holder?.full, r.asOf])).toEqual([
      ['Anchorage', 'Elena Novak', '2026-10-15'],
      ['Lyndon', 'Samir Patel', '2026-10-15'],
    ]);
    expect(kyRes.droppedContact).toBeGreaterThanOrEqual(2);

    const arRes = parseAssociationRecipeDocument(arReg, {
      content: [
        'City of Bentonville - Mayor Alex Mercer / Delegate Jordan Vance',
        'Mayor Morgan Ellis, Conway',
        'Regional Transit Authority - Executive Director Casey Lin',
      ].join('\n'),
      sourceUrl: 'https://www.nwarpc.org/membership/',
      readOn: '2026-12-30',
    });
    expect(arRes.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Bentonville', 'Alex Mercer'],
      ['Conway', 'Morgan Ellis'],
    ]);

    // Signal-only recipe NEVER emits seated DirectoryRow holders.
    const neRes = parseAssociationRecipeDocument(neLonm, {
      content: [
        'Ashland | Mayor | Delete Alex Mercer | Add Jordan Vance',
        'Ashland | City Clerk | Delete Casey Lin | Add Taylor Brooks',
        'League Staff',
        'Beatrice | Mayor | Delete Samir Patel | Add Elena Novak',
      ].join('\n'),
      sourceUrl: 'https://www.lonm.org/news/recent-directory-updates.html',
      readOn: '2026-12-30',
    });
    expect(neRes.rows).toEqual([]);
    expect(neRes.stoppedAt).toBe('League Staff');
    expect(neRes.signals).toHaveLength(1);
    expect(neRes.signals[0]).toMatchObject({
      recipeId: 'ne-lonm-changes',
      state: 'NE',
      unitName: 'Ashland',
      officeTitle: 'Mayor',
      kind: 'directory_change',
    });
  });

  it('parses shape 4 (json_in_page): wa-mrsc-city-officials data-data attribute and dated oh-republican-county-chairs JSON', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const waRecipe = catalog.recipes.find((r) => r.id === 'wa-mrsc-city-officials');
    const ohGop = catalog.recipes.find((r) => r.id === 'oh-republican-county-chairs');
    expect(waRecipe && ohGop).toBeTruthy();
    if (!waRecipe || !ohGop) return;

    const payload = JSON.stringify([
      {
        CityName: 'City of Olympia',
        Title: 'Mayor',
        FullName: 'Alex Mercer',
        Email: 'mayor@example.invalid',
        Phone: '(555) 123-4567',
      },
      {
        CityName: 'Town of Twisp',
        Title: 'Council Member',
        FullName: 'Jordan Vance',
        Email: 'council@example.invalid',
      },
      {
        CityName: 'City of Olympia',
        Title: 'City Clerk',
        FullName: 'Casey Lin',
      },
    ]).replace(/"/gu, '&quot;');

    const waHtml = `<div id="officials" data-data="${payload}"></div>`;
    const waRes = parseAssociationRecipeDocument(waRecipe, {
      content: waHtml,
      sourceUrl:
        'https://mrsc.org/research-tools/washington-city-and-town-profiles/city-officials-search?query=Mayor&param=title',
      readOn: '2026-12-30',
    });

    expect(waRes.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Olympia', 'Mayor', 'Alex Mercer', null],
      ['Twisp', 'Council Member', 'Jordan Vance', null],
    ]);
    expect(waRes.rows.some((r) => r.holder?.full === 'Casey Lin')).toBe(false);
    expect(waRes.droppedContact).toBeGreaterThanOrEqual(3);

    const ohJson = JSON.stringify([
      {
        name: 'Franklin County',
        chair: 'Morgan Ellis',
        email: 'chair@example.invalid',
        facebook: 'https://facebook.com/example',
        x: '@examplechair',
      },
      {
        name: 'Hamilton County',
        chair: 'Samir Patel',
      },
    ]);
    const ohRes = parseAssociationRecipeDocument(ohGop, {
      content: ohJson,
      sourceUrl: 'https://ohiogop.org/county-chairs/CountyChair-2026-08-01.json',
      readOn: '2026-12-30',
      editionDate: '2026-08-01',
    });
    expect(ohRes.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Franklin County', 'Republican County Chair', 'Morgan Ellis', '2026-08-01'],
      ['Hamilton County', 'Republican County Chair', 'Samir Patel', '2026-08-01'],
    ]);
    expect(ohRes.droppedContact).toBe(3);
  });

  it('parses shape 5 (table): ca-contra-costa-school-boards, ma-mma-towns, and ok-democratic-county-parties', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const caRecipe = catalog.recipes.find((r) => r.id === 'ca-contra-costa-school-boards');
    const maRecipe = catalog.recipes.find((r) => r.id === 'ma-mma-towns');
    const okRecipe = catalog.recipes.find((r) => r.id === 'ok-democratic-county-parties');
    expect(caRecipe && maRecipe && okRecipe).toBeTruthy();
    if (!caRecipe || !maRecipe || !okRecipe) return;

    const caHtml = `
      <h3>Acalanes Union High School District</h3>
      <table>
        <tr><th>Member</th><th>Post</th></tr>
        <tr><td>Alex Mercer</td><td>President</td></tr>
        <tr><td>Jordan Vance</td><td>Board Member</td></tr>
        <tr><td>Morgan Ellis / Casey Lin</td><td>Board Member</td></tr>
        <tr><td>Taylor Brooks</td><td>Superintendent</td></tr>
        <tr><td>Samir Patel</td><td>Student Board Member</td></tr>
      </table>
      <h3>Associate Members</h3>
      <table>
        <tr><td>Elena Novak</td><td>Member</td></tr>
      </table>
    `;
    const caRes = parseAssociationRecipeDocument(caRecipe, {
      content: caHtml,
      sourceUrl: 'https://www.cccsba.org/members',
      readOn: '2026-12-30',
    });
    expect(caRes.stoppedAt).toBe('Associate Members');
    expect(caRes.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Acalanes Union High School District', 'Alex Mercer', 'President'],
      ['Acalanes Union High School District', 'Jordan Vance', null],
    ]);
    // Superintendent, student, two-names-on-one-line change, and post-stopWord rows are excluded.
    expect(caRes.skippedStaff).toBe(2);
    expect(caRes.unreadLines).toContain('Morgan Ellis / Casey Lin | Board Member');

    const maHtml = `
      <h2>Select Board</h2>
      <table>
        <tr><td>Alex Mercer</td><td>(555) 222-3333</td></tr>
        <tr><td>Jordan Vance</td><td>(555) 222-4444</td></tr>
        <tr><td>Morgan Ellis</td><td>Town Administrator</td></tr>
      </table>
      <h2>Demographics</h2>
      <table>
        <tr><td>Casey Lin</td><td>Member</td></tr>
      </table>
    `;
    const maRes = parseAssociationRecipeDocument(maRecipe, {
      content: maHtml,
      sourceUrl: 'https://www.mma.org/community/amherst/',
      readOn: '2026-12-30',
      unitName: 'Amherst',
    });
    expect(maRes.stoppedAt).toBe('Demographics');
    expect(maRes.rows.map((r) => r.holder?.full)).toEqual(['Alex Mercer', 'Jordan Vance']);

    const okHtml = `
      <table>
        <tr><th>County</th><th>Status</th></tr>
        <tr><td>Adair County</td><td>Interested in starting the county party</td></tr>
        <tr><td>Tulsa County</td><td>Elena Novak</td></tr>
      </table>
    `;
    const okRes = parseAssociationRecipeDocument(okRecipe, {
      content: okHtml,
      sourceUrl: 'https://www.okdemocrats.org/county-parties',
      readOn: '2026-12-30',
    });
    expect(okRes.rows).toHaveLength(2);
    expect(okRes.rows[0]).toMatchObject({
      unit: { state: 'OK', name: 'Adair County', kind: 'county' },
      holder: null,
      vacant: true,
    });
    expect(okRes.rows[1]?.holder?.full).toBe('Elena Novak');
  });

  it('enforces precedence so undated lists never beat dated sources and signal-only never overrides', async () => {
    const catalog = await loadAssociationRosterRecipes();
    const undated = catalog.recipes.find((r) => r.id === 'ga-gma-cities');
    const dated = catalog.recipes.find((r) => r.id === 'oh-republican-county-chairs');
    const signal = catalog.recipes.find((r) => r.id === 'ne-lonm-changes');
    expect(undated && dated && signal).toBeTruthy();
    if (!undated || !dated || !signal) return;

    expect(canAssociationRecipeOverride(undated, true)).toBe(false);
    expect(canAssociationRecipeOverride(undated, false)).toBe(true);
    expect(canAssociationRecipeOverride(dated, true)).toBe(true);
    expect(canAssociationRecipeOverride(dated, false)).toBe(true);
    expect(canAssociationRecipeOverride(signal, false)).toBe(false);
    expect(canAssociationRecipeOverride(signal, true)).toBe(false);
  });
});
