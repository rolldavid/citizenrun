import {
  CONTACT_CONFIRMED_DAYS,
  contactPlaceOf,
  daysUntil,
  formatUsPhone,
  sentOrNull,
} from '@citizenrun/shared';
import type { ElectionOfficeView, TFunction } from '@citizenrun/shared';

import { contactTargetOf } from '@/lib/contact-target';
import type { ElectionOfficeRowProps } from '@/ui/components/election-office-row';

import { sourceDomain } from './present-sources';
import { sheetDayWords } from './proof-day';
import type { ProofCtx } from './proof-day';

/** What the row says; the page that holds it gives the rest. */
export type ElectionOfficeWords = Omit<ElectionOfficeRowProps, 'onOpenContact' | 'testID'>;

/** "County elections office", "City clerk": by the kind of the place, with no kind where it has no plain word. */
function officeName({ desk, place }: ElectionOfficeView, t: TFunction): string {
  const kind = contactPlaceOf(place);
  if (desk === 'clerk') {
    switch (kind) {
      case 'city':
        return t('office:electionOffice.clerk.city');
      case 'town':
        return t('office:electionOffice.clerk.town');
      case 'township':
        return t('office:electionOffice.clerk.township');
      case 'village':
        return t('office:electionOffice.clerk.village');
      case 'borough':
        return t('office:electionOffice.clerk.borough');
      case 'state':
      case 'county':
      case 'parish':
      case 'school_district':
      case 'district':
      case 'cooperative':
      case 'party':
      case 'other':
        return t('office:electionOffice.clerk.other');
    }
  }
  switch (kind) {
    case 'state':
      return t('office:electionOffice.elections.state');
    case 'county':
      return t('office:electionOffice.elections.county');
    case 'parish':
      return t('office:electionOffice.elections.parish');
    case 'city':
      return t('office:electionOffice.elections.city');
    case 'town':
      return t('office:electionOffice.elections.town');
    case 'township':
      return t('office:electionOffice.elections.township');
    case 'village':
      return t('office:electionOffice.elections.village');
    case 'borough':
      return t('office:electionOffice.elections.borough');
    case 'school_district':
    case 'district':
    case 'cooperative':
    case 'party':
    case 'other':
      return t('office:electionOffice.elections.other');
  }
}

/**
 * The election office under "Confirm with your election office." (L-election-office): what it is
 * called, whose it is, its number and its page, and the footing of both. It never says that a person
 * files there. Null where the answer names none or came from an older server or its cache.
 */
export function presentElectionOffice(
  sent: ElectionOfficeView | null | undefined,
  t: TFunction,
  ctx: ProofCtx,
): ElectionOfficeWords | null {
  const view = sentOrNull(sent);
  const publisher = view === null ? null : sourceDomain(view.sourceUrl);
  if (view === null || publisher === null) {
    return null;
  }
  const { phone, pageUrl, place } = view;
  const name = officeName(view, t);
  const target = phone === null ? null : contactTargetOf({ kind: 'phone', value: phone });
  const number = phone === null ? null : (formatUsPhone(phone) ?? phone);
  const site = sourceDomain(pageUrl);
  if (number === null && site === null) {
    return null;
  }
  return {
    name,
    place: place.name,
    number,
    note:
      daysUntil(view.checkedOn, null, ctx.now) >= -CONTACT_CONFIRMED_DAYS
        ? null
        : t('office:contact.old'),
    call:
      target === null || number === null
        ? null
        : {
            target,
            label: t('office:contact.call'),
            // The digits alone, in their groups: a screen reader says the marks of a written number.
            name: t('office:contact.callName', {
              desk: name,
              number: number.replace(/\D+/gu, ' ').trim(),
            }),
            noApp: t('office:contact.noApp'),
          },
    page:
      pageUrl === null || site === null
        ? null
        : {
            href: pageUrl,
            label: t('office:contact.open'),
            name: t('common:ui.link.external', {
              label: t('office:contact.openName', {
                page: t('office:contact.page', { desk: name }),
                site,
              }),
            }),
          },
    source: {
      name: t('office:electionOffice.source', { office: name }),
      publisher,
      url: view.sourceUrl,
      checked: sheetDayWords([view.checkedOn], false, t, ctx),
    },
  };
}
