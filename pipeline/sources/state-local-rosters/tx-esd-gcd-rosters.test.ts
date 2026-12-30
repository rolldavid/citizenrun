import { describe, expect, it } from 'vitest';
import { loadVerifiedBoardSizes } from '../../stages/expand/board-sizes.ts';
import {
  hasMultiCountyEsdNameConflict,
  linkSdHolders,
  type SdDistrict,
  type SdHolderRow,
  type SdOffice,
  type SdUnit,
} from '../sd-rosters.ts';
import {
  SMITH_ESD_BOUNDARY_OWNER_GATE,
  SMITH_ESD_BOUNDARY_REFUSE_FABRICATED_OR_COPIED,
  TX_TRACKED_SPECIAL_DISTRICTS,
  ingestSmithCountyEsdBoundaryRelease,
  parseSmithCountyEsd2Board,
  reconcileTxSpecialDistrictRoster,
  type GeoJsonPolygonGeometry,
} from './tx-esd-gcd-rosters.ts';
import { rowCarriesContact } from './types.ts';

describe('Texas ESD & Groundwater Conservation District rules and rosters', () => {
  it('loads Panhandle Groundwater Conservation District (census:135353) with 9 seats and May 2027 stagger from data/board-size-rules/tx-esd-gcd-sizes.yaml', async () => {
    const file = await loadVerifiedBoardSizes();
    const pgcd = file.sizes.find(
      (r) =>
        r.state === 'TX' &&
        r.unit_key === 'census:135353' &&
        r.office_type_id === 'special-district-other',
    );
    expect(pgcd).toBeDefined();
    expect(pgcd?.seats).toBe(9);
    expect(pgcd?.schedule).toBe('tx_district_may_odd');
    expect(pgcd?.term_years).toBe(4);
    expect(pgcd?.groups).toEqual([
      { group: 'A', seats: 5, every: 4, first: 2025 },
      { group: 'B', seats: 4, every: 4, first: 2027 },
    ]);
  });

  it('prevents Bastrop-Travis Counties ESD 1 from ever merging with Bastrop County ESD 1', () => {
    expect(
      hasMultiCountyEsdNameConflict(
        'Bastrop-Travis Counties Emergency Services District No. 1',
        'Bastrop County Emergency Services District 1',
      ),
    ).toBe(true);
    expect(
      hasMultiCountyEsdNameConflict('Bastrop County ESD 1', 'Bastrop-Travis Counties ESD 1'),
    ).toBe(true);
    expect(
      hasMultiCountyEsdNameConflict(
        'Bastrop County Emergency Services District 1',
        'Bastrop County ESD 1',
      ),
    ).toBe(false);

    const units: readonly SdUnit[] = [
      {
        key: 'census:247010',
        name: 'Bastrop County Emergency Services District 1',
        countyGeoid: '48021',
      },
    ];
    const offices: readonly SdOffice[] = [
      {
        slug: 'tx-bastrop-esd-1',
        jurisdictionKey: 'census:247010',
        officeTypeId: 'fire-district-board',
        countyGeoid: '48021',
        inventory: 'modeled',
        label: null,
      },
    ];
    const districts: readonly SdDistrict[] = [
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '103226005',
        name: 'Bastrop County Emergency Services District No. 1',
        kind: 'Emergency Services District',
        county_geoids: ['48021'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '103226498',
        name: 'Bastrop-Travis Counties Emergency Services District No. 1',
        kind: 'Emergency Services District',
        county_geoids: ['48021', '48453'],
        website: null,
        website_quote: null,
        report_year: 2026,
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-entity.csv',
      },
    ];
    const holders: readonly SdHolderRow[] = [
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '103226005',
        district_name: 'Bastrop County Emergency Services District No. 1',
        full_name: 'Jordan Vale',
        first_name: 'Jordan',
        middle_name: null,
        last_name: 'Vale',
        suffix: null,
        title: 'President',
        seat: null,
        term_start: null,
        term_end: null,
        selection: null,
        report_year: 2026,
        as_of: '2026-03-01',
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
        quote: 'Bastrop County ESD 1, 2026, BrdMem, Jordan Vale, President',
        read_on: '2026-12-29',
      },
      {
        source: 'tx-spdpid',
        state: 'TX',
        district_id: '103226498',
        district_name: 'Bastrop-Travis Counties Emergency Services District No. 1',
        full_name: 'Morgan Hale',
        first_name: 'Morgan',
        middle_name: null,
        last_name: 'Hale',
        suffix: null,
        title: 'President',
        seat: null,
        term_start: null,
        term_end: null,
        selection: null,
        report_year: 2026,
        as_of: '2026-03-01',
        source_url: 'https://assets.comptroller.texas.gov/open-data-files/spdpid-related-party.csv',
        quote: 'Bastrop-Travis Counties ESD 1, 2026, BrdMem, Morgan Hale, President',
        read_on: '2026-12-29',
      },
    ];

    const linked = linkSdHolders({
      districts,
      holders,
      units,
      offices,
      today: '2026-12-29',
    });
    expect(linked.districtUnits.get('tx-spdpid:103226005')).toBe('census:247010');
    expect(linked.districtUnits.has('tx-spdpid:103226498')).toBe(false);
    expect(linked.links).toHaveLength(1);
    expect(linked.links[0]?.holder.full_name).toBe('Jordan Vale');
  });

  it('tracks Smith County ESD 2 Dec 31 VP departure, ignores holiday calendar letterhead, and accepts official GIS boundaries while refusing fabricated or copied geometry', () => {
    const portalHtml = `
      <div class="board-list">
        <div class="member-card"><h3 class="member-name">Jordan Vale</h3><p>President - District 1</p></div>
        <div class="member-card"><h3 class="member-name">Morgan Hale</h3><p>Vice President - District 2</p></div>
        <div class="member-card"><h3 class="member-name">Avery Stone</h3><p>Secretary - District 3</p></div>
        <div class="member-card"><h3 class="member-name">Casey Brook</h3><p>Treasurer - District 4</p></div>
        <div class="member-card"><h3 class="member-name">Quinn Park</h3><p>Commissioner - District 5</p></div>
        <div class="member-card"><h3 class="member-name">Rowan Cedar</h3><p>Fire Chief</p></div>
      </div>
    `;
    const departureNotice =
      'Service Recognition Resolution: Vice President Morgan Hale concludes board service on December 31, 2026.';
    const holidayLetterhead =
      'Proposed 2027 Holiday Calendar — Commissioners: Jordan Vale, Morgan Hale, Avery Stone, Casey Brook, Quinn Park';

    const makeSquare = (lon: number, lat: number): GeoJsonPolygonGeometry => ({
      type: 'Polygon',
      coordinates: [
        [
          [lon, lat],
          [lon + 0.05, lat],
          [lon + 0.05, lat + 0.05],
          [lon, lat + 0.05],
          [lon, lat],
        ],
      ],
    });

    // Without an official boundary release, geometry remains null (never fabricated).
    const beforeJan1 = parseSmithCountyEsd2Board({
      portalHtml,
      departureNoticeText: departureNotice,
      holidayLetterheadText: holidayLetterhead,
      readOn: '2026-12-29',
      sourceUrl:
        'https://smithcountyfire.community.diligentoneplatform.com/portal/members.aspx?id=16',
    });
    expect(SMITH_ESD_BOUNDARY_OWNER_GATE).toBe(false);
    expect(SMITH_ESD_BOUNDARY_REFUSE_FABRICATED_OR_COPIED).toBe(true);
    expect(beforeJan1.boundaryOwnerGatePreserved).toBe(false);
    expect(beforeJan1.boundaryRefuseFabricatedOrCopied).toBe(true);
    expect(beforeJan1.members).toHaveLength(5);
    expect(beforeJan1.members.map((m) => m.boundaryGeometry)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(beforeJan1.departingVicePresident).toEqual({
      fullName: 'Morgan Hale',
      effectiveEnd: '2026-12-31',
      letterheadIgnored: true,
    });
    expect(beforeJan1.rows).toHaveLength(5);

    // Verified official GIS boundary releases for ESD 1 (census:195700) and ESD 2 (census:247117) are accepted.
    const esd1Release = ingestSmithCountyEsdBoundaryRelease({
      targetUnitKey: 'census:195700',
      sourceUrl: 'https://gis.smith-county.com/opendata/esd1-single-member-districts.geojson',
      publishedOn: '2026-12-30',
      provenance: 'official_county_gis',
      features: [
        {
          districtNumber: 1,
          authorityUnitKey: 'census:195700',
          geometry: makeSquare(-95.4, 32.45),
        },
        {
          districtNumber: 2,
          authorityUnitKey: 'census:195700',
          geometry: makeSquare(-95.3, 32.45),
        },
      ],
    });
    expect(esd1Release.accepted).toBe(true);
    if (!esd1Release.accepted) return;
    const esd1Fingerprints = new Set(esd1Release.geometryFingerprints.values());

    const esd2OfficialRelease = {
      targetUnitKey: 'census:247117' as const,
      sourceUrl: 'https://gis.smith-county.com/opendata/esd2-single-member-districts.geojson',
      publishedOn: '2026-12-30',
      provenance: 'official_county_gis' as const,
      features: [
        {
          districtNumber: 1,
          authorityUnitKey: 'census:247117',
          geometry: makeSquare(-95.35, 32.25),
        },
        {
          districtNumber: 2,
          authorityUnitKey: 'census:247117',
          geometry: makeSquare(-95.25, 32.25),
        },
        {
          districtNumber: 3,
          authorityUnitKey: 'census:247117',
          geometry: makeSquare(-95.15, 32.25),
        },
        {
          districtNumber: 4,
          authorityUnitKey: 'census:247117',
          geometry: makeSquare(-95.35, 32.15),
        },
        {
          districtNumber: 5,
          authorityUnitKey: 'census:247117',
          geometry: makeSquare(-95.25, 32.15),
        },
      ],
    };
    const withOfficialBoundaries = parseSmithCountyEsd2Board({
      portalHtml,
      departureNoticeText: departureNotice,
      holidayLetterheadText: holidayLetterhead,
      officialBoundaryRelease: esd2OfficialRelease,
      otherAuthorityFingerprints: esd1Fingerprints,
      readOn: '2026-12-30',
      sourceUrl:
        'https://smithcountyfire.community.diligentoneplatform.com/portal/members.aspx?id=16',
    });
    expect(withOfficialBoundaries.boundaryRejectedReason).toBeNull();
    expect(withOfficialBoundaries.members.every((m) => m.boundaryGeometry !== null)).toBe(true);

    // Strictly refuses fabricated or approximate polygons.
    const fabricated = ingestSmithCountyEsdBoundaryRelease({
      ...esd2OfficialRelease,
      provenance: 'fabricated',
    });
    expect(fabricated).toMatchObject({
      accepted: false,
      reason: 'fabricated_or_approximate_refused',
    });

    // Strictly refuses untrusted / non-official GIS hosts.
    const untrustedHost = ingestSmithCountyEsdBoundaryRelease({
      ...esd2OfficialRelease,
      sourceUrl: 'https://unofficial-maps.example.invalid/esd2.geojson',
    });
    expect(untrustedHost).toMatchObject({
      accepted: false,
      reason: 'untrusted_source_host',
    });

    // Strictly refuses cross-authority copied geometry (both mismatched authority key and copied ESD 1 polygon).
    const crossAuthorityKey = ingestSmithCountyEsdBoundaryRelease({
      ...esd2OfficialRelease,
      features: [
        {
          districtNumber: 1,
          authorityUnitKey: 'census:195700',
          geometry: makeSquare(-95.35, 32.25),
        },
      ],
    });
    expect(crossAuthorityKey).toMatchObject({
      accepted: false,
      reason: 'cross_authority_copy_refused',
    });

    const copiedEsd1PolygonIntoEsd2 = parseSmithCountyEsd2Board({
      portalHtml,
      officialBoundaryRelease: {
        ...esd2OfficialRelease,
        features: [
          // Identical polygon copied from ESD 1:
          {
            districtNumber: 1,
            authorityUnitKey: 'census:247117',
            geometry: makeSquare(-95.4, 32.45),
          },
        ],
      },
      otherAuthorityFingerprints: esd1Fingerprints,
      readOn: '2026-12-30',
      sourceUrl:
        'https://smithcountyfire.community.diligentoneplatform.com/portal/members.aspx?id=16',
    });
    expect(copiedEsd1PolygonIntoEsd2.boundaryRejectedReason).toBe('cross_authority_copy_refused');
    expect(copiedEsd1PolygonIntoEsd2.members.every((m) => m.boundaryGeometry === null)).toBe(true);

    // On Jan 1, 2027: departed VP is no longer emitted as active.
    const afterJan1 = parseSmithCountyEsd2Board({
      portalHtml,
      departureNoticeText: departureNotice,
      holidayLetterheadText: holidayLetterhead,
      readOn: '2027-01-01',
      sourceUrl:
        'https://smithcountyfire.community.diligentoneplatform.com/portal/members.aspx?id=16',
    });
    expect(afterJan1.rows).toHaveLength(4);
    expect(afterJan1.rows.some((r) => r.holder?.full === 'Morgan Hale')).toBe(false);
    for (const r of afterJan1.rows) {
      expect(rowCarriesContact(r)).toBe(false);
    }
  });

  it('reconciles Rolling V Ranch WCID 3, Harris ESD 60, Orange ESDs, and Panhandle GCD safely', () => {
    // Rolling V Ranch WCID 3: provisional entity, holds expired 2026 terms while preserving 2028 terms.
    const wcid = reconcileTxSpecialDistrictRoster({
      authorityName: TX_TRACKED_SPECIAL_DISTRICTS.rollingVRanchWcid3.name,
      county: 'Wise',
      unitKey: null,
      comptrollerId: '103228207',
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      readOn: '2026-12-29',
      sourceUrl: 'https://www.rollingvranchwcid3.com/',
      members: [
        { name: 'Jordan Vale', role: 'President', termEnd: '2028-05' },
        { name: 'Morgan Hale', role: 'Vice President', termEnd: '2028-05' },
        { name: 'Avery Stone', role: 'Secretary', termEnd: '2028-05' },
        { name: 'Casey Brook', role: 'Assistant Secretary', termEnd: '2026-05' },
        { name: 'Quinn Park', role: 'Assistant Secretary', termEnd: '2026-05' },
      ],
    });
    expect(wcid.provisionalEntity).toBe(true);
    expect(wcid.activeRows).toHaveLength(3);
    expect(wcid.heldExpired).toEqual(['Casey Brook', 'Quinn Park']);

    // Orange ESD 3: holds incoming commissioner whose swearing-in is scheduled Jan 12, 2027.
    const orange3 = reconcileTxSpecialDistrictRoster({
      authorityName: TX_TRACKED_SPECIAL_DISTRICTS.orangeEsd3.name,
      county: 'Orange',
      unitKey: 'census:158195',
      comptrollerId: null,
      officeTitle: 'Emergency Services Commissioner',
      bodyName: 'Board of Emergency Services Commissioners',
      readOn: '2026-12-29',
      sourceUrl: 'https://ocesd3.net/meet-our-team/',
      members: [
        { name: 'Taylor Finch', role: 'President', termEnd: '2028-12-31' },
        {
          name: 'Devon Crest',
          role: 'Commissioner',
          termEnd: '2030-12-31',
          swornInOn: '2027-01-12',
        },
      ],
    });
    expect(orange3.activeRows).toHaveLength(1);
    expect(orange3.pendingQualification).toEqual(['Devon Crest']);

    // Panhandle GCD: refuses to invent precinct numbers from portrait order.
    const pgcd = reconcileTxSpecialDistrictRoster({
      authorityName: TX_TRACKED_SPECIAL_DISTRICTS.panhandleGcd.name,
      county: 'Carson',
      unitKey: 'census:135353',
      comptrollerId: '103226191',
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      readOn: '2026-12-29',
      sourceUrl: 'https://www.pgcd.us/board-of-directors',
      refuseOrderAsSeat: true,
      members: [
        { name: 'Riley Shaw', role: 'President' },
        { name: 'Skyler Moss', role: 'Director', seat: 'Precinct 9' },
      ],
    });
    expect(pgcd.activeRows[0]?.seat).toBeNull();
    expect(pgcd.activeRows[1]?.seat).toBe('Precinct 9');
  });
});
