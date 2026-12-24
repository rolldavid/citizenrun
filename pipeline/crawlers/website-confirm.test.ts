import { describe, expect, it } from 'vitest';
import { namesUnit, unitNameKey } from './website-confirm.ts';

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
