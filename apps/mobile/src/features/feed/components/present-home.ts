import { illustrationFor } from '@citizenrun/cards';
import type { CanvasPage, CardContext } from '@citizenrun/cards';
import { filingWindowState, formatDate } from '@citizenrun/shared';
import type {
  FeedItem,
  FeedReasonView,
  FilingWindowInput,
  LocalDeadline,
  OfficeSummary,
  TFunction,
} from '@citizenrun/shared';
import type { OfficeEntry, SuggestionEntry } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';
import type { SuggestedFollowsProps } from '@/ui/components/suggested-follows';
import { deadlineDate } from '@/ui/present/present-deadline-block';
import type { HomeData, HomeItem, HomeToast } from '../view-models/home.types';

// A cached page can outlast the filing window in the office's time zone.
export function feedFilingWindow(office: OfficeSummary, due: LocalDeadline, now: Date) {
  return filingWindowState(
    {
      opensOn: null,
      closesOn: due.date,
      closesTime: due.time,
      zone: due.timezone ?? office.jurisdiction.timezone,
    },
    now,
  );
}

/**
 * Every filing window Home draws (the offices' deadlines, each reminder's election and the aside's
 * ledger) in the zones the cards and Home count them in, once each, for the Home clock.
 */
export function homeFilingWindows(
  items: HomeData['items'],
  aside: HomeData['aside'],
): FilingWindowInput[] {
  const windows = new Map<string, FilingWindowInput>();
  const add = (due: LocalDeadline | null, zones: (string | null)[], opensOn: string | null) => {
    if (due === null) return;
    for (const zone of zones) {
      const window = { opensOn, closesOn: due.date, closesTime: due.time, zone };
      windows.set(JSON.stringify(window), window);
    }
  };
  const office = ({ filingDeadline: due, jurisdiction }: OfficeSummary) => {
    add(due, [due?.timezone ?? null, due?.timezone ?? jurisdiction.timezone], null);
  };
  for (const entry of items) {
    if (entry.kind === 'office') {
      office(entry.office.office);
      if ('office' in entry.item) office(entry.item.office);
      if (entry.item.type === 'deadline') {
        const { election } = entry.item;
        const due = election.filingDeadline;
        const zone = due?.timezone ?? null;
        add(due, [zone, zone ?? entry.item.office.jurisdiction.timezone], election.filingOpens);
        add(due, [zone ?? entry.item.office.jurisdiction.timezone], null);
      }
    } else if (entry.kind === 'carousel') {
      for (const page of entry.offices) office(page.office);
    }
  }
  if (aside !== null && typeof aside.deadlines !== 'string') {
    for (const { office: listed } of aside.deadlines) office(listed);
  }
  return [...windows.values()];
}

export function currentOfficeEntry(entry: OfficeEntry, now: Date): OfficeEntry {
  const due = entry.office.filingDeadline;
  if (
    entry.actions.runState !== 'idle' ||
    due === null ||
    feedFilingWindow(entry.office, due, now).state !== 'closed'
  ) {
    return entry;
  }
  const office = { ...entry.office, filingStatus: 'closed' as const };
  return { ...entry, office, actions: { ...entry.actions, ...runStateFor(office, true) } };
}

/** The forms a canvas writes a closing date in. */
const CLOSING_FORMS = ['weekdayShort', 'weekdayMedium', 'medium', 'short'] as const;

/**
 * What an office's canvas says of its closing: the countdown says the date with its hour, any other
 * canvas the date where one of its tiles has it, and null where none does.
 */
export function canvasCloses(
  page: Pick<CanvasPage, 'template' | 'model'>,
  office: OfficeSummary,
  locale: string,
): 'date' | 'dateAndTime' | null {
  const due = office.filingDeadline;
  if (due === null) return null;
  const forms = CLOSING_FORMS.map((form) => formatDate(due.date, locale, form));
  const says = (line: string | null): boolean =>
    line !== null && forms.some((date) => line.includes(date));
  const { model } = page;
  if ('closes' in model) return says(model.closes) ? 'dateAndTime' : null;
  const lines: (string | null)[] = [];
  if ('facts' in model) lines.push(...model.facts.map((fact) => fact.dateLine));
  if ('big' in model) lines.push(model.big.caption);
  if ('bottom' in model && model.bottom.kind === 'facts') {
    lines.push(...model.bottom.facts.map((fact) => fact.dateLine));
  }
  return lines.some(says) ? 'date' : null;
}

/** True for an item drawn as a poster, which counts as a gradient surface of the screen. */
export function isPoster({ item }: Pick<HomeItem, 'item'>): boolean {
  return item.type === 'sleeper_win' || item.type === 'results';
}
export function presentItemReason(item: FeedItem, t: TFunction, ctx: CardContext): string {
  // Both location cards come with one reason; a person who has a location is asked to confirm it.
  if (item.type === 'confirm_districts') return t('feed:why.confirmLocation');
  if (item.type === 'deadline' && item.reason.labelKey === 'feed:why.deadline') {
    // The reminder names this election, even if the office has since moved to another one.
    const due = item.election.filingDeadline;
    if (due === null) return t('common:ui.closing.unknown');
    if (
      item.election.filingStatus === 'closed' ||
      feedFilingWindow(item.office, due, ctx.now).state === 'closed'
    ) {
      return t('common:ui.closing.closed', {
        date: deadlineDate(due.date, due.timezone ?? item.office.jurisdiction.timezone, ctx),
      });
    }
  }
  return presentReasonLabel(item.reason, t);
}

export function presentReasonLabel({ labelKey, params }: FeedReasonView, t: TFunction): string {
  const { name, office, place, state, issue } = params;
  switch (labelKey) {
    case 'feed:why.explore':
    case 'feed:why.suggestions':
    case 'feed:why.setLocation':
      return t(labelKey);
    case 'feed:why.followUser':
    case 'feed:why.followPerson':
      if (name) return t(labelKey, { name });
      break;
    case 'feed:why.followOffice':
    case 'feed:why.deadline':
      if (office) return t(labelKey, { office });
      break;
    case 'feed:why.district':
      if (place) return t(labelKey, { place });
      break;
    case 'feed:why.state':
      if (state) return t(labelKey, { state });
      break;
    case 'feed:why.issue':
      if (issue) return t(labelKey, { issue });
      break;
  }
  return t('feed:why.popular');
}
export function suggestionLine(reason: SuggestionEntry['reason'], t: TFunction): string {
  switch (reason) {
    case 'co_follow':
      return t('feed:suggestion.coFollow');
    case 'declared_in_district':
      return t('feed:suggestion.declaredInDistrict');
    case 'posts_in_district':
      return t('feed:suggestion.postsInDistrict');
    case 'candidate_in_district':
      return t('feed:suggestion.candidateInDistrict');
    case 'candidate_on_issue':
      return t('feed:suggestion.candidateOnIssue');
    case 'similar_office':
      return t('feed:suggestion.similarOffice');
  }
}
export function suggestionRows(
  people: readonly SuggestionEntry[],
  t: TFunction,
): SuggestedFollowsProps['items'] {
  const rows: SuggestedFollowsProps['items'][number][] = [];
  for (const person of people) {
    if (person.kind === 'office') {
      const { office } = person.entry;
      rows.push({
        kind: 'office',
        id: office.id,
        image: null,
        illustration: illustrationFor(office.officeTypeId),
        // Two like offices often share a title: the place tells them apart, unless the title names it.
        name: office.title.includes(office.jurisdiction.name)
          ? office.title
          : t('feed:suggestion.officeName', {
              office: office.title,
              place: office.jurisdiction.name,
            }),
        handle: null,
        line: suggestionLine('similar_office', t),
        href: person.entry.href,
        following: person.entry.actions.following,
      });
      continue;
    }
    if (person.entry.href === null) continue;
    const user = person.kind === 'user' ? person.entry.user : person.entry.person;
    const image = person.kind === 'user' ? person.entry.user.avatar : person.entry.person.photo;
    rows.push({
      kind: person.kind,
      id: user.id,
      image: image ? { key: image.key, url: image.url } : null,
      illustration: null,
      name: user.name,
      handle: person.kind === 'user' ? person.entry.user.handle : null,
      line: suggestionLine(person.reason, t),
      href: person.entry.href,
      following: user.viewer.following,
      canFollow: person.entry.onToggleFollow !== null,
    });
  }
  return rows;
}
/** The module's title: "Suggested follows" when a row is an office, else the people title of its placement. */
export function suggestionsTitle(
  rows: SuggestedFollowsProps['items'],
  placement: 'feed' | 'aside',
  t: TFunction,
): string {
  if (rows.some((row) => row.kind === 'office')) return t('feed:suggestion.mixedTitle');
  return placement === 'feed' ? t('cards:suggestions.label') : t('feed:aside.people');
}
/** The follow callback of the row C-SuggestedFollows reports, or null when it has none. */
export function suggestionToggle(
  people: readonly SuggestionEntry[],
  kind: 'user' | 'person' | 'office',
  id: string,
): (() => void) | null {
  for (const person of people) {
    if (person.kind !== kind) continue;
    switch (person.kind) {
      case 'user':
        if (person.entry.user.id === id) return person.entry.onToggleFollow;
        break;
      case 'person':
        if (person.entry.person.id === id) return person.entry.onToggleFollow;
        break;
      case 'office':
        if (person.entry.office.id === id) return person.entry.actions.onToggleFollow;
        break;
    }
  }
  return null;
}
export function presentHomeToast(
  toast: HomeToast,
  t: TFunction,
): { kind: 'success' | 'warning' | 'error'; text: string; testID: string } {
  const result = (text: string, kind: 'success' | 'warning' | 'error' = 'error') => ({
    kind,
    text,
    testID: 'feed.toast',
  });
  switch (toast.kind) {
    case 'hidden':
      return result(t('feed:hide.done'), 'success');
    case 'approximate':
      return result(t('common:device.location.approximate'), 'warning');
    case 'location':
      return result(
        t(
          `common:device.location.${toast.failure === 'services_off' ? 'servicesOff' : toast.failure}`,
        ),
      );
    case 'notCovered':
      return result(
        t('onboarding:location.notCovered', {
          territory: t(`common:state.${toast.territory.toLowerCase()}`),
        }),
        'warning',
      );
    case 'usOnly':
      return result(t('onboarding:location.usOnly'));
    case 'stateUnavailable':
      return result(t('errors:unavailable_in_state'));
    case 'error':
      return result(
        toast.code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${toast.code}`),
      );
  }
}
