import type { ContactTarget } from '@/lib/contact-target';
import type { ColorToken } from '@/ui/tokens';

import type { ElectionOfficeRowProps } from './election-office-row';
import type { InteractionPreviewState } from './pressable';

const PHONE = '(336) 555-2368';
const PAGE = 'https://elections.wren.example/contact';

// A target made by hand has no number behind it: a specimen dials nothing.
const TARGET = { kind: 'phone' } as ContactTarget;

const call = (name: string): ElectionOfficeRowProps['call'] => ({
  target: TARGET,
  label: 'Call',
  name: `Call ${name}, 336 555 2368`,
  noApp: 'No app on this device can open this. You can copy it from the page.',
});

const COUNTY: ElectionOfficeRowProps = {
  name: 'County elections office',
  place: 'Wren County',
  number: PHONE,
  note: null,
  call: call('County elections office'),
  page: null,
  source: {
    name: 'County elections office, see the source',
    publisher: 'elections.wren.example',
    url: PAGE,
    checked: 'Checked Sun, Dec 20, 2026.',
  },
  onOpenContact: () => Promise.resolve('opened'),
  testID: 'gallery.election-office-row',
};

const OPEN: NonNullable<ElectionOfficeRowProps['page']> = {
  href: PAGE,
  label: 'Open',
  name: 'Open County elections office, contact page, elections.wren.example, opens in your browser',
};

export const STATES = {
  phone: { ...COUNTY, testID: 'gallery.election-office-row-phone' },
  phoneAndPage: { ...COUNTY, page: OPEN, testID: 'gallery.election-office-row-phone-and-page' },
  pageOnly: {
    ...COUNTY,
    number: null,
    call: null,
    page: OPEN,
    testID: 'gallery.election-office-row-page-only',
  },
  old: {
    ...COUNTY,
    note: 'May be out of date.',
    testID: 'gallery.election-office-row-old',
  },
  longPlace: {
    ...COUNTY,
    name: 'Township elections office',
    place: 'Charter Township of Fixture Wren and the Lower Valley Plains',
    page: OPEN,
    testID: 'gallery.election-office-row-long-place',
  },
} satisfies Record<string, ElectionOfficeRowProps>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
