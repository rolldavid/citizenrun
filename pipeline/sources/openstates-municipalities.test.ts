import { describe, expect, it } from 'vitest';
import {
  parseMunicipalityIndex,
  parseMunicipalityPerson,
  placeSlugOf,
} from './openstates-municipalities.ts';

const INDEX = `
- name: Weslaco
  id: ocd-jurisdiction/country:us/state:tx/place:weslaco/government
- name: Houston
  id: ocd-jurisdiction/country:us/state:tx/place:houston/government
`;

const MAYOR = `
id: ocd-person/ddc79191-309d-4c77-a763-801b0c9a8c0c
name: Fixture Mayor
given_name: Fixture
family_name: Mayor
email: mayor@example.test
image: https://example.test/mayor.jpg
roles:
- end_date: '2027-11-30'
  type: mayor
  jurisdiction: ocd-jurisdiction/country:us/state:tx/place:weslaco/government
offices:
- classification: primary
  address: 100 Main St;Weslaco, TX 78596
  voice: 555-0100
links:
- url: https://www.weslacotx.gov/government/office_of_the_mayor/index.php
sources:
- url: https://www.weslacotx.gov/government/office_of_the_mayor/index.php
other_names:
- name: F. Mayor
`;

describe('openstates-municipalities', () => {
  it('parses municipality index and mayor while dropping contact info and image', () => {
    const names = parseMunicipalityIndex(INDEX);
    expect(names.get('ocd-jurisdiction/country:us/state:tx/place:weslaco/government')).toBe(
      'Weslaco',
    );
    const person = parseMunicipalityPerson(MAYOR, 'tx', names);
    expect(person).toEqual({
      id: 'ocd-person/ddc79191-309d-4c77-a763-801b0c9a8c0c',
      state: 'TX',
      name: 'Fixture Mayor',
      givenName: 'Fixture',
      familyName: 'Mayor',
      party: null,
      roles: [
        {
          type: 'mayor',
          jurisdictionId: 'ocd-jurisdiction/country:us/state:tx/place:weslaco/government',
          placeSlug: 'weslaco',
          placeName: 'Weslaco',
          startDate: null,
          endDate: '2027-11-30',
        },
      ],
      links: ['https://www.weslacotx.gov/government/office_of_the_mayor/index.php'],
      sources: ['https://www.weslacotx.gov/government/office_of_the_mayor/index.php'],
      otherNames: ['F. Mayor'],
    });
    expect(JSON.stringify(person)).not.toContain('mayor@example.test');
    expect(JSON.stringify(person)).not.toContain('100 Main St');
    expect(JSON.stringify(person)).not.toContain('555-0100');
    expect(JSON.stringify(person)).not.toContain('mayor.jpg');
  });

  it('extracts place slugs from OCD ids', () => {
    expect(placeSlugOf('ocd-jurisdiction/country:us/state:tx/place:san_antonio/government')).toBe(
      'san_antonio',
    );
    expect(placeSlugOf('ocd-jurisdiction/country:us/state:tx/government')).toBeNull();
  });
});
