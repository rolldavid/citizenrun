import { createI18n } from '@citizenrun/shared';
import type { ElectionOfficeView, JurisdictionKind, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { contactTargetOf } from '@/lib/contact-target';

import { presentElectionOffice } from './present-election-office';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const SOURCE = 'https://www.wrencounty.example/elections';

const OFFICE: ElectionOfficeView = {
  desk: 'elections',
  place: { name: 'Fixture Wren County', kind: 'county', state: 'NC' },
  phone: '336-555-2368',
  pageUrl: null,
  sourceUrl: SOURCE,
  checkedOn: '2026-12-20',
};

const nameFor = (
  desk: ElectionOfficeView['desk'],
  name: string,
  kind: JurisdictionKind,
  state = 'OH',
): string | undefined =>
  presentElectionOffice({ ...OFFICE, desk, place: { name, kind, state } }, t)?.name;

describe('presentElectionOffice', () => {
  it('names the office by the kind of its place', () => {
    expect(nameFor('elections', 'Ohio', 'state')).toBe('State elections office');
    expect(nameFor('elections', 'Fixture Alder County', 'county')).toBe('County elections office');
    expect(nameFor('elections', 'Fixture Alder Parish', 'county', 'LA')).toBe(
      'Parish elections office',
    );
    expect(nameFor('elections', 'Fixture Alder city', 'city')).toBe('City elections office');
    expect(nameFor('clerk', 'Fixture Alder city', 'city')).toBe('City clerk');
    expect(nameFor('clerk', 'Fixture Alder village', 'city')).toBe('Village clerk');
    expect(nameFor('clerk', 'Fixture Alder town', 'township', 'VT')).toBe('Town clerk');
    expect(nameFor('clerk', 'Fixture Alder township', 'township', 'MI')).toBe('Township clerk');
    expect(nameFor('elections', 'Fixture Water District', 'special_district')).toBe(
      'Elections office',
    );
  });

  it('gives the number to call, and the page to open, with no word on where either was read', () => {
    expect(presentElectionOffice(OFFICE, t)).toEqual({
      name: 'County elections office',
      place: 'Fixture Wren County',
      number: '(336) 555-2368',
      call: {
        target: contactTargetOf({ kind: 'phone', value: '336-555-2368' }),
        label: 'Call',
        name: 'Call County elections office, 336 555 2368',
        noApp: t('office:contact.noApp'),
      },
      page: null,
    });
    expect(presentElectionOffice({ ...OFFICE, phone: null, pageUrl: SOURCE }, t)).toMatchObject({
      number: null,
      call: null,
      page: {
        href: SOURCE,
        label: 'Open',
        name: 'Open County elections office, contact page, wrencounty.example, opens in your browser',
      },
    });
  });

  it('is nothing without an office, without a way to reach it, and in an answer of an older server', () => {
    expect(presentElectionOffice(null, t)).toBeNull();
    expect(presentElectionOffice(undefined, t)).toBeNull();
    expect(presentElectionOffice({ ...OFFICE, phone: null }, t)).toBeNull();
  });
});
