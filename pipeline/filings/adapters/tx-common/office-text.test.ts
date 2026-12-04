import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { txParseContext } from '../tx-sos/__fixtures__/zz-parse-context.fixtures.ts';
import {
  TX_OFFICE_RULES,
  districtNumber,
  matchTxRule,
  normaliseTxOfficeText,
  resolveTxOffice,
  txCounty,
} from './office-text.ts';

describe('normaliseTxOfficeText', () => {
  it('normalises punctuation and case', () => {
    expect(normaliseTxOfficeText('State Rep., Dist. 12')).toBe('STATE REP DIST 12');
    expect(normaliseTxOfficeText('  Tax Assessor-Collector  ')).toBe('TAX ASSESSOR COLLECTOR');
    expect(normaliseTxOfficeText('U.S. Representative,\tCongressional District 7')).toBe(
      'U S REPRESENTATIVE CONGRESSIONAL DISTRICT 7',
    );
    // NFKC: a full-width digit is the digit.
    expect(normaliseTxOfficeText('District １２')).toBe('DISTRICT 12');
  });
});

describe('districtNumber', () => {
  it('district numbers lose leading zeros', () => {
    expect(districtNumber('DISTRICT 012')).toBe('12');
    expect(districtNumber('Precinct 007')).toBe('7');
    expect(districtNumber('Pct. 3')).toBe('3');
    expect(districtNumber('Dist 40')).toBe('40');
    expect(districtNumber('Place 0')).toBe('0');
  });

  it('is null without a number after a district word', () => {
    expect(districtNumber('District Clerk')).toBeNull();
    expect(districtNumber('Governor')).toBeNull();
    expect(districtNumber('12')).toBeNull();
  });
});

describe('the rules', () => {
  it('the first rule wins', () => {
    const text = 'PRECINCT CHAIR COUNTY CHAIR';
    const matching = TX_OFFICE_RULES.filter((rule) => rule.test.test(text)).map((rule) => rule.id);
    expect(matching).toEqual(['precinct-chair', 'county-chair']);
    expect(matchTxRule(text)?.id).toBe('precinct-chair');
  });

  it('have unique ids and no judicial office', () => {
    const ids = TX_OFFICE_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const text of ['JUSTICE SUPREME COURT PLACE 2', 'DISTRICT JUDGE 11TH JUDICIAL DISTRICT']) {
      expect(matchTxRule(text)).toBeNull();
    }
  });
});

describe('txCounty', () => {
  it('finds a county by its name with or without "County"', () => {
    for (const name of ['Harris', 'Harris County', 'HARRIS COUNTY', ' harris  county ']) {
      expect(txCounty(name, txParseContext)?.key).toBe('census:175891');
    }
  });

  it('is null for the state, an unknown name and a null name', () => {
    expect(txCounty('Texas', txParseContext)).toBeNull();
    expect(txCounty('Fixture County', txParseContext)).toBeNull();
    expect(txCounty(null, txParseContext)).toBeNull();
  });
});

describe('resolveTxOffice', () => {
  const harris = txCounty('Harris County', txParseContext);

  it('places a county office only with its county', () => {
    const row = fixtureFilingRow({
      office_text: 'Sheriff',
      district_text: null,
      jurisdiction_text: 'Harris County',
    });
    expect(resolveTxOffice(row, txParseContext, harris)).toBe('tx-harris-county-sheriff');
    expect(resolveTxOffice(row, txParseContext, null)).toBeNull();
  });

  it('places a precinct chair on the county party of the row', () => {
    const row = fixtureFilingRow({
      office_text: 'Precinct Chair',
      district_text: 'Precinct 0012',
      jurisdiction_text: 'Harris County',
      party: 'republican',
    });
    expect(resolveTxOffice(row, txParseContext, harris)).toBe(
      'tx-harris-county-republican-party-precinct-chair',
    );
    expect(resolveTxOffice({ ...row, party: null }, txParseContext, harris)).toBeNull();
    expect(resolveTxOffice({ ...row, party: 'libertarian' }, txParseContext, harris)).toBeNull();
  });

  it('takes a district number written alone in the district column', () => {
    const row = fixtureFilingRow({
      office_text: 'State Senator',
      district_text: '015',
      jurisdiction_text: 'Texas',
    });
    expect(resolveTxOffice(row, txParseContext, null)).toBe('tx-texas-state-senate-district-15');
  });

  it('a commissioner precinct the county does not have gives null', () => {
    const row = fixtureFilingRow({
      office_text: 'County Commissioner',
      district_text: 'Precinct 9',
      jurisdiction_text: 'Harris County',
    });
    expect(resolveTxOffice(row, txParseContext, harris)).toBeNull();
  });
});
