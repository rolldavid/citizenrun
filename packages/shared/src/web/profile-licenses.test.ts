import { describe, expect, it } from 'vitest';
import { PhotoRecordSchema } from '../bundle/schemas.ts';
import { isPreviewSafeLicense } from './preview-licenses.ts';
import { isProfileOnlyLicense } from './profile-licenses.ts';

describe('isProfileOnlyLicense', () => {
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
});
