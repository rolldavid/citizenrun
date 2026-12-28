import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  canonicalUrlKey,
  isOfficialPlaceHost,
  isSocialOrDisallowedContactUrl,
  parseCivicPatchCouncilPagesCsv,
  parseCivicPatchJurisdictionsYaml,
  parseCivicPatchPeopleYaml,
  parseCivicPatchTarGz,
  parseCivicPatchWebsitesCsv,
  selectUniqueNonSocialContactUrl,
} from './civicpatch.ts';

describe('CivicPatch host verification and candidate parsers', () => {
  it('accepts official place hosts and rejects social, portal, county, and COG hosts', () => {
    // Verified official municipal hosts (including migrated .gov domains and established initials)
    expect(
      isOfficialPlaceHost('https://elcerrito.gov/113/City-Council', 'City Of El Cerrito', 'CA'),
    ).toBe(true);
    expect(isOfficialPlaceHost('https://huronca.gov/city-council/', 'City Of Huron', 'CA')).toBe(
      true,
    );
    expect(
      isOfficialPlaceHost('https://www.alhambraca.gov/297/City-Council', 'City Of Alhambra', 'CA'),
    ).toBe(true);
    expect(isOfficialPlaceHost('townofarriba.colorado.gov', 'Arriba town', 'CO')).toBe(true);
    expect(isOfficialPlaceHost('cityoflcf.org', 'La Cañada Flintridge city', 'CA')).toBe(true);
    expect(isOfficialPlaceHost('gmfco.us', 'Green Mountain Falls town', 'CO')).toBe(true);
    expect(isOfficialPlaceHost('californiacity-ca.gov', 'California City city', 'CA')).toBe(true);
    expect(isOfficialPlaceHost('paloalto.gov', 'Palo Alto city', 'CA')).toBe(true);
    expect(
      isOfficialPlaceHost('https://www.adamscountyco.gov/commissioners', 'Adams County', 'CO'),
    ).toBe(true);

    // Rejected non-official, social, bare state portal, COG, and wrong-county hosts
    expect(isOfficialPlaceHost('facebook.com', 'Blanca town', 'CO')).toBe(false);
    expect(isOfficialPlaceHost('https://www.facebook.com/townofcrook', 'Crook town', 'CO')).toBe(
      false,
    );
    expect(isOfficialPlaceHost('colorado.gov', 'Collbran town', 'CO')).toBe(false);
    expect(isOfficialPlaceHost('ca.gov', 'Huron city', 'CA')).toBe(false);
    expect(isOfficialPlaceHost('kerncog.org', 'Maricopa city', 'CA')).toBe(false);
    expect(isOfficialPlaceHost('bacacountyco.gov', 'Campo town', 'CO')).toBe(false);
    expect(isOfficialPlaceHost('crowleycounty.colorado.gov', 'Crowley town', 'CO')).toBe(false);
    expect(isOfficialPlaceHost('https://unrelated-city.gov/council', 'City Of Walnut', 'CA')).toBe(
      false,
    );
  });

  it('parses CivicPatch website candidates CSV while filtering out non-place hosts', () => {
    const csv = [
      'state,unit,census_site,site_in_civicpatch_list',
      'CA,Palo Alto city,cityofpaloalto.org,paloalto.gov',
      'CA,Maricopa city,,kerncog.org',
      'CO,Arriba town,,townofarriba.colorado.gov',
      'CO,Blanca town,user.gojade.org,facebook.com',
      'CO,Collbran town,townofcollbran.us,colorado.gov',
      'CO,Campo town,campo.web.officelive.com,bacacountyco.gov',
      'CO,Green Mountain Falls town,gmfco.us,greenmountainfalls.colorado.gov',
    ].join('\n');

    expect(parseCivicPatchWebsitesCsv(csv)).toEqual([
      { state: 'CA', unit: 'Palo Alto city', site: 'https://paloalto.gov/' },
      { state: 'CO', unit: 'Arriba town', site: 'https://townofarriba.colorado.gov/' },
      {
        state: 'CO',
        unit: 'Green Mountain Falls town',
        site: 'https://greenmountainfalls.colorado.gov/',
      },
    ]);
  });

  it('parses CivicPatch council pages CSV and verifies both directory path and place host', () => {
    const csv = [
      'state,census_id,unit,census_site,council_page',
      'CA,100656,City Of El Cerrito,elcerrito.org,https://elcerrito.gov/113/City-Council',
      'CA,100665,City Of Huron,,https://huronca.gov/city-council/',
      'CA,100696,Town Of Ross,townofross.org,https://www.townofrossca.gov/directory',
      'CA,100699,City Of Fake,,https://facebook.com/city-council',
      'CA,100700,City Of Other,,https://unrelated.gov/city-council',
    ].join('\n');

    expect(parseCivicPatchCouncilPagesCsv(csv)).toEqual([
      {
        state: 'CA',
        censusId: '100656',
        unit: 'City Of El Cerrito',
        councilPage: 'https://elcerrito.gov/113/City-Council',
      },
      {
        state: 'CA',
        censusId: '100665',
        unit: 'City Of Huron',
        councilPage: 'https://huronca.gov/city-council/',
      },
    ]);
  });
});

function ustarArchive(
  entries: readonly { readonly path: string; readonly content: string }[],
): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.content, 'utf8');
    const header = Buffer.alloc(512, 0);
    header.write(entry.path, 0, Math.min(entry.path.length, 100), 'utf8');
    header.write('0000644\0', 100, 8, 'ascii');
    header.write('0000000\0', 108, 8, 'ascii');
    header.write('0000000\0', 116, 8, 'ascii');
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
    header.write('00000000000\0', 136, 12, 'ascii');
    header.write('        ', 148, 8, 'ascii');
    header.write('0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += header[i] ?? 0;
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    blocks.push(header, body);
    const pad = (512 - (body.length % 512)) % 512;
    if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
  }
  blocks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(blocks));
}

describe('CivicPatch CC0 lead archive parsers', () => {
  it('parses jurisdictions YAML and skips inactive entries', () => {
    const yml = `
jurisdictions:
  - id: ocd-jurisdiction/country:us/state:me/place:portland/government
    name: Portland city
    geoid: "2360545"
    url: https://www.portlandmaine.gov/
  - id: ocd-jurisdiction/country:us/state:me/place:old_town/government
    name: Old Town city
    status: inactive
    url: https://old-town.org/
`;
    const map = parseCivicPatchJurisdictionsYaml(yml, 'ME');
    expect(map.size).toBe(1);
    expect(map.get('ocd-jurisdiction/country:us/state:me/place:portland/government')).toEqual({
      id: 'ocd-jurisdiction/country:us/state:me/place:portland/government',
      state: 'ME',
      name: 'Portland city',
      unitName: 'Portland',
      unitKind: 'city',
      geoid: '2360545',
      website: 'https://www.portlandmaine.gov/',
    });
  });

  it('drops personal contact fields, excludes managers/unmatched, and keeps only single-person non-social URLs', () => {
    const jurisdictions = parseCivicPatchJurisdictionsYaml(
      `
jurisdictions:
  - id: ocd-jurisdiction/country:us/state:nh/county:belknap/government
    name: Belknap County
    url: https://www.belknapcounty.gov/
`,
      'NH',
    );
    const peopleYaml = `
- id: p1
  name: Alice Example
  emails: [alice@example.org]
  phones: ["603-555-0101"]
  image: https://www.belknapcounty.gov/alice.jpg
  urls:
    - https://www.belknapcounty.gov/220/County-Commissioners
    - https://www.belknapcounty.gov/m/directory/employee?eid=7
  source_urls:
    - https://www.belknapcounty.gov/220/County-Commissioners
  roles:
    - name: Chair, District 1
      role_id: chair
      jurisdiction_ocdid: ocd-jurisdiction/country:us/state:nh/county:belknap/government
      division_ocdid: ocd-division/country:us/state:nh/county:belknap/council_district:1
      end_date: "2028-12-31"
- id: p2
  name: Bob Sample
  emails: [bob@example.org]
  phones: ["603-555-0102"]
  urls:
    - https://www.belknapcounty.gov/220/County-Commissioners/
    - https://www.facebook.com/bobsample
    - https://x.com/bobsample
  source_urls:
    - https://www.belknapcounty.gov/220/County-Commissioners
  roles:
    - name: Commissioner, District 2
      role_id: member
      jurisdiction_ocdid: ocd-jurisdiction/country:us/state:nh/county:belknap/government
      division_ocdid: ocd-division/country:us/state:nh/county:belknap/council_district:2
      end_date: "2028"
- id: p3
  name: Dana Staff
  source_urls:
    - https://www.belknapcounty.gov/220/County-Commissioners
  roles:
    - name: County Manager
      role_id: county-manager
      jurisdiction_ocdid: ocd-jurisdiction/country:us/state:nh/county:belknap/government
- id: p4
  name: Eve Unmatched
  source_urls:
    - https://www.belknapcounty.gov/220/County-Commissioners
  roles:
    - name: Unmatched
      role_id: unmatched
      jurisdiction_ocdid: ocd-jurisdiction/country:us/state:nh/county:belknap/government
`;
    const leads = parseCivicPatchPeopleYaml(peopleYaml, 'NH', 'county_belknap', jurisdictions);
    expect(leads).toHaveLength(2);
    expect(leads[0]).toMatchObject({
      state: 'NH',
      unitName: 'Belknap',
      unitKind: 'county',
      personName: 'Alice Example',
      seat: 'District 1',
      leadEndYear: 2028,
      uniqueContactUrl: 'https://www.belknapcounty.gov/m/directory/employee?eid=7',
    });
    // Bob's shared council URL and social URLs (Facebook, X) are excluded.
    expect(leads[1]?.uniqueContactUrl).toBeNull();
    // Ensure no raw email/phone/image field exists on any lead.
    expect(JSON.stringify(leads)).not.toContain('alice@example.org');
    expect(JSON.stringify(leads)).not.toContain('603-555-0101');
    expect(JSON.stringify(leads)).not.toContain('alice.jpg');
  });

  it('supports legacy office-object people entries and rejects social/banned contact hosts', () => {
    const legacyYaml = `
- id: leg1
  name: Grace Legacy
  urls:
    - https://www.cityofventura.ca.gov/directory.aspx?EID=409
  source_urls:
    - https://www.cityofventura.ca.gov/712/City-Council
  jurisdiction_ocdid: ocd-jurisdiction/country:us/state:ca/place:ventura/government
  office:
    name: Mayor
    division_ocdid: ocd-division/country:us/state:ca/place:ventura/council_district:4
  end_date: "2028-12"
`;
    const leads = parseCivicPatchPeopleYaml(legacyYaml, 'CA', 'place_ventura');
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      unitName: 'Ventura',
      personName: 'Grace Legacy',
      roleName: 'Mayor',
      seat: 'District 4',
      leadEndDate: '2028-12',
      leadEndYear: 2028,
      uniqueContactUrl: 'https://www.cityofventura.ca.gov/directory.aspx?EID=409',
    });

    for (const bad of [
      'https://facebook.com/mayor',
      'https://x.com/mayor',
      'https://twitter.com/mayor',
      'https://www.instagram.com/mayor',
      'https://www.linkedin.com/in/mayor',
      'https://youtube.com/@mayor',
      'https://tiktok.com/@mayor',
      'https://ballotpedia.org/Jane_Doe',
    ]) {
      expect(isSocialOrDisallowedContactUrl(bad), bad).toBe(true);
    }

    const counts = new Map<string, number>([
      [canonicalUrlKey('https://town.gov/shared') ?? '', 2],
      [canonicalUrlKey('https://town.gov/member/ann') ?? '', 1],
    ]);
    expect(
      selectUniqueNonSocialContactUrl(
        ['https://town.gov/shared/', 'https://town.gov/member/ann'],
        counts,
        'https://town.gov/',
      ),
    ).toBe('https://town.gov/member/ann');
  });

  it('streams and parses a gzipped tar archive in memory', async () => {
    const tarGz = ustarArchive([
      {
        path: 'open-data-main/data_source/mi/local/jurisdictions.yml',
        content: `jurisdictions:\n  - id: ocd-jurisdiction/country:us/state:mi/place:adrian/government\n    name: Adrian city\n    url: https://www.adriancity.com/\n`,
      },
      {
        path: 'open-data-main/data/mi/local/place_adrian.yml',
        content: `- id: m1\n  name: Angela Sword Heath\n  source_urls:\n    - https://www.adriancity.com/government/city_commission/\n  urls:\n    - https://www.adriancity.com/commission/angela-heath\n  roles:\n    - name: Mayor\n      role_id: mayor\n      jurisdiction_ocdid: ocd-jurisdiction/country:us/state:mi/place:adrian/government\n      end_date: "2027"\n`,
      },
    ]);
    const parsed = await parseCivicPatchTarGz(Readable.from([tarGz]), { states: ['MI'] });
    expect(parsed.leadsByState['MI']).toHaveLength(1);
    expect(parsed.leadsByState['MI']?.[0]).toMatchObject({
      unitName: 'Adrian',
      unitKind: 'city',
      personName: 'Angela Sword Heath',
      leadEndYear: 2027,
      uniqueContactUrl: 'https://www.adriancity.com/commission/angela-heath',
    });
  });
});
