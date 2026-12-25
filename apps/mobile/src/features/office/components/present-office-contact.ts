import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  contactLinkLabel,
  contactPlaceOf,
  seatsNotKnown,
  sentOrNull,
} from '@citizenrun/shared';
import type { ContactKind, TFunction } from '@citizenrun/shared';

import type {
  OfficeContactEntry,
  OfficeReadyData,
} from '@/features/office/view-models/office.types';
import type { ContactTarget } from '@/lib/contact-target';
import { sourceDomain, sourceLine } from '@/ui/present/present-sources';

import { OFFICE_TEST_IDS } from './office-test-ids';

/** The page a contact point was read on, worded, and its address. */
export type ContactSource = { text: string; url: string };

/** What the button of a row does: it calls, it writes, or it opens a page outside the app. */
export type ContactAction = {
  label: string;
  /** "Call the town clerk's office, 336 555 2368". */
  name: string;
  open: { target: ContactTarget } | { href: string };
};

/** One contact point as the page words it. */
export type ContactRow = {
  key: string;
  /** What it is: "Main office". */
  title: string;
  /** The number, the address, the hours a line each, or the site a link opens. */
  lines: readonly string[];
  /** A number or a mailbox, which a person copies as it stands: drawn stronger than an address or hours. */
  dialled: boolean;
  /** Whose it is: "Town clerk's office", "The whole town government". */
  whose: string;
  /** Said of a value that one source alone gives. */
  note: string | null;
  /** Null for what is only read. */
  action: ContactAction | null;
  /** Null where the block's one line names the source of every row. */
  source: ContactSource | null;
  /** The row's part of its ids: "phone-1". */
  id: string;
};

export type ContactBlock = {
  /** Every row, the most useful kind first. */
  rows: readonly ContactRow[];
  /** The rows that stand open at first; all of them where they are few. */
  first: readonly ContactRow[];
  /** The one source of every row; null where each row names its own. */
  source: ContactSource | null;
};

/** The kinds as a person needs them: a way to talk, to write, to look it up, then where and when. */
const KIND_ORDER: readonly ContactKind[] = [
  'phone',
  'office_mailbox',
  'contact_page',
  'postal_address',
  'hours',
  'meeting_link',
  'social_account',
];

/** How many rows stand open; one more is drawn too, since a button would take its place. */
const FIRST = 4;

/** A role that names a place of work already: "Clerk's office". */
const NAMES_A_DESK = /\b(?:office|department|division|bureau|desk|board|commission|council)$/iu;

const capitalised = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** The words as they stand inside a sentence; "DMV desk" keeps its capitals. */
const inSentence = (words: string): string =>
  /^\p{Lu}\p{Lu}/u.test(words) ? words : words.charAt(0).toLowerCase() + words.slice(1);

function roleOffice(role: string, t: TFunction): string {
  const name = capitalised(role);
  if (NAMES_A_DESK.test(name)) {
    return name;
  }
  return /s$/iu.test(name)
    ? t('office:contact.roleOfficePlural', { role: name })
    : t('office:contact.roleOffice', { role: name });
}

type Office = OfficeReadyData['office'];

/** The whole government an office belongs to; by its own name where its kind has no plain word. */
function wholeGovernment(jurisdiction: Office['jurisdiction'], t: TFunction): string {
  const place = contactPlaceOf(jurisdiction);
  switch (place) {
    case 'state':
      return t('office:contact.ownerState');
    case 'county':
      return t('office:contact.ownerCounty');
    case 'parish':
      return t('office:contact.ownerParish');
    case 'city':
      return t('office:contact.ownerCity');
    case 'town':
      return t('office:contact.ownerTown');
    case 'township':
      return t('office:contact.ownerTownship');
    case 'village':
      return t('office:contact.ownerVillage');
    case 'borough':
      return t('office:contact.ownerBorough');
    case 'school_district':
      return t('office:contact.ownerSchoolDistrict');
    case 'district':
      return t('office:contact.ownerDistrict');
    case 'cooperative':
      return t('office:contact.ownerCooperative');
    case 'party':
      return t('office:contact.ownerParty');
    case 'other':
      return t('office:contact.ownerOther', { name: jurisdiction.name });
    default:
      return assertNever(place);
  }
}

/** Whose the contact point is. A general line is never read as the line of the person in office. */
function whoseOf(
  entry: Pick<OfficeContactEntry, 'owner' | 'role'>,
  office: Office,
  t: TFunction,
): string {
  if (entry.role !== null) {
    return roleOffice(entry.role, t);
  }
  switch (entry.owner) {
    case 'office':
      return t('office:contact.ownerOffice');
    case 'body':
      // The body of a single seat is the office itself.
      return office.seats === 1 && !seatsNotKnown(office)
        ? t('office:contact.ownerOffice')
        : t('office:contact.ownerBody');
    case 'unit':
      return wholeGovernment(office.jurisdiction, t);
    default:
      return assertNever(entry.owner);
  }
}

function actionOf(entry: OfficeContactEntry, title: string, t: TFunction): ContactAction | null {
  const { target, href, host } = entry;
  const [value = ''] = entry.lines;
  if (target !== null) {
    const desk = inSentence(entry.role === null ? entry.label : roleOffice(entry.role, t));
    return target.kind === 'phone'
      ? {
          label: t('office:contact.call'),
          // The digits alone, in their groups: a screen reader says the marks of a written number.
          name: t('office:contact.callName', {
            desk,
            number: value.replace(/\D+/gu, ' ').trim(),
          }),
          open: { target },
        }
      : {
          label: t('office:contact.email'),
          name: t('office:contact.emailName', { desk, address: value }),
          open: { target },
        };
  }
  return href === null
    ? null
    : {
        label: t('office:contact.open'),
        name: openName(title, host, t),
        open: { href },
      };
}

function openName(page: string, host: string | null, t: TFunction): string {
  return t('common:ui.link.external', {
    label: host === null ? page : t('office:contact.openName', { page, site: host }),
  });
}

/** An address without what makes no other page of it: the scheme, `www.` and a last slash. */
const samePage = (url: string): string =>
  url.replace(/^https:\/\/(?:www\.)?/iu, '').replace(/\/$/u, '');

/** One of each kind before a second of any, in the order of the kinds. */
function firstOf(rows: readonly { kind: ContactKind; row: ContactRow }[]): ContactRow[] {
  if (rows.length <= FIRST + 1) {
    return rows.map(({ row }) => row);
  }
  const seen = new Set<ContactKind>();
  const open = new Set<ContactRow>();
  for (const { kind, row } of rows) {
    if (!seen.has(kind) && open.size < FIRST) {
      seen.add(kind);
      open.add(row);
    }
  }
  for (const { row } of rows) {
    if (open.size < FIRST) {
      open.add(row);
    }
  }
  return rows.map(({ row }) => row).filter((row) => open.has(row));
}

/**
 * The official contact points of the office, its body and its government in words (D-1125): what
 * each is, whose it is, its source with the day of the check, and in words that a value is not
 * confirmed. The government's contact page (D-1110) is a row like the others, once. Null where the
 * page has no contact block; no rows where nothing is known.
 */
export function presentContact(
  data: Pick<OfficeReadyData, 'contact' | 'office'>,
  t: TFunction,
  ctx: CardContext,
): ContactBlock | null {
  const { contact, office } = data;
  if (contact === null) {
    return null;
  }
  const rows: { kind: ContactKind; row: ContactRow }[] = [];
  const pages = contact.groups.find((group) => group.kind === 'contact_page')?.entries ?? [];
  for (const kind of KIND_ORDER) {
    const entries = contact.groups.find((group) => group.kind === kind)?.entries ?? [];
    const add = (row: Omit<ContactRow, 'id'>): void => {
      const place = rows.filter((each) => each.kind === kind).length + 1;
      rows.push({ kind, row: { ...row, id: `${kind.replaceAll('_', '-')}-${String(place)}` } });
    };
    for (const entry of entries) {
      const title = t('office:contact.what', { what: capitalised(entry.label) });
      add({
        key: entry.key,
        title,
        lines: entry.host === null ? entry.lines : [entry.host],
        dialled: kind === 'phone' || kind === 'office_mailbox',
        whose: whoseOf(entry, office, t),
        note: entry.confirmed ? null : t('office:contact.unconfirmed'),
        action: actionOf(entry, title, t),
        source: {
          text: sourceLine(
            { sourceUrl: entry.sourceUrl, checkedAt: entry.checkedOn, ruleCitation: null },
            t,
            ctx,
          ),
          url: entry.sourceUrl,
        },
      });
    }
    const link = sentOrNull(office.contactUrl);
    const host = sourceDomain(link);
    if (
      kind === 'contact_page' &&
      link !== null &&
      host !== null &&
      !pages.some((page) => page.href !== null && samePage(page.href) === samePage(link))
    ) {
      const title = contactLinkLabel(office.jurisdiction, t);
      const proof = office.fieldMeta.contactUrl;
      add({
        key: 'contactUrl',
        title,
        lines: [host],
        dialled: false,
        whose: wholeGovernment(office.jurisdiction, t),
        note: null,
        action: {
          label: t('office:contact.open'),
          name: openName(title, host, t),
          open: { href: link },
        },
        source:
          proof === undefined || proof.sourceUrl === null
            ? null
            : { text: sourceLine(proof, t, ctx), url: proof.sourceUrl },
      });
    }
  }
  const [one] = rows;
  const source = one?.row.source ?? null;
  const shared =
    rows.length > 1 &&
    source !== null &&
    rows.every(({ row }) => row.source?.url === source.url && row.source.text === source.text);
  const worded = shared
    ? rows.map(({ kind, row }) => ({ kind, row: { ...row, source: null } }))
    : rows;
  return {
    rows: worded.map(({ row }) => row),
    first: firstOf(worded),
    source: shared
      ? { url: source.url, text: t('office:contact.allFrom', { source: source.text }) }
      : null,
  };
}

/** The ids of a row's parts. */
export const contactIds = {
  row: (row: ContactRow): string => `${OFFICE_TEST_IDS.contact}-${row.id}`,
  open: (row: ContactRow): string => `${OFFICE_TEST_IDS.contactOpen}-${row.id}`,
  source: (row: ContactRow): string => `${OFFICE_TEST_IDS.contactSource}-${row.id}`,
};
