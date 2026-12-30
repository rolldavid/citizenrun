import { describe, expect, it } from 'vitest';
import {
  buildSharedAddressIndex,
  confirmSiteIdentity,
  evaluateSiteIdentity,
  namesUnit,
  unitNameKey,
} from './website-confirm.ts';
import type { SiteIdentityUnit } from './website-confirm.ts';

function page(title: string, h1: string | null, body = ''): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>${
    h1 === null ? '' : `<h1>${h1}</h1>`
  }<p>${body}</p></body></html>`;
}

describe('the unit name key', () => {
  it('drops case, punctuation and the kind words, and spells & as and', () => {
    expect(unitNameKey('City of Fixtureville')).toBe('fixtureville');
    expect(unitNameKey('CITY OF FIXTUREVILLE')).toBe('fixtureville');
    expect(unitNameKey('Fixtureville city')).toBe('fixtureville');
    expect(unitNameKey('COUNTY OF KENT FIXTURE')).toBe('kent fixture');
    expect(unitNameKey('Kent Fixture County')).toBe('kent fixture');
    expect(unitNameKey('Township of Fixture Hill')).toBe('fixture hill');
    expect(unitNameKey('The Borough of St. Fixture')).toBe('st fixture');
    expect(unitNameKey('Fixture  Water & Sewer\tAuthority')).toBe(
      'fixture water and sewer authority',
    );
    expect(unitNameKey('Town of the County')).toBe('');
  });
});

describe('the home page names the unit', () => {
  it('City of Fixtureville matches the title "Welcome to Fixtureville, ZZ"', () => {
    expect(namesUnit(page('Welcome to Fixtureville, ZZ', null), 'City of Fixtureville')).toBe(true);
  });

  it('the Fixtureville Chamber of Commerce home page titled "Chamber" does not', () => {
    const html = page(
      'Chamber',
      'Members first',
      'The Fixtureville Chamber of Commerce serves Fixtureville businesses.',
    );
    expect(namesUnit(html, 'City of Fixtureville')).toBe(false);
  });

  it('the first heading may name the unit when the title does not', () => {
    expect(namesUnit(page('Home', 'Fixtureville City Hall'), 'City of Fixtureville')).toBe(true);
    const later = `<html><head><title>Home</title></head><body><h1>Welcome</h1><h1>Fixtureville</h1></body></html>`;
    expect(namesUnit(later, 'City of Fixtureville')).toBe(false);
  });

  it('a name inside a longer word does not count', () => {
    expect(namesUnit(page('Fixturevilleton Parks', null), 'City of Fixtureville')).toBe(false);
  });

  it('a unit whose name keys to nothing is never named', () => {
    expect(namesUnit(page('The County', null), 'County of the')).toBe(false);
  });

  it('normalizes geographic and district abbreviations while preserving numbers', () => {
    expect(namesUnit(page('Saint Fixture County, ZZ', null), 'St. Fixture County')).toBe(true);
    expect(namesUnit(page('Mount Fixture Twp.', null), 'Mt. Fixture township')).toBe(true);
    expect(namesUnit(page('Fort Fixture Boro', null), 'Ft. Fixture borough')).toBe(true);
    expect(
      namesUnit(
        page('Fixture Valley ISD | Home', null),
        'Fixture Valley Independent School District',
      ),
    ).toBe(true);
    expect(
      namesUnit(
        page('Fixture Valley Public Schools', null),
        'Fixture Valley Community School Corporation',
      ),
    ).toBe(true);
    expect(
      namesUnit(
        page('Fixture Creek SWCD', null),
        'Fixture Creek Soil & Water Conservation District',
      ),
    ).toBe(true);
    expect(namesUnit(page('Fixture Pine FPD', null), 'Fixture Pine Fire Protection District')).toBe(
      true,
    );
    expect(
      namesUnit(page('Fixture School District #4', null), 'Fixture School District No. 4'),
    ).toBe(true);
    expect(
      namesUnit(page('Fixture School District #42', null), 'Fixture School District No. 4'),
    ).toBe(false);
  });

  it('rejects parked and gambling-hijacked pages even when their title echoes the unit name', () => {
    expect(
      namesUnit(
        page(
          'Big Sandy Fire Protection District - This domain is for sale',
          'Buy this domain today',
          'Inquire about this domain at HugeDomains.com.',
        ),
        'Big Sandy Fire Protection District',
      ),
    ).toBe(false);
    expect(
      namesUnit(
        page(
          'Big Sandy Fire Protection District | Situs Slot Gacor',
          'Link Alternatif',
          'Daftar slot online bonus new member.',
        ),
        'Big Sandy Fire Protection District',
      ),
    ).toBe(false);
  });
});

describe('postal-address site identity confirmation', () => {
  const cityUnit: SiteIdentityUnit = {
    id: 'unit-city-1',
    name: 'City of Fixtureville',
    kind: 'city',
    state: 'OH',
    city: 'Fixtureville',
    county: 'Fixture',
    zip: '43001',
    address1: '100 North Main Street',
    address2: 'PO Box 42',
  };

  it('accepts Proof A via street or PO Box + ZIP on home or contact page without leaking addresses', () => {
    const home = page(
      'Home',
      'Welcome',
      'Municipal building at 100 N. Main St., Fixtureville, OH 43001.',
    );
    const verdict = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville-muni.example.org/',
      homeHtml: home,
    });
    expect(verdict.accept).toBe(true);
    expect(verdict.by).toContain('address');
    expect(verdict.evidence).toEqual({
      street: true,
      box: false,
      zip: true,
      city: true,
      state: true,
    });
    // Ensure raw postal address never leaks into the returned verdict.
    expect(JSON.stringify(verdict)).not.toMatch(/Main|43001|Box 42/i);

    // Proof A also succeeds when PO Box + ZIP sits on the contact page.
    const homeNoAddr = page('Municipal Portal', 'Welcome', 'Public services and notices.');
    const contact = page('Contact', 'Contact Us', 'Mail: P.O. Box 42, Fixtureville, OH 43001.');
    const viaContact = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville-muni.example.org/',
      homeHtml: homeNoAddr,
      contactHtml: contact,
    });
    expect(viaContact.accept).toBe(true);
    expect(viaContact.by).toContain('address');
    expect(viaContact.evidence.box).toBe(true);
  });

  it('accepts Proof B via core name in title or domain + ZIP on page', () => {
    const html = page('Welcome', 'Home', 'Zip code 43001. Serving residents.');
    const verdict = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville.example.gov/',
      homeHtml: html,
    });
    expect(verdict.accept).toBe(true);
    expect(verdict.by).toContain('name and ZIP');
  });

  it('accepts Proof C for cities when engine name, place, and governance terms match, but enforces A or B ONLY for townships', () => {
    const townshipUnit: SiteIdentityUnit = {
      id: 'unit-twp-1',
      name: 'Fixture Township',
      kind: 'township',
      state: 'OH',
      city: 'Fixtureville',
      county: 'Fixture',
      zip: '43099',
      address1: '200 Elm Road',
    };

    // Page has name + state + governance words, but NO ZIP and NO street address.
    const noZipGovHtml = page(
      'Fixture Township, Ohio',
      'Fixture Township Trustees',
      'Board meetings, minutes, agendas, budgets, and township trustees for Ohio.',
    );

    // Township MUST NOT pass via Proof C alone.
    const twpResult = confirmSiteIdentity({
      unit: townshipUnit,
      finalUrl: 'https://www.fixturetwp.example.org/',
      homeHtml: noZipGovHtml,
    });
    expect(twpResult.accept).toBe(false);
    expect(twpResult.by).toEqual([]);

    // Same township WITH ZIP passes Proof B.
    const twpWithZip = confirmSiteIdentity({
      unit: townshipUnit,
      finalUrl: 'https://www.fixturetwp.example.org/',
      homeHtml: page('Fixture Township', 'Fixture Township', 'Ohio 43099. Minutes and agendas.'),
    });
    expect(twpWithZip.accept).toBe(true);
    expect(twpWithZip.by).toEqual(['name and ZIP']);

    // City passes Proof C without ZIP when engine name + state + governance terms match.
    const cityProofC = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville.example.org/',
      homeHtml: page(
        'City of Fixtureville',
        'City Council',
        'City Council agendas, minutes, ordinances, and budgets in Ohio.',
      ),
    });
    expect(cityProofC.accept).toBe(true);
    expect(cityProofC.by).toContain('engine name and place');
  });

  it('rejects parent-government sites, shared-address collisions, wrong states, wrong counties, departments, and guides', () => {
    const waterDistrict: SiteIdentityUnit = {
      id: 'unit-sd-1',
      name: 'Cedar Creek Water District',
      kind: 'special_district',
      state: 'TX',
      city: 'Fixtureville',
      county: 'Fixture',
      zip: '75001',
      address1: '100 Courthouse Square',
    };
    const parentCounty: SiteIdentityUnit = {
      id: 'unit-co-1',
      name: 'Fixture County',
      kind: 'county',
      state: 'TX',
      city: 'Fixtureville',
      county: 'Fixture',
      zip: '75001',
      address1: '100 Courthouse Square',
    };
    const sharedIndex = buildSharedAddressIndex([waterDistrict, parentCounty]);

    // Parent county site at the same address is rejected for the special district (`civ_in_special` + shared).
    const parentVerdict = confirmSiteIdentity({
      unit: waterDistrict,
      finalUrl: 'https://www.fixturecounty.example.gov/',
      homeHtml: page(
        'Fixture County, Texas',
        'County of Fixture',
        '100 Courthouse Square, Fixtureville, TX 75001. Commissioners Court agendas and minutes.',
      ),
      sharedAddressIndex: sharedIndex,
    });
    expect(parentVerdict.accept).toBe(false);
    expect(parentVerdict.refused).toContain('civ_in_special');
    expect(parentVerdict.unitsAtSameAddress).toBe(1);

    // Wrong state in title is rejected.
    const wrongState = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville.example.org/',
      homeHtml: page(
        'City of Fixtureville, TX',
        'Welcome to Fixtureville',
        'Agendas, minutes, ordinances, 43001.',
      ),
    });
    expect(wrongState.accept).toBe(false);
    expect(wrongState.refused).toContain('otherstate_title');

    // Wrong county in title is rejected when stateCounties is provided.
    const wrongCounty = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville.example.org/',
      homeHtml: page(
        'Fixtureville - Otherton County',
        'Otherton County Services',
        '43001 agendas and minutes.',
      ),
      stateCounties: new Set(['Fixture', 'Otherton']),
    });
    expect(wrongCounty.accept).toBe(false);
    expect(wrongCounty.refused).toContain('othercounty');

    // Department site (police/utility/library) is rejected for a general-purpose city.
    const deptVerdict = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixturevillepolice.example.org/',
      homeHtml: page(
        'Fixtureville Police Department',
        'Police Department',
        '100 N Main St, Fixtureville, OH 43001. Agendas and minutes.',
      ),
    });
    expect(deptVerdict.accept).toBe(false);
    expect(deptVerdict.refused).toContain('dept');

    // Tourism / town guide is rejected.
    const guideVerdict = confirmSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.visitfixtureville.example.com/',
      homeHtml: page(
        'Visit Fixtureville - Local Guide & Hotels',
        'Things to Do',
        '100 N Main St, Fixtureville, OH 43001.',
      ),
    });
    expect(guideVerdict.accept).toBe(false);
    expect(guideVerdict.refused).toContain('guide');
  });

  it('requires county disambiguation for namesake special districts in the same state', () => {
    const flatheadFire: SiteIdentityUnit = {
      id: 'unit-mt-flathead',
      name: 'West Valley Fire District',
      kind: 'special_district',
      state: 'MT',
      county: 'Flathead',
    };
    const deerLodgeFire: SiteIdentityUnit = {
      id: 'unit-mt-deerlodge',
      name: 'West Valley Fire District',
      kind: 'special_district',
      state: 'MT',
      county: 'Deer Lodge',
    };
    const mtCounties = new Set(['Flathead', 'Deer Lodge']);

    // State-only page without county, city, or ZIP is refused for both namesake districts.
    const stateOnlyHtml = page(
      'West Valley Fire District',
      'West Valley Fire District',
      'Serving Montana residents. Board of Trustees agendas, minutes, and budgets.',
    );
    for (const unit of [flatheadFire, deerLodgeFire]) {
      const verdict = confirmSiteIdentity({
        unit,
        finalUrl: 'https://westvalleyfire.specialdistrict.org/',
        homeHtml: stateOnlyHtml,
        stateCounties: mtCounties,
        requireCountyDisambiguation: true,
      });
      expect(verdict.accept).toBe(false);
      expect(verdict.refused).toContain('namesake_needs_county');
    }

    // Page naming Flathead County in body is accepted for Flathead and refused for Deer Lodge.
    const flatheadHtml = page(
      'West Valley Fire District',
      'West Valley Fire District',
      'Serving Flathead County, Montana. Board of Trustees agendas, minutes, and budgets.',
    );
    const flatheadVerdict = confirmSiteIdentity({
      unit: flatheadFire,
      finalUrl: 'https://westvalleyfire.specialdistrict.org/',
      homeHtml: flatheadHtml,
      stateCounties: mtCounties,
      requireCountyDisambiguation: true,
    });
    expect(flatheadVerdict.accept).toBe(true);
    expect(flatheadVerdict.by).toContain('engine name and place');

    const deerLodgeVerdict = confirmSiteIdentity({
      unit: deerLodgeFire,
      finalUrl: 'https://westvalleyfire.specialdistrict.org/',
      homeHtml: flatheadHtml,
      stateCounties: mtCounties,
      requireCountyDisambiguation: true,
    });
    expect(deerLodgeVerdict.accept).toBe(false);
    expect(deerLodgeVerdict.refused).toContain('othercounty');
  });

  it('allows name-test OR strict check ONLY for official curated lists and enforces strict check for unverified guesses', () => {
    const lookAlikeHtml = page(
      'Fixtureville',
      'Fixtureville Community Directory',
      'Local news and businesses in Fixtureville.',
    );

    // Unverified guess: namesUnit passes, but strict check fails -> MUST be rejected!
    const guessRejected = evaluateSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville-news.example.com/',
      homeHtml: lookAlikeHtml,
      origin: 'unverified_guess',
    });
    expect(guessRejected.engineNameOk).toBe(true);
    expect(guessRejected.strict.accept).toBe(false);
    expect(guessRejected.accept).toBe(false);

    // Official list: namesUnit passes -> accepted.
    const listByName = evaluateSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.fixtureville.example.gov/',
      homeHtml: lookAlikeHtml,
      origin: 'official_list',
    });
    expect(listByName.accept).toBe(true);

    // Official list: title does not name unit, but postal address + ZIP passes strict check -> accepted.
    const genericTitleWithAddress = page(
      'Municipal Portal',
      'Welcome',
      '100 N. Main St., Fixtureville, OH 43001.',
    );
    const listByStrict = evaluateSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.muni-portal.example.gov/',
      homeHtml: genericTitleWithAddress,
      origin: 'official_list',
    });
    expect(listByStrict.engineNameOk).toBe(false);
    expect(listByStrict.strict.accept).toBe(true);
    expect(listByStrict.accept).toBe(true);

    // Unverified guess with strict proof (street + ZIP) -> accepted.
    const guessWithStrict = evaluateSiteIdentity({
      unit: cityUnit,
      finalUrl: 'https://www.muni-portal.example.org/',
      homeHtml: genericTitleWithAddress,
      origin: 'unverified_guess',
    });
    expect(guessWithStrict.accept).toBe(true);

    // Even on an official list, a surrounding city site is refused for a school district.
    const schoolUnit: SiteIdentityUnit = {
      id: 'unit-sch-1',
      name: 'Fixtureville Sch Dist',
      kind: 'school_district',
      state: 'OH',
      zip: '43001',
    };
    const citySiteForSchool = evaluateSiteIdentity({
      unit: schoolUnit,
      finalUrl: 'https://www.fixtureville.gov/',
      homeHtml: page('City of Fixtureville', 'City Hall', 'Ohio 43001. City Council agendas.'),
      engineNameOk: true,
      origin: 'official_list',
    });
    expect(citySiteForSchool.accept).toBe(false);
    expect(citySiteForSchool.strict.refused).toContain('civ_in_special');
  });
});

describe('IPEDS HD2024 college second names', () => {
  it('accepts multi-word federal college names and rejects one-word short names', () => {
    expect(
      namesUnit(
        page('Home | Santa Rosa Junior College', null),
        'Sonoma County Junior College District',
        ['Santa Rosa Junior College'],
      ),
    ).toBe(true);
    expect(
      namesUnit(page('Butte College', null), 'Butte-glenn Community College District', [
        'Butte College',
      ]),
    ).toBe(true);
    expect(
      namesUnit(page('Harper College - Palatine, IL', null), 'William Rainey Harper College', [
        'William Rainey Harper College',
        'Harper College',
      ]),
    ).toBe(true);

    // One-word short names like COM must NEVER pass even if passed directly as an alternate name.
    expect(
      namesUnit(page('Texas Com News Portal', 'Welcome to Com'), 'College of the Mainland', [
        'COM',
      ]),
    ).toBe(false);
  });

  it('resolves IPEDS HD2024 official and alternate names automatically in confirmSiteIdentity', () => {
    const verdict = confirmSiteIdentity({
      unit: {
        id: 'census:123701',
        name: 'Sonoma County Junior College District',
        kind: 'school_district',
        state: 'CA',
        city: 'Santa Rosa',
        county: 'Sonoma',
        zip: '95401',
      },
      finalUrl: 'https://www.santarosa.edu/',
      homeHtml: page(
        'Home | Santa Rosa Junior College',
        'Santa Rosa Junior College',
        'Board of Trustees agendas, minutes, and budgets in Santa Rosa, California 95401.',
      ),
    });
    expect(verdict.accept).toBe(true);
    expect(verdict.by).toContain('engine name and place');

    // Northern Wyoming CCD accepts Sheridan College, NOT Gillette College.
    const sheridanVerdict = confirmSiteIdentity({
      unit: {
        id: 'census:115591',
        name: 'Northern Wyoming Community College District',
        kind: 'school_district',
        state: 'WY',
        city: 'Sheridan',
        zip: '82801',
      },
      finalUrl: 'https://www.sheridan.edu/',
      homeHtml: page(
        'Sheridan College, Wyoming',
        'Sheridan College',
        'Board of Trustees agendas, minutes, and budgets in Wyoming 82801.',
      ),
    });
    expect(sheridanVerdict.accept).toBe(true);

    const gilletteOnSheridan = confirmSiteIdentity({
      unit: {
        id: 'census:251630',
        name: 'Gillette Community College District',
        kind: 'school_district',
        state: 'WY',
        city: 'Gillette',
        zip: '82718',
      },
      finalUrl: 'https://www.sheridan.edu/',
      homeHtml: page(
        'Sheridan College, Wyoming',
        'Sheridan College',
        'Board of Trustees agendas, minutes, and budgets in Wyoming 82801.',
      ),
    });
    expect(gilletteOnSheridan.accept).toBe(false);
  });
});
