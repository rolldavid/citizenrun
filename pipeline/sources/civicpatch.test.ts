import { describe, expect, it } from 'vitest';
import {
  isOfficialPlaceHost,
  parseCivicPatchCouncilPagesCsv,
  parseCivicPatchWebsitesCsv,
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
