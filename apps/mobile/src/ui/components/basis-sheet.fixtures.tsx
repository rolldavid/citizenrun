import type { ColorToken } from '@/ui/tokens';

import type { BasisSheetProps } from './basis-sheet';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

// Every committee, organization, topic and quotation here is invented.
const TOPIC = 'Fixture Topic A';
const REPORT = { label: 'Report a problem', onPress: press };
const REVIEWED = 'Reviewed Tuesday, March 2, 2027';

/** The longest quotation a basis may carry: 300 characters. */
const LONG_QUOTE =
  'a fixture committee that supports fixture program A in every fixture election, in every fixture ' +
  'district and in every fixture year, and that says so on its own fixture site in a description ' +
  'that runs to the full length a quotation may have here, so that the sheet is seen holding all ' +
  'of it in one go.';

export const STATES = {
  // Placed by its own name.
  name: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A PAC',
    topic: TOPIC,
    basis: "On this topic's list because its name includes 'fixture term one'.",
    underReview: null,
    reviewedOn: REVIEWED,
    committee: { label: 'Fixture Committee A PAC', href: '/committees/C99999901' },
    report: REPORT,
    testID: 'gallery.basis-sheet-name',
  },
  // Placed by its own published words, at the longest a quotation may be.
  ownStatement: {
    open: true,
    onClose: press,
    title: 'Fixture Committee B Fund',
    topic: TOPIC,
    basis: `On this topic's list because its own description says: '${LONG_QUOTE}' (fixture-committee-b.example, read Monday, March 1, 2027).`,
    underReview: null,
    reviewedOn: 'Reviewed Wednesday, March 3, 2027',
    committee: { label: 'Fixture Committee B Fund', href: '/committees/C99999902' },
    report: REPORT,
    testID: 'gallery.basis-sheet-own-statement',
  },
  // Placed by the published words of the organization its registration names.
  connectedOrg: {
    open: true,
    onClose: press,
    title: 'Fixture Committee C Action Fund',
    topic: TOPIC,
    basis:
      "On this topic's list because its FEC registration names Fixture Civic Alliance as its connected organization, whose own description says: 'we work for fixture program A' (fixture-civic-alliance.example, read Monday, March 1, 2027).",
    underReview: null,
    reviewedOn: 'Reviewed Thursday, March 4, 2027',
    committee: { label: 'Fixture Committee C Action Fund', href: '/committees/C99999903' },
    report: REPORT,
    testID: 'gallery.basis-sheet-connected-org',
  },
  // A held placement: nothing of the basis is drawn.
  underReview: {
    open: true,
    onClose: press,
    title: 'Fixture Committee D Council',
    topic: TOPIC,
    basis: null,
    underReview: 'Under review',
    reviewedOn: null,
    committee: { label: 'Fixture Committee D Council', href: '/committees/C99999904' },
    report: REPORT,
    testID: 'gallery.basis-sheet-under-review',
  },
  // A reader with no session: the report control is a link to the correction form.
  loggedOut: {
    open: true,
    onClose: press,
    title: 'Fixture Committee A PAC',
    topic: TOPIC,
    basis: "On this topic's list because its name includes 'fixture term one'.",
    underReview: null,
    reviewedOn: REVIEWED,
    committee: { label: 'Fixture Committee A PAC', href: '/committees/C99999901' },
    report: { label: 'Report a problem with the correction form', href: '/support' },
    testID: 'gallery.basis-sheet-logged-out',
  },
  // Closed: the sheet draws nothing.
  closed: {
    open: false,
    onClose: press,
    title: 'Fixture Committee A PAC',
    topic: TOPIC,
    basis: "On this topic's list because its name includes 'fixture term one'.",
    underReview: null,
    reviewedOn: REVIEWED,
    committee: { label: 'Fixture Committee A PAC', href: '/committees/C99999901' },
    report: REPORT,
    testID: 'gallery.basis-sheet-closed',
  },
} as const satisfies Readonly<Record<string, BasisSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
