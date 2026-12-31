import { describe, expect, it } from 'vitest';
import {
  LEGAL_DATE,
  LEGAL_VERSIONS,
  LEGAL_VERSIONS_ENOUGH,
  agreementAccepted,
  agreementStands,
} from './versions.ts';

const KINDS = ['terms', 'content_policy', 'privacy_policy'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS).toISOString().slice(0, 10);
}

describe('LEGAL_VERSIONS', () => {
  it('three versions, each the date its document took effect', () => {
    expect(LEGAL_VERSIONS).toEqual({
      terms: LEGAL_DATE,
      content_policy: LEGAL_DATE,
      privacy_policy: LEGAL_DATE,
    });
    for (const version of Object.values(LEGAL_VERSIONS)) {
      expect(version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${version}T00:00:00.000Z`).toISOString().slice(0, 10)).toBe(version);
    }
  });
});

describe('LEGAL_VERSIONS_ENOUGH', () => {
  it('nothing is marked: the first version ever recorded is still enough for each text', () => {
    expect(LEGAL_VERSIONS_ENOUGH).toEqual({
      terms: '2026-11-25',
      content_policy: '2026-11-25',
      privacy_policy: '2026-11-25',
    });
  });

  it('is never newer than the current version, so agreeing always ends the question', () => {
    for (const kind of KINDS) {
      expect(LEGAL_VERSIONS_ENOUGH[kind] <= LEGAL_VERSIONS[kind]).toBe(true);
      expect(agreementStands(LEGAL_VERSIONS[kind], LEGAL_VERSIONS_ENOUGH[kind])).toBe(true);
    }
  });
});

describe('agreementStands', () => {
  // A version that is marked as one that needs a new agreement.
  const marked = '2027-02-01';

  it('compares plain days, over the end of a month and of a year', () => {
    expect(agreementStands('2027-01-31', marked)).toBe(false);
    expect(agreementStands('2026-12-31', marked)).toBe(false);
    expect(agreementStands('2027-02-01', marked)).toBe(true);
    expect(agreementStands('2027-02-02', marked)).toBe(true);
    expect(agreementStands('2027-10-01', '2027-09-30')).toBe(true);
  });

  it('no version, and a version that is no day, does not stand', () => {
    for (const version of [null, undefined, '', 'v2', '2027', '2027-2-1', '2027-02-01T00:00:00Z']) {
      expect(agreementStands(version, marked)).toBe(false);
    }
  });
});

describe('agreementAccepted', () => {
  it('takes every version from the oldest that is enough to the current one', () => {
    for (const kind of KINDS) {
      expect(agreementAccepted(kind, LEGAL_VERSIONS_ENOUGH[kind])).toBe(true);
      expect(agreementAccepted(kind, '2026-12-23')).toBe(true);
      expect(agreementAccepted(kind, LEGAL_VERSIONS[kind])).toBe(true);
    }
  });

  it('refuses an older one, one that is not out yet and one that is no day', () => {
    for (const kind of KINDS) {
      expect(agreementAccepted(kind, '2026-11-24')).toBe(false);
      expect(agreementAccepted(kind, dayAfter(LEGAL_VERSIONS[kind]))).toBe(false);
      expect(agreementAccepted(kind, 'latest')).toBe(false);
    }
  });
});
