import { describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { defaultTemplatesDir, listTemplateFiles, readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema, type StateTemplate } from '../../templates/schema.ts';
import { loadLocalContestRules } from '../contests/rules.ts';
import { foldUnitName, placeGroup } from '../contests/resolve.ts';
import { loadVerifiedBoardSizes, verifiedBoardSizesForState } from './board-sizes.ts';

async function loadStateTemplate(state: string): Promise<StateTemplate> {
  const files = await listTemplateFiles(defaultTemplatesDir());
  const entry = files.find((f) => f.state.toUpperCase() === state.toUpperCase());
  if (!entry) throw new Error(`missing template for ${state}`);
  return StateTemplateSchema.parse(parseYaml(await readTemplateFile(entry.path), entry.path));
}

describe('Virginia school board removals and verified sizes', () => {
  it('removes the 11 appointed school boards and Eastern Virginia Medical School without touching elected twins', async () => {
    const file = await loadVerifiedBoardSizes();
    const va = verifiedBoardSizesForState(file, 'VA');

    const expectedRemovals = [
      'census:118991', // Hanover County
      'census:207495', // Richmond County
      'census:211473', // Franklin City
      'census:160510', // Galax City
      'census:114570', // Hopewell City
      'census:122318', // Lynchburg City
      'census:119004', // Manassas Park City
      'census:213219', // Martinsville City
      'census:122338', // Poquoson City
      'census:122333', // Roanoke City
      'census:160513', // Salem City
      'census:140687', // Eastern Virginia Medical School
    ];
    for (const unitKey of expectedRemovals) {
      const entry = va.removals.get(`${unitKey}|school-board`);
      expect(entry, unitKey).toBeDefined();
      expect(entry?.reason, unitKey).toBe('appointed_not_elected');
    }

    // Elected twin jurisdictions must never be removed.
    for (const electedKey of ['census:119002', 'census:160498', 'census:114528']) {
      expect(va.removals.has(`${electedKey}|school-board`), electedKey).toBe(false);
    }

    // Verified sizes for Alleghany Highlands, Arlington, Manassas, and Williamsburg.
    expect(va.sizes.get('census:160493|school-board')?.seats).toBe(7);
    expect(va.sizes.get('census:207486|school-board')?.seats).toBe(5);
    expect(va.sizes.get('census:187874|school-board')?.seats).toBe(7);
    expect(va.sizes.get('census:213851|school-board')?.seats).toBe(5);
  });
});

describe('District-elected county and school boards', () => {
  it('splits Kentucky fiscal courts into per-district magistrate entries and corrects Lyon, Bullitt, and Green sizes', async () => {
    const ky = await loadStateTemplate('KY');
    const county = ky.government_types.find((gt) => gt.kind === 'county');
    expect(county).toBeDefined();
    const mags = (county?.offices ?? []).filter(
      (o) => o.office_type === 'county-commission' && o.key.includes('magistrates'),
    );
    expect(mags.map((o) => o.key)).toEqual([
      'magistrates-3',
      'magistrates-4',
      'magistrates-5',
      'magistrates-6',
      'magistrates-7',
      'magistrates-8',
      'simpson-magistrates',
      'mclean-magistrates',
    ]);
    expect(mags.every((o) => o.seats.arrangement === 'by_district')).toBe(true);

    const file = await loadVerifiedBoardSizes();
    const kySizes = verifiedBoardSizesForState(file, 'KY');
    expect(kySizes.sizes.get('census:105342|county-commission')?.seats).toBe(3); // Lyon
    expect(kySizes.sizes.get('census:165740|county-commission')?.seats).toBe(4); // Bullitt
    expect(kySizes.sizes.get('census:165755|county-commission')?.seats).toBe(5); // Green
  });

  it('splits Indiana county councils by district and at-large under IC 36-2-3-4 while keeping commissioners whole', async () => {
    const ind = await loadStateTemplate('IN');
    const county = ind.government_types.find((gt) => gt.kind === 'county');
    expect(county).toBeDefined();
    const councils = (county?.offices ?? []).filter((o) => o.office_type === 'county-commission');
    const byKey = new Map(councils.map((o) => [o.key, o]));

    expect(byKey.get('county-council')?.seats.arrangement).toBe('by_district');
    expect(byKey.get('county-council')?.seats.district_count?.value).toBe(4);
    expect(byKey.get('county-council-at-large')?.seats.arrangement).toBe('at_large');
    expect(byKey.get('county-council-at-large')?.seats.count?.value).toBe(3);
    expect(byKey.get('lake-county-council')?.seats.district_count?.value).toBe(7);
    expect(byKey.get('st-joseph-county-council')?.seats.district_count?.value).toBe(9);
    expect(byKey.get('st-joseph-county-council')?.seats.label_pattern).toBe('District {letter}');

    // Board of Commissioners stays whole (at_large county-executive).
    const comm = (county?.offices ?? []).find((o) => o.key === 'board-of-commissioners');
    expect(comm?.office_type).toBe('county-executive');
    expect(comm?.seats.arrangement).toBe('at_large');

    // St. Joseph County Council is 9 while its Board of Commissioners stays 3.
    const file = await loadVerifiedBoardSizes();
    const inSizes = verifiedBoardSizesForState(file, 'IN');
    expect(inSizes.sizes.get('census:103755|county-commission')?.seats).toBe(9);
    expect(inSizes.sizes.get('census:103755|county-executive')?.seats).toBe(3);
  });

  it('places Florida MEDSL school board contests by district in data/local-contests.yaml', async () => {
    const rules = await loadLocalContestRules();
    const flUnits = [
      {
        key: 'census:102110',
        kind: 'school_district' as const,
        name: 'Orange County School District',
        folded: foldUnitName('Orange County School District', []),
        countyGeoids: ['12095'],
        active: true,
      },
      {
        key: 'census:178624',
        kind: 'school_district' as const,
        name: 'Palm Beach County School District',
        folded: foldUnitName('Palm Beach County School District', []),
        countyGeoids: ['12099'],
        active: true,
      },
    ];
    const placedOrange = placeGroup(
      {
        source: 'medsl',
        officeText: 'ORANGE COUNTY SCHOOL BOARD MEMBER',
        districtText: '3',
        jurisdictionText: 'ORANGE',
        countyFips: '12095',
      },
      rules,
      flUnits,
      'FL',
    );
    expect(placedOrange).toMatchObject({ key: 'FL|census:102110|school-board|3' });

    const placedPalm = placeGroup(
      {
        source: 'medsl',
        officeText: 'SCHOOL BOARD MEMBER DISTRICT 5',
        districtText: null,
        jurisdictionText: 'PALM BEACH',
        countyFips: '12099',
      },
      rules,
      flUnits,
      'FL',
    );
    expect(placedPalm).toMatchObject({ key: 'FL|census:178624|school-board|5' });
  });
});

describe('Corrected municipal wards, county districts, and school boards', () => {
  it('models Camden (4+3), Elizabeth (6+3), Gloucester City (3+3), and other non-default NJ cities without duplicating the 2x3 default', async () => {
    const nj = await loadStateTemplate('NJ');
    const city = nj.government_types.find((gt) => gt.key === 'city');
    expect(city).toBeDefined();
    const byKey = new Map((city?.offices ?? []).map((o) => [o.key, o]));

    const defaultExcl = new Set(
      byKey.get('city-council-ward')?.applies_to?.exclude_unit_keys ?? [],
    );
    expect(defaultExcl.has('census:170146')).toBe(true); // Camden
    expect(defaultExcl.has('census:204933')).toBe(true); // Elizabeth
    expect(defaultExcl.has('census:170149')).toBe(true); // Gloucester City

    expect(byKey.get('camden-council-ward')?.seats.district_count?.value).toBe(4);
    expect(byKey.get('camden-council-at-large')?.seats.count?.value).toBe(3);
    expect(byKey.get('elizabeth-council-ward')?.seats.district_count?.value).toBe(6);
    expect(byKey.get('elizabeth-council-at-large')?.seats.count?.value).toBe(3);
    expect(byKey.get('gloucester-city-council-ward')?.seats.district_count?.value).toBe(3);
    expect(byKey.get('gloucester-city-council-at-large')?.seats.count?.value).toBe(3);
  });

  it('models Rockford IL (14 wards x 1, next April 2029) and Grayville IL (4 commissioners at-large, next 6 April 2027)', async () => {
    const il = await loadStateTemplate('IL');
    const muni = il.government_types.find((gt) => gt.kind === 'city');
    const byKey = new Map((muni?.offices ?? []).map((o) => [o.key, o]));

    const rockford = byKey.get('rockford-alderpersons');
    expect(rockford?.seats.arrangement).toBe('by_district');
    expect(rockford?.seats.district_count?.value).toBe(14);
    expect(rockford?.body_size?.value).toBe(14);

    const grayville = byKey.get('grayville-commissioners');
    expect(grayville?.seats.arrangement).toBe('at_large');
    expect(grayville?.seats.count?.value).toBe(4);
    expect(grayville?.body_size?.value).toBe(4);

    // Neither Rockford nor Grayville falls into the statutory two-per-ward alderperson tiers.
    for (const office of muni?.offices ?? []) {
      if (!office.key.startsWith('city-alderpersons-to-')) continue;
      const excl = new Set(office.applies_to?.exclude_unit_keys ?? []);
      expect(excl.has('census:102882'), office.key).toBe(true);
      expect(excl.has('census:162682'), office.key).toBe(true);
    }
    expect(grayville?.stagger).toEqual([{ group: 'A', seats: 4, every: 4, first: 2023 }]);
  });

  it('models Xenia OH (6 at-large council, no wards, no elected auditor/treasurer/law director), Richland One SC (4+3), and Rockingham/Goochland VA (5 districts)', async () => {
    const [oh, sc, va] = await Promise.all([
      loadStateTemplate('OH'),
      loadStateTemplate('SC'),
      loadStateTemplate('VA'),
    ]);

    const ohMuni = oh.government_types.find((gt) => gt.kind === 'city');
    const ohByKey = new Map((ohMuni?.offices ?? []).map((o) => [o.key, o]));
    expect(ohByKey.get('xenia-council-at-large')?.seats.count?.value).toBe(6);
    for (const excludedKey of [
      'city-council-at-large',
      'city-council-4-wards',
      'city-council-6-wards',
      'city-council-president',
      'city-auditor',
      'city-treasurer',
      'city-director-of-law',
    ]) {
      expect(
        ohByKey.get(excludedKey)?.applies_to?.exclude_unit_keys?.includes('census:194848'),
        excludedKey,
      ).toBe(true);
    }

    const scSchools = sc.government_types.find((gt) => gt.kind === 'school_district');
    const scByKey = new Map((scSchools?.offices ?? []).map((o) => [o.key, o]));
    expect(
      scByKey.get('richland-one-board-of-school-commissioners')?.seats.district_count?.value,
    ).toBe(4);
    expect(
      scByKey.get('richland-one-board-of-school-commissioners-at-large')?.seats.count?.value,
    ).toBe(3);

    const vaCounty = va.government_types.find((gt) => gt.kind === 'county');
    const vaByKey = new Map((vaCounty?.offices ?? []).map((o) => [o.key, o]));
    expect(vaByKey.get('rockingham-board-of-supervisors')?.seats.district_count?.value).toBe(5);
    expect(vaByKey.get('goochland-board-of-supervisors')?.seats.district_count?.value).toBe(5);
  });
});
