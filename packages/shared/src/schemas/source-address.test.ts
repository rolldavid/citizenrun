import { describe, expect, it } from 'vitest';

import { sendableAddress } from './source-address.ts';

const SITE = 'https://www.wrencounty.example';

describe('sendableAddress', () => {
  it.each([
    'mailto:clerk@wrencounty.example',
    `${SITE}/staff?by=dale%40alder.example`,
    `${SITE}/staff?by=dale%252540alder.example`,
    `${SITE}/staff?by=dale%2525252525252540alder.example`,
    `${SITE}/staff?by=dale%EF%BC%A0alder.example`,
    `${SITE}/staff?by=dale%25EF%25BC%25A0alder.example`,
    `${SITE}/staff?by=dale\uFF20alder.example`,
    `${SITE}/homes/12%20Marker%20Lane`,
    `${SITE}/map?q=12+Marker+Lane`,
    `${SITE}/homes/12-Marker-Lane`,
    `${SITE}/homes/12_Marker_Lane`,
    `${SITE}/homes/12-Marker-Lane.html`,
    `${SITE}/homes/12%2DN%2DMarker%2DLane/`,
    `${SITE}/map?q=12-Marker-Lane&zoom=4`,
    // An escape that is not valid text does not hide the ones beside it.
    `${SITE}/staff?x=%FF&by=dale%40alder.example`,
    `${SITE}/staff?by=dale%FF%40alder.example dale%40alder.example`,
    `${SITE}/homes/12.Marker.Lane`,
    `${SITE}/homes/12%E2%80%93Marker%E2%80%93Lane`,
    `${SITE}/homes/12\u2013Marker\u2013Lane`,
    `${SITE}/homes/12-marker-lane-apt-4`,
    `${SITE}/homes/12-marker-lane-alder-sc-29001`,
    `${SITE}/homes/12-marker-lane-unit-4b-alder-sc-29001-1234`,
    `${SITE}/homes/%ZZ12-marker-lane`,
    `${SITE}/homes/%ZZ12%20Marker%20Lane`,
    `${SITE}/mail/po-box-120`,
    `${SITE}/mail/PO_Box_120.html`,
    `${SITE}/call/336_555_7000`,
    `${SITE}/call/336%E2%80%93555%E2%80%937000`,
    `${SITE}/call/3365557000`,
    // A day in digits is none in a field of a phone, and a house on a street none beside a court.
    `${SITE}/call?phone=2026101906`,
    `${SITE}/homes/12%20Marker%20Lane%20District%20Court`,
    // What the loader refuses is never sent: a number joined to a word, or with other signs in it.
    `${SITE}/tel336-555-7000`,
    `${SITE}/336/555-7000`,
    `${SITE}/336/555/7000`,
    `${SITE}/+1336-555-7000`,
    `${SITE}/?tel=+13365557000`,
    `${SITE}/?tel=%2B13365557000`,
    `${SITE}/?tel=336,555,7000`,
    `${SITE}/?tel=336%2C555%2C7000`,
    `${SITE}/?tel=336:555:7000`,
  ])('keeps back %s', (address) => {
    expect(sendableAddress(address)).toBeNull();
  });

  it.each([
    `${SITE}/courts/region-14-probate-court`,
    `${SITE}/calendars/2026_senate_house_district_court.pdf`,
    `${SITE}/laws/2023_PL_c304.pdf`,
    `${SITE}/data/01-Redistricting_File%2D%2DPL_94-171/Alabama/al2020.pl.zip`,
    `${SITE}/news/4-supreme-court-seats-open`,
    `${SITE}/news/12-streets-to-close`,
    `${SITE}/wiki/File:Parade_in_2024_on_St._Patrick%27s_Day.png`,
    `${SITE}/r%C3%A9sultats/2026`,
    `${SITE}/broken%E0%A4%A`,
    `${SITE}/files/Election%20Chart%202026-2036%208.7.2026.pdf`,
    `${SITE}/files/Filed%20Candidates%202025-0520.pdf`,
    `${SITE}/files/Contact%20List%2012092026.pdf`,
    `${SITE}/files/02-2026101906-01_Salaries.pdf#page=4`,
    `${SITE}/petitions/2022042613`,
    `${SITE}/files/628797-2024.pdf`,
    `${SITE}/courts/9-circuit-court`,
    `${SITE}/courts/9%20circuit%20court`,
    `${SITE}/courts/12-district-court.html`,
    `${SITE}/files/P-16%20Cook%20Circuit%20court%20fillable.pdf`,
    `${SITE}/results/100%25-of-precincts`,
  ])('sends %s as it is stored', (address) => {
    expect(sendableAddress(address)).toBe(address);
  });

  it('has nothing to say of no address', () => {
    expect(sendableAddress(null)).toBeNull();
  });
});
