import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { StateHolidays } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import type { Computed, ContestRef, IsoDate } from '../types.ts';
import {
  coLocalCertification,
  ctMunicipalCertification,
  deSchoolCertification,
  flCountyCertification,
  gaLocalCertification,
  iaLocalCertification,
  inCertification,
  ksCountyCertification,
  kyLocalCertification,
  maStateCountyCertification,
  mdLocalCertification,
  meCountyCertification,
  moLocalCertification,
  mtLocalCertification,
  mtSchoolCertification,
  njLocalCertification,
  nmLocalCertification,
  nyGeneralCertification,
  okLocalCertification,
  orLocalCertification,
  paCountyCertification,
  scLocalCertification,
  tnLocalCertification,
  vtCountyCertification,
  waCountyCertification,
  wiCountyCertification,
  wyLocalCertification,
  wyStateCertification,
} from './statutory-certification.ts';

const QUOTE_LIMIT = FieldMetaRowSchema.shape.quote.unwrap().maxLength;
const general = (date: IsoDate): ContestRef => ({ date, kind: 'general', party: null });
const primary = (date: IsoDate): ContestRef => ({ date, kind: 'primary', party: 'DEM' });
const holidays =
  (state: string): StateHolidays =>
  (year) => ({ state, year, holidays: federalHolidays(year) });

describe('statutory certification dates', () => {
  const cases: readonly (readonly [string, Computed<IsoDate> | null, IsoDate, string])[] = [
    ['CO', coLocalCertification(general('2026-11-03')), '2026-11-25', 'C.R.S. 1-10-102(1)'],
    [
      'CT',
      ctMunicipalCertification(general('2025-11-04')),
      '2025-11-14',
      'Conn. Gen. Stat. § 9-320(a)',
    ],
    ['DE', deSchoolCertification(general('2026-05-12')), '2026-05-27', '14 Del. C. § 1083(a)'],
    [
      'FL primary',
      flCountyCertification(primary('2026-08-18')),
      '2026-08-26',
      'Fla. Stat. § 102.112(2)',
    ],
    [
      'FL general',
      flCountyCertification(general('2026-11-03')),
      '2026-11-16',
      'Fla. Stat. § 102.112(2)',
    ],
    [
      'GA',
      gaLocalCertification(general('2026-11-03'), holidays('GA')),
      '2026-11-09',
      'O.C.G.A. § 21-2-493(k)',
    ],
    [
      'GA Memorial Day roll',
      gaLocalCertification(general('2026-05-19'), holidays('GA')),
      '2026-05-26',
      'O.C.G.A. § 21-2-14',
    ],
    [
      'IA single-county Veterans Day roll',
      iaLocalCertification(general('2025-11-04'), holidays('IA'), false),
      '2025-11-12',
      'Iowa Code § 50.24(1), (4), (5); § 277.20',
    ],
    [
      'IA multi-county second Tuesday',
      iaLocalCertification(general('2025-11-04'), holidays('IA'), true),
      '2025-11-18',
      'Iowa Code § 50.24(1), (4), (5); § 277.20',
    ],
    ['IN', inCertification(general('2026-11-03')), '2026-11-16', 'IC 3-12-5-1.5'],
    ['KS', ksCountyCertification(general('2026-11-03')), '2026-11-16', 'K.S.A. 25-3104'],
    ['KY', kyLocalCertification(general('2026-11-03')), '2026-11-16', 'KRS 118.425(2)'],
    ['MA', maStateCountyCertification(general('2026-11-03')), '2026-11-18', 'M.G.L. c. 54, § 112'],
    [
      'MD',
      mdLocalCertification(general('2026-11-03')),
      '2026-11-13',
      'Md. Code, Elec. Law § 11-308(a)',
    ],
    [
      'ME',
      meCountyCertification(general('2026-11-03'), holidays('ME')),
      '2026-11-23',
      '21-A M.R.S. § 722',
    ],
    ['MO', moLocalCertification(general('2026-11-03')), '2026-11-17', 'RSMo 115.507.1'],
    [
      'MT local',
      mtLocalCertification(general('2025-11-04'), holidays('MT')),
      '2025-11-18',
      'MCA 13-15-401(1); 13-15-405(3)',
    ],
    [
      'MT school',
      mtSchoolCertification(general('2026-05-05')),
      '2026-05-30',
      'MCA 20-3-321(1), 20-20-415, 20-20-416',
    ],
    ['NJ', njLocalCertification(general('2026-11-03')), '2026-11-18', 'N.J.S.A. 19:19-1'],
    ['NM', nmLocalCertification(general('2025-11-04')), '2025-11-25', 'NMSA 1978, § 1-13-15(A)'],
    ['NY', nyGeneralCertification(general('2026-11-03')), '2026-11-28', 'N.Y. Elec. Law § 9-214'],
    ['OK', okLocalCertification(general('2026-11-03')), '2026-11-06', '26 O.S. § 8-108'],
    [
      'OR',
      orLocalCertification(general('2026-11-03'), holidays('OR')),
      '2026-11-30',
      'ORS 254.545(3)',
    ],
    ['PA', paCountyCertification(general('2026-11-03')), '2026-11-23', '25 P.S. § 2642(k)'],
    [
      'SC primary',
      scLocalCertification(primary('2026-06-09')),
      '2026-06-11',
      'S.C. Code § 7-17-510',
    ],
    [
      'SC general',
      scLocalCertification(general('2026-11-03')),
      '2026-11-06',
      'S.C. Code § 7-17-10',
    ],
    ['TN', tnLocalCertification(general('2026-08-06')), '2026-08-24', 'Tenn. Code Ann. § 2-8-101'],
    [
      'VT primary',
      vtCountyCertification(primary('2026-08-11')),
      '2026-08-14',
      '17 V.S.A. § 2368(2)',
    ],
    [
      'VT general',
      vtCountyCertification(general('2026-11-03')),
      '2026-11-10',
      '17 V.S.A. § 2592(g)',
    ],
    [
      'WA general 2021',
      waCountyCertification(general('2021-11-02')),
      '2021-11-23',
      'RCW 29A.60.190',
    ],
    [
      'WI primary',
      wiCountyCertification(primary('2026-08-11')),
      '2026-08-21',
      'Wis. Stat. § 7.60(5)(a)',
    ],
    [
      'WI general',
      wiCountyCertification(general('2026-11-03')),
      '2026-11-17',
      'Wis. Stat. § 7.60(5)(a)',
    ],
    [
      'WY local',
      wyLocalCertification(general('2026-11-03')),
      '2026-11-06',
      'Wyo. Stat. § 22-16-103(c)(i)',
    ],
    [
      'WY state',
      wyStateCertification(general('2026-11-03')),
      '2026-11-11',
      'Wyo. Stat. § 22-16-118',
    ],
  ];

  it('computes statutory certification dates with valid HTTPS citations and quotes within schema limits', () => {
    for (const [label, out, expectedDate, expectedCitation] of cases) {
      expect(out, label).not.toBeNull();
      expect(out?.value, label).toBe(expectedDate);
      expect(out?.citation.citation, label).toBe(expectedCitation);
      expect(out?.citation.sourceUrl, label).toMatch(/^https:\/\//u);
      expect(out?.citation.quote.length, label).toBeGreaterThan(10);
      expect(out?.citation.quote.length, label).toBeLessThanOrEqual(QUOTE_LIMIT ?? 2000);
    }
  });
});
