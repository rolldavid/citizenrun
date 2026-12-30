import { describe, expect, it } from 'vitest';
import {
  buildSameNameCountyIndex,
  countiesForBodyName,
  isMultiCountyBodyName,
  isProvenCountyOrMunicipalHost,
  normalizeCountyToken,
  verifySameNameCountyPage,
} from './same-name-county-guard.ts';

describe('same-name different-county guard', () => {
  // Pennsylvania townships that repeat across multiple counties.
  const paIndex = buildSameNameCountyIndex([
    // Clay Township: Butler, Huntingdon, Lancaster
    { state: 'PA', name: 'Clay Township', county: 'Butler County', kind: 'township' },
    { state: 'PA', name: 'Clay Township', county: 'Huntingdon County', kind: 'township' },
    { state: 'PA', name: 'Clay Township', county: 'Lancaster County', kind: 'township' },
    // Fairview Township: Butler, Erie, Luzerne, Mercer, York
    { state: 'PA', name: 'Fairview Township', county: 'Butler County', kind: 'township' },
    { state: 'PA', name: 'Fairview Township', county: 'Erie County', kind: 'township' },
    { state: 'PA', name: 'Fairview Township', county: 'Luzerne County', kind: 'township' },
    { state: 'PA', name: 'Fairview Township', county: 'Mercer County', kind: 'township' },
    { state: 'PA', name: 'Fairview Township', county: 'York County', kind: 'township' },
    // Penn Township: Berks, Butler, Centre, Chester, Clearfield, Cumberland, Huntingdon, Lancaster, Lycoming, Perry, Snyder, Westmoreland, York
    { state: 'PA', name: 'Penn Township', county: 'Butler County', kind: 'township' },
    { state: 'PA', name: 'Penn Township', county: 'Lancaster County', kind: 'township' },
    { state: 'PA', name: 'Penn Township', county: 'Westmoreland County', kind: 'township' },
    { state: 'PA', name: 'Penn Township', county: 'York County', kind: 'township' },
    // Redbank Township: Armstrong, Clarion
    { state: 'PA', name: 'Redbank Township', county: 'Armstrong County', kind: 'township' },
    { state: 'PA', name: 'Redbank Township', county: 'Clarion County', kind: 'township' },
    // Unique township in PA
    { state: 'PA', name: 'Cranberry Example Township', county: 'Butler County', kind: 'township' },
  ]);

  it('detects multi-county body names across Pennsylvania townships', () => {
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Clay Township')).toBe(true);
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Fairview Township')).toBe(true);
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Penn Township')).toBe(true);
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Redbank Township')).toBe(true);
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Township of Redbank')).toBe(true);
    expect(countiesForBodyName(paIndex, 'PA', 'Redbank Township')).toEqual([
      'armstrong',
      'clarion',
    ]);
    expect(isMultiCountyBodyName(paIndex, 'PA', 'Cranberry Example Township')).toBe(false);
    expect(normalizeCountyToken('County of Clarion')).toBe('clarion');
  });

  it('accepts Clay Township (Butler) only when page text mentions Butler County or uses a proven host', () => {
    const pageWithoutCounty =
      'Clay Township Board of Supervisors: Avery Sample, Chair; Drew Fixture, Vice Chair; Riley Example, Supervisor.';
    const missing = verifySameNameCountyPage({
      state: 'PA',
      bodyName: 'Clay Township',
      targetCounty: 'Butler County',
      pageUrl: 'https://claytownship.example.org/supervisors',
      pageText: pageWithoutCounty,
      sameNameIndex: paIndex,
    });
    expect(missing).toMatchObject({
      accepted: false,
      ambiguousInState: true,
      reason: 'missing_county_proof',
    });

    const wrongCounty = verifySameNameCountyPage({
      state: 'PA',
      bodyName: 'Clay Township',
      targetCounty: 'Butler County',
      pageUrl: 'https://claytownship.example.org/supervisors',
      pageText: `${pageWithoutCounty} Located in Lancaster County, Pennsylvania.`,
      sameNameIndex: paIndex,
    });
    expect(wrongCounty).toMatchObject({
      accepted: false,
      ambiguousInState: true,
      reason: 'conflicting_county',
      conflictingCounties: ['lancaster'],
    });

    const rightCounty = verifySameNameCountyPage({
      state: 'PA',
      bodyName: 'Clay Township',
      targetCounty: 'Butler County',
      pageUrl: 'https://claytownship.example.org/supervisors',
      pageText: `${pageWithoutCounty} Serving Butler County, Pennsylvania.`,
      sameNameIndex: paIndex,
    });
    expect(rightCounty).toMatchObject({
      accepted: true,
      ambiguousInState: true,
      reason: 'county_mentioned',
      countyMentioned: true,
    });

    const provenHost = verifySameNameCountyPage({
      state: 'PA',
      bodyName: 'Clay Township',
      targetCounty: 'Butler County',
      pageUrl: 'https://www.butlercountypa.gov/clay-township',
      pageText: pageWithoutCounty,
      sameNameIndex: paIndex,
      provenHosts: new Set(['butlercountypa.gov']),
    });
    expect(provenHost).toMatchObject({
      accepted: true,
      ambiguousInState: true,
      reason: 'proven_host',
      hostProven: true,
    });
  });

  it('guards Fairview Township across Erie, York, and Butler counties', () => {
    const yorkPage =
      'Fairview Township, York County PA. Board of Supervisors: Morgan Placeholder, Jordan Sample, Taylor Example.';
    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Fairview Township',
        targetCounty: 'Erie',
        pageUrl: 'https://fairviewtwp.example.org/board',
        pageText: yorkPage,
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: false,
      reason: 'conflicting_county',
      conflictingCounties: ['york'],
    });

    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Fairview Township',
        targetCounty: 'York',
        pageUrl: 'https://fairviewtwp.example.org/board',
        pageText: yorkPage,
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: true,
      reason: 'county_mentioned',
    });
  });

  it('guards Penn Township across Lancaster, Westmoreland, and York counties', () => {
    const ungrounded =
      'Penn Township Board of Commissioners: Casey Sample, Alex Fixture, Jamie Example.';
    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Penn Township',
        targetCounty: 'Westmoreland County',
        pageUrl: 'https://penntwp.example.org/commissioners',
        pageText: ungrounded,
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: false,
      reason: 'missing_county_proof',
    });

    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Penn Township',
        targetCounty: 'Westmoreland County',
        pageUrl: 'https://board.penntwp-westmoreland.example.gov/members',
        pageText: ungrounded,
        sameNameIndex: paIndex,
        provenHosts: new Set(['penntwp-westmoreland.example.gov']),
      }),
    ).toMatchObject({
      accepted: true,
      reason: 'proven_host',
    });
  });

  it('guards Redbank Township between Armstrong County and Clarion County', () => {
    const clarionText =
      'Redbank Township (County of Clarion) Supervisors: Avery Example, Drew Sample, Riley Placeholder.';
    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Redbank Township',
        targetCounty: 'Armstrong County',
        pageUrl: 'https://clarioncountyato.example.org/redbank-township',
        pageText: clarionText,
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: false,
      reason: 'conflicting_county',
      conflictingCounties: ['clarion'],
    });

    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Redbank Township',
        targetCounty: 'Clarion County',
        pageUrl: 'https://clarioncountyato.example.org/redbank-township',
        pageText: clarionText,
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: true,
      reason: 'county_mentioned',
    });

    // Even a proven host is rejected if the page explicitly names only the other county.
    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Redbank Township',
        targetCounty: 'Armstrong County',
        pageUrl: 'https://armstrong.example.gov/redbank',
        pageText: 'Redbank Township in Clarion County supervisors: Avery Example.',
        sameNameIndex: paIndex,
        provenHosts: new Set(['armstrong.example.gov']),
      }),
    ).toMatchObject({
      accepted: false,
      reason: 'conflicting_county',
    });
  });

  it('accepts unique in-state body names without requiring county mention and matches subdomains', () => {
    expect(
      verifySameNameCountyPage({
        state: 'PA',
        bodyName: 'Cranberry Example Township',
        targetCounty: 'Butler County',
        pageUrl: 'https://cranberryexample.example.org/board',
        pageText: 'Cranberry Example Township Supervisors: Avery Sample.',
        sameNameIndex: paIndex,
      }),
    ).toMatchObject({
      accepted: true,
      ambiguousInState: false,
      reason: 'unique_in_state',
    });

    expect(
      isProvenCountyOrMunicipalHost(
        'https://records.clarioncounty.example.gov/townships',
        new Set(['www.clarioncounty.example.gov']),
      ),
    ).toBe(true);
    expect(
      isProvenCountyOrMunicipalHost(
        'https://notclarioncounty.example.gov/townships',
        new Set(['clarioncounty.example.gov']),
      ),
    ).toBe(false);
  });
});
