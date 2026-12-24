import { describe, expect, it } from 'vitest';
import { PhotoRecordSchema } from '../bundle/schemas.ts';
import { isProfileOnlyLicense, shareAlikeLicense } from './profile-licenses.ts';
import { isPreviewSafeLicense, PREVIEW_SAFE_LICENSES } from './preview-licenses.ts';

const SHARE_ALIKE = [
  'CC-BY-SA-2.0',
  'CC-BY-SA-3.0',
  'CC-BY-SA-3.0-DE',
  'CC-BY-SA-3.0-IGO',
  'CC-BY-SA-4.0',
  'CC-BY-NC-SA-4.0',
  // Ids typed by hand.
  'cc-by-sa-4.0',
  'CC BY-SA 4.0',
  'Attribution-ShareAlike 4.0',
  'GFDL-1.2-or-later',
];

describe('isProfileOnlyLicense', () => {
  it('every share-alike licence is for the profile only, however its id is spelled', () => {
    for (const license of SHARE_ALIKE) {
      expect(isProfileOnlyLicense(license), license).toBe(true);
      expect(isPreviewSafeLicense(license), license).toBe(false);
    }
  });

  it('attribution, public-domain and released licences, and no licence, are not', () => {
    for (const license of ['CC-BY-4.0', 'CC-BY-3.0', 'LicenseRef-Released', '', null]) {
      expect(isProfileOnlyLicense(license), String(license)).toBe(false);
    }
    for (const license of PREVIEW_SAFE_LICENSES) {
      expect(isProfileOnlyLicense(license), license).toBe(false);
    }
  });

  it('the share-alike licences are for the profile only, and no other licence a photo may have', () => {
    const profileOnly = PhotoRecordSchema.shape.license.options.filter((id) =>
      isProfileOnlyLicense(id),
    );
    expect(profileOnly).toEqual([
      'CC-BY-SA-1.0',
      'CC-BY-SA-2.0',
      'CC-BY-SA-2.5',
      'CC-BY-SA-3.0',
      'CC-BY-SA-4.0',
    ]);
    // A national port of one is share-alike too.
    expect(isProfileOnlyLicense('CC-BY-SA-3.0-DE')).toBe(true);
    expect(isProfileOnlyLicense('')).toBe(false);
    expect(isProfileOnlyLicense(null)).toBe(false);
  });

  it('neither a share-alike nor a released photo is safe in a preview', () => {
    const safe = PhotoRecordSchema.shape.license.options.filter((id) => isPreviewSafeLicense(id));
    expect(safe).toEqual(['CC0-1.0', 'LicenseRef-PD', 'LicenseRef-PD-USGov']);
  });

  it('every share-alike licence the bundle admits can be named and linked', () => {
    // One the page could not name and link would never be shown.
    for (const license of PhotoRecordSchema.shape.license.options.filter(isProfileOnlyLicense)) {
      expect(shareAlikeLicense(license), license).not.toBeNull();
    }
  });
});

describe('shareAlikeLicense', () => {
  it('names and links a Creative Commons share-alike licence', () => {
    expect(shareAlikeLicense('CC-BY-SA-4.0')).toEqual({
      id: 'CC-BY-SA-4.0',
      name: 'CC BY-SA 4.0',
      url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    });
    expect(shareAlikeLicense('CC-BY-SA-3.0-DE')).toEqual({
      id: 'CC-BY-SA-3.0-DE',
      name: 'CC BY-SA 3.0 DE',
      url: 'https://creativecommons.org/licenses/by-sa/3.0/de/',
    });
  });

  it('is null for a licence it cannot name', () => {
    for (const license of ['CC-BY-4.0', 'GFDL-1.2-or-later', 'CC-BY-SA', '', null]) {
      expect(shareAlikeLicense(license), String(license)).toBeNull();
    }
  });
});
