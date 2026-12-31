import { describe, expect, it } from 'vitest';
import {
  PHOTO_EXCLUDED_STATES,
  computePhotoLaneCoverage,
  isCopyrightRestrictedPage,
} from './photo-lane-coverage.ts';

describe('DN-86 photo lane coverage metric', () => {
  it('computes knownFreePicturesShown / knownFreePictures and never counts missing free pictures as gaps', () => {
    expect(PHOTO_EXCLUDED_STATES).toEqual(['FL', 'CA']);

    const report = computePhotoLaneCoverage([
      {
        officeKey: 'pa-school-1',
        state: 'PA',
        officeType: 'school-board',
        hasKnownFreePicture: true,
        freePictureShown: true,
      },
      {
        officeKey: 'pa-school-2',
        state: 'PA',
        officeType: 'school-board',
        hasKnownFreePicture: true,
        freePictureShown: false,
      },
      {
        officeKey: 'pa-school-3',
        state: 'PA',
        officeType: 'school-board',
        hasKnownFreePicture: false,
        freePictureShown: false,
      },
      {
        officeKey: 'tx-city-1',
        state: 'TX',
        officeType: 'city-council',
        hasKnownFreePicture: true,
        freePictureShown: true,
      },
      {
        officeKey: 'tx-city-2',
        state: 'TX',
        officeType: 'city-council',
        hasKnownFreePicture: false,
        freePictureShown: false,
      },
    ]);

    expect(report.overall).toEqual({
      totalOffices: 5,
      knownFreePictures: 3,
      knownFreePicturesShown: 2,
      gapCount: 1,
      withoutKnownFreePicture: 2,
      excludedByStateReview: 0,
      excludedByCopyrightNotice: 0,
      share: 2 / 3,
    });
    expect(report.byState['PA']).toMatchObject({
      totalOffices: 3,
      knownFreePictures: 2,
      knownFreePicturesShown: 1,
      gapCount: 1,
      withoutKnownFreePicture: 1,
      share: 0.5,
    });
    expect(report.byState['TX']).toMatchObject({
      totalOffices: 2,
      knownFreePictures: 1,
      knownFreePicturesShown: 1,
      gapCount: 0,
      withoutKnownFreePicture: 1,
      share: 1,
    });
  });

  it('returns share: null when knownFreePictures is 0', () => {
    const report = computePhotoLaneCoverage([
      {
        officeKey: 'ia-school-1',
        state: 'IA',
        hasKnownFreePicture: false,
        freePictureShown: false,
      },
    ]);

    expect(report.overall.knownFreePictures).toBe(0);
    expect(report.overall.gapCount).toBe(0);
    expect(report.overall.share).toBeNull();
  });

  it('excludes FL and CA official portrait pages pending legal review and filters copyright-notice pages', () => {
    expect(isCopyrightRestrictedPage('Copyright 2026 City of Sample')).toBe(true);
    expect(isCopyrightRestrictedPage('© Sample Town. All rights reserved.')).toBe(true);
    expect(isCopyrightRestrictedPage('Public domain photo')).toBe(false);

    const report = computePhotoLaneCoverage([
      // FL official portrait pages (excluded pending legal review)
      {
        officeKey: 'fl-city-1',
        state: 'FL',
        hasKnownFreePicture: true,
        freePictureShown: false,
        isOfficialPortraitPage: true,
        sourceRightsNotice: 'Copyright',
      },
      // CA official portrait pages (excluded pending legal review)
      {
        officeKey: 'ca-school-1',
        state: 'CA',
        hasKnownFreePicture: true,
        freePictureShown: false,
        isOfficialPortraitPage: true,
        sourceRightsNotice: null,
      },
      // Non-FL/CA page that explicitly carries a copyright notice -> excluded by copyright filter
      {
        officeKey: 'oh-city-1',
        state: 'OH',
        hasKnownFreePicture: true,
        freePictureShown: false,
        isOfficialPortraitPage: true,
        sourceRightsNotice: '© 2026 Sample City',
      },
      // Non-official-portrait Wikimedia Commons free photo in CA is still eligible
      {
        officeKey: 'ca-house-1',
        state: 'CA',
        hasKnownFreePicture: true,
        freePictureShown: true,
        isOfficialPortraitPage: false,
        sourceRightsNotice: null,
      },
    ]);

    expect(report.excludedStates).toEqual(['CA', 'FL']);
    expect(report.overall).toEqual({
      totalOffices: 4,
      knownFreePictures: 1,
      knownFreePicturesShown: 1,
      gapCount: 0,
      withoutKnownFreePicture: 0,
      excludedByStateReview: 2,
      excludedByCopyrightNotice: 1,
      share: 1,
    });
    expect(report.byState['FL']).toMatchObject({
      totalOffices: 1,
      knownFreePictures: 0,
      excludedByStateReview: 1,
      gapCount: 0,
      share: null,
    });
    expect(report.byState['OH']).toMatchObject({
      totalOffices: 1,
      knownFreePictures: 0,
      excludedByCopyrightNotice: 1,
      gapCount: 0,
      share: null,
    });
  });
});
