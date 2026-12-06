import type { ColorToken } from '@/ui/tokens';

import type { MoneyRowDetailProps } from './money-row-detail';
import type { InteractionPreviewState } from './pressable';
import { STATES as LINKS } from './receipt-links.fixtures';

const press = (): void => undefined;

// Every committee and every person here is invented.
const LINE =
  'Fixture Committee A PAC gave $10,000 to Fixture for Congress in 2025-26, net of refunds and voided contributions.';
const REPORT = { label: 'Report a problem', onPress: press };
const SHARE = { label: 'Copy link', onPress: press };
const COMMITTEE = { label: 'About this committee', href: '/committees/C00000001' };

export const STATES = {
  // Read from the committee's own filings: no dated itemisation line.
  raw: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A',
    nameAsFiled: {
      label: 'Name as filed: FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
      text: 'FIXTURE COMMITTEE A POLITICAL ACTION COMMITTEE',
    },
    line: LINE,
    filerAsOf: null,
    through: 'Built from reports through Wednesday, September 30, 2026.',
    links: { ...LINKS.several, testID: 'gallery.money-row-detail-raw-link' },
    committee: COMMITTEE,
    report: REPORT,
    share: SHARE,
    testID: 'gallery.money-row-detail-raw',
  },
  // Built from bulk data: the dated itemisation line stands under the sentence.
  bulk: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A PAC',
    nameAsFiled: null,
    line: LINE,
    filerAsOf:
      'The FEC has itemized $40,000 of the $55,000 that Fixture Committee A PAC has reported giving in 2025-26 through Wednesday, September 30, 2026. Contributions in its later reports are not listed here yet.',
    through: 'Built from reports through Wednesday, September 30, 2026.',
    links: { ...LINKS.several, testID: 'gallery.money-row-detail-bulk-link' },
    committee: COMMITTEE,
    report: REPORT,
    share: SHARE,
    testID: 'gallery.money-row-detail-bulk',
  },
  // A small group: one link, to the committee's page on the FEC's site.
  smallGroup: {
    open: true,
    onClose: press,
    title: 'Fixture Committee C',
    nameAsFiled: null,
    line: 'Individuals gave to Fixture for Congress in fewer than 5 contributions earmarked through Fixture Committee C, 2025-26. The amount is not shown for a group this small.',
    filerAsOf: null,
    through: null,
    links: { ...LINKS.one, testID: 'gallery.money-row-detail-small-group-link' },
    committee: COMMITTEE,
    report: REPORT,
    share: SHARE,
    testID: 'gallery.money-row-detail-small-group',
  },
  // A committee with no page of its own in the app.
  noPage: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A PAC',
    nameAsFiled: null,
    line: LINE,
    filerAsOf: null,
    through: 'Built from reports through Wednesday, September 30, 2026.',
    links: { ...LINKS.several, testID: 'gallery.money-row-detail-no-page-link' },
    committee: null,
    report: REPORT,
    share: SHARE,
    testID: 'gallery.money-row-detail-no-page',
  },
  // A reader with no session: the report control is a link to the correction form.
  loggedOut: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A PAC',
    nameAsFiled: null,
    line: LINE,
    filerAsOf: null,
    through: 'Built from reports through Wednesday, September 30, 2026.',
    links: { ...LINKS.several, testID: 'gallery.money-row-detail-logged-out-link' },
    committee: COMMITTEE,
    report: { label: 'Report a problem with the correction form', href: '/support' },
    share: SHARE,
    testID: 'gallery.money-row-detail-logged-out',
  },
} as const satisfies Readonly<Record<string, MoneyRowDetailProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
