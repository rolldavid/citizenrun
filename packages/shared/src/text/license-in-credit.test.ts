import { describe, expect, it } from 'vitest';
import { PhotoRecordSchema } from '../bundle/schemas.ts';
import { licenseInCredit } from './license-in-credit.ts';

describe('licenseInCredit', () => {
  it('says a public licence by its id', () => {
    for (const id of ['CC-BY-4.0', 'CC BY 4.0', 'CC0-1.0', 'CC-BY-SA-3.0']) {
      expect(licenseInCredit('Fixture Author', id)).toEqual({ kind: 'id', id });
    }
  });

  it('says the public domain in words, and only once', () => {
    for (const id of ['LicenseRef-PD', 'LicenseRef-PD-USGov']) {
      expect(licenseInCredit('Fixture Author', id)).toEqual({ kind: 'publicDomain' });
      expect(licenseInCredit('Fixture Author · Public domain', id)).toEqual({ kind: 'none' });
    }
  });

  it('never shows an id of the data itself, and says nothing where there is none', () => {
    for (const id of PhotoRecordSchema.shape.license.options) {
      expect(JSON.stringify(licenseInCredit('Fixture Author', id)), id).not.toContain('LicenseRef');
    }
    expect(licenseInCredit('Fixture Author', 'LicenseRef-Released')).toEqual({ kind: 'none' });
    expect(licenseInCredit('Fixture Author', null)).toEqual({ kind: 'none' });
  });
});
