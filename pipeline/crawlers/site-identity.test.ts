import { describe, expect, it } from 'vitest';
import {
  buildSharedAddressIndex,
  confirmSiteIdentity,
  normalizeAddressText,
} from './site-identity.ts';
import type { SiteIdentityUnit } from './site-identity.ts';

function html(title: string, h1: string | null, body = ''): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>${
    h1 === null ? '' : `<h1>${h1}</h1>`
  }<main>${body}</main></body></html>`;
}

describe('site-identity school district and civil-government protections', () => {
  it('strips numbered and coded school district suffixes when matching core tokens', () => {
    const hume: SiteIdentityUnit = {
      id: 'census:150001',
      name: 'HUME SCH DIST R 8',
      kind: 'school_district',
      state: 'MO',
      zip: '64752',
    };
    const verdict = confirmSiteIdentity({
      unit: hume,
      finalUrl: 'https://www.humer8.k12.mo.us/',
      homeHtml: html(
        'Hume R-VIII School District',
        'Welcome to Hume Schools',
        '100 Example St, Hume, MO 64752. Board of Education agendas and minutes.',
      ),
      engineNameOk: true,
    });
    expect(verdict.accept).toBe(true);
    expect(verdict.by).toContain('name and ZIP');

    const palermo: SiteIdentityUnit = {
      id: 'census:101001',
      name: 'PALERMO UNION ELEM SCH DIST',
      kind: 'school_district',
      state: 'CA',
      zip: '95968',
    };
    const palermoVerdict = confirmSiteIdentity({
      unit: palermo,
      finalUrl: 'https://www.palermoschools.org/',
      homeHtml: html(
        'Palermo Union School District',
        'Palermo Schools',
        '200 Example Way, Palermo, CA 95968. Board meetings and agendas.',
      ),
      engineNameOk: true,
    });
    expect(palermoVerdict.accept).toBe(true);
    expect(palermoVerdict.by).toContain('name and ZIP');

    const northwestern: SiteIdentityUnit = {
      id: 'census:150002',
      name: 'NORTHWESTERN SCH DIST R1',
      kind: 'school_district',
      state: 'MO',
      zip: '64660',
    };
    const nwVerdict = confirmSiteIdentity({
      unit: northwestern,
      finalUrl: 'https://www.northwestern.k12.mo.us/',
      homeHtml: html(
        'Northwestern R-I Schools',
        'Home of the Eagles',
        'Mendon, MO 64660. Superintendent and board of education minutes.',
      ),
      engineNameOk: true,
    });
    expect(nwVerdict.accept).toBe(true);
    expect(nwVerdict.by).toContain('name and ZIP');
  });

  it('refuses the surrounding city or county page for a school district or special district', () => {
    const school: SiteIdentityUnit = {
      id: 'census:150100',
      name: 'JEFFERSON CITY SCH DIST',
      kind: 'school_district',
      state: 'MO',
      city: 'Jefferson City',
      zip: '65101',
    };
    const cityPage = html(
      'City of Jefferson, MO',
      'City Hall',
      '300 Example St, Jefferson City, MO 65101. City Council agendas, minutes, ordinances.',
    );
    const schoolOnCity = confirmSiteIdentity({
      unit: school,
      finalUrl: 'https://www.jeffersoncitymo.gov/',
      homeHtml: cityPage,
      engineNameOk: true,
    });
    expect(schoolOnCity.accept).toBe(false);
    expect(schoolOnCity.refused).toContain('civ_in_special');

    const water: SiteIdentityUnit = {
      id: 'census:200100',
      name: 'Fixture Water District',
      kind: 'special_district',
      state: 'TX',
      city: 'Fixture',
      zip: '75001',
    };
    const waterOnCity = confirmSiteIdentity({
      unit: water,
      finalUrl: 'https://www.cityoffixture.gov/',
      homeHtml: html(
        'City of Fixture',
        'Welcome to the City of Fixture',
        'Fixture, TX 75001. City Council agendas, minutes, ordinances, and budgets.',
      ),
      engineNameOk: true,
    });
    expect(waterOnCity.accept).toBe(false);
    expect(waterOnCity.refused).toContain('civ_in_special');

    // A school district whose own name includes "County" still passes when its page names schools.
    const cobb: SiteIdentityUnit = {
      id: 'census:130001',
      name: 'COBB CO SCH DISTRICT',
      kind: 'school_district',
      state: 'GA',
      zip: '30060',
    };
    const cobbVerdict = confirmSiteIdentity({
      unit: cobb,
      finalUrl: 'https://www.cobbk12.org/',
      homeHtml: html(
        'Cobb County School District',
        'Cobb County Schools',
        'Marietta, GA 30060. Board of Education agendas and minutes.',
      ),
      engineNameOk: true,
    });
    expect(cobbVerdict.accept).toBe(true);
    expect(cobbVerdict.refused).not.toContain('civ_in_special');
  });

  it('normalizes postal addresses strictly in memory and tracks shared-address collisions', () => {
    const expectedSample = ['100 n 1st st', 'po box 7'].join(' ');
    expect(normalizeAddressText('100 North First Street, P.O. Box 7')).toBe(expectedSample);
    const a: SiteIdentityUnit = {
      id: 'u1',
      name: 'Cedar Water District',
      kind: 'special_district',
      state: 'CO',
      zip: '80101',
      address1: '100 Example St',
    };
    const b: SiteIdentityUnit = {
      id: 'u2',
      name: 'Cedar County',
      kind: 'county',
      state: 'CO',
      zip: '80101',
      address1: '100 Example Street',
    };
    const idx = buildSharedAddressIndex([a, b]);
    const verdict = confirmSiteIdentity({
      unit: a,
      finalUrl: 'https://cedarwater.example.org/',
      homeHtml: html(
        'Cedar Water District',
        'Board of Directors',
        '100 Example Street, CO 80101. Board meetings and minutes.',
      ),
      engineNameOk: true,
      sharedAddressIndex: idx,
    });
    expect(verdict.accept).toBe(true);
    expect(verdict.unitsAtSameAddress).toBe(1);
    expect(JSON.stringify(verdict)).not.toContain('100 Example');
  });
});
