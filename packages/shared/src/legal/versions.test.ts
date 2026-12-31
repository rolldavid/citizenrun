import { describe, expect, it } from 'vitest';
import { LEGAL_DATE, LEGAL_VERSIONS } from './versions.ts';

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
