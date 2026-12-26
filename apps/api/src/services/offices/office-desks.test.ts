import { CONTACT_DESKS, mayLinkContact } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { OFFICE_DESKS, desksByUse } from './office-desks.ts';

describe('the desks of an office', () => {
  it('stand between the main office and the clerk', () => {
    expect(desksByUse('county-treasurer')).toEqual([
      'main_office',
      'treasurer',
      'tax_collector',
      'clerk',
      'elections',
    ]);
    expect(desksByUse('county-clerk')).toEqual(['main_office', 'clerk', 'elections']);
  });

  it('are none for a type that stands for several offices or is not known', () => {
    for (const type of ['city-officer', 'county-row-other', 'township-officer', 'no-such-type']) {
      expect(desksByUse(type), type).toEqual(['main_office', 'clerk', 'elections']);
    }
  });

  it('are desks of the catalog, and never those of a judge or a prosecutor', () => {
    const known = new Set<string>(CONTACT_DESKS);
    for (const [officeTypeId, desks] of OFFICE_DESKS) {
      expect(
        desks.every((desk) => known.has(desk)),
        officeTypeId,
      ).toBe(true);
      expect(mayLinkContact({ officeTypeId, title: '', jurisdictionName: '' }), officeTypeId).toBe(
        true,
      );
    }
  });
});
