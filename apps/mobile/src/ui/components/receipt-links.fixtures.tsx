import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ReceiptLinksProps } from './receipt-links';

const open = (): void => undefined;

// Every committee and every id here is invented.
const COMMITTEE_PAGE = {
  id: '0',
  label: 'Fixture Committee A PAC on fec.gov.',
  host: 'www.fec.gov',
  url: 'https://www.fec.gov/data/committee/C00000001/',
};
const REPORT = {
  id: '0',
  label:
    "Fixture Committee A PAC's October quarterly report, Wednesday, July 1, 2026 to Wednesday, September 30, 2026, on the FEC's site. Its Schedule B lists every contribution the committee made, and every earmarked contribution it passed on, in that period, not only these.",
  host: 'docquery.fec.gov',
  url: 'https://docquery.fec.gov/cgi-bin/forms/C00000001/1000001/',
};
const DISBURSEMENTS = {
  id: '1',
  label:
    "All of Fixture Committee A PAC's itemized disbursements for 2025-26 on fec.gov. The table can't be opened on one recipient, and may not yet include reports filed after Wednesday, September 30, 2026.",
  host: 'www.fec.gov',
  url: 'https://www.fec.gov/data/disbursements/?committee_id=C00000001&two_year_transaction_period=2026',
};

export const STATES = {
  one: { form: 'list', links: [COMMITTEE_PAGE], onOpen: open, testID: 'gallery.receipt-links-one' },
  several: {
    form: 'list',
    links: [REPORT, DISBURSEMENTS, { ...COMMITTEE_PAGE, id: '2' }],
    onOpen: open,
    testID: 'gallery.receipt-links-several',
  },
  none: { form: 'list', links: [], onOpen: open, testID: 'gallery.receipt-links-none' },
  form3l: {
    form: 'list',
    links: [
      {
        ...REPORT,
        label:
          'The Form 3L Fixture for Congress filed for Tuesday, July 1, 2025 to Wednesday, December 31, 2025.',
      },
    ],
    onOpen: open,
    testID: 'gallery.receipt-links-form3l',
  },
  stateReport: {
    form: 'list',
    links: [
      {
        id: '0',
        label: 'The report as filed with the Fixture Disclosure Commission.',
        host: 'disclosure.example.org',
        url: 'https://disclosure.example.org/search',
      },
    ],
    onOpen: open,
    testID: 'gallery.receipt-links-state-report',
  },
} as const satisfies Readonly<Record<string, ReceiptLinksProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
