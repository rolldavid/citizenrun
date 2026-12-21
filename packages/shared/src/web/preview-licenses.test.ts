import { describe, expect, it } from 'vitest';
import { isPreviewSafeLicense, PREVIEW_SAFE_LICENSES } from './preview-licenses.ts';

describe('isPreviewSafeLicense', () => {
  it('the public-domain and CC0 ids are safe', () => {
    expect(PREVIEW_SAFE_LICENSES).toEqual(['CC0-1.0', 'LicenseRef-PD', 'LicenseRef-PD-USGov']);
    for (const license of PREVIEW_SAFE_LICENSES) {
      expect(isPreviewSafeLicense(license), license).toBe(true);
    }
  });

  it('attribution licences, an empty id and no licence are not', () => {
    for (const license of ['CC-BY-4.0', 'CC-BY-SA-4.0', '', null]) {
      expect(isPreviewSafeLicense(license), String(license)).toBe(false);
    }
    // The ids are matched exactly, never by case or prefix.
    expect(isPreviewSafeLicense('cc0-1.0')).toBe(false);
    expect(isPreviewSafeLicense('LicenseRef-PD-USGov-extra')).toBe(false);
  });
});
