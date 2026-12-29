import type { PermissionState } from '../shared';
export type { PermissionState } from '../shared';

/**
 * The all-day events of a declaration (L-ics kinds): its four dates, and one for each of its
 * campaign-finance reports, named by the report's key, which stays the same when the due date moves.
 */
export type CalendarEventKind = 'opens' | 'deadline' | 'petition' | 'election' | `report-${string}`;

export type CalendarEventInput = {
  declarationId: string;
  kind: CalendarEventKind;
  date: string; // 'YYYY-MM-DD', the local calendar date as the API sends it
  title: string; // translated by the caller: the text of calendar:events.<kind> (L-ics)
  notes: string; // translated by the caller: the closing time line (deadline only), that a day is expected, or nothing
  url: string | null; // the date's source URL, else the office page (L-ics "URL")
};

export type CalendarAddOutcome =
  | { kind: 'done'; added: number; updated: number; unchanged: number }
  /** Some are in the calendar as the plan has them, and `remaining` are not. The same call again does those alone. */
  | {
      kind: 'partial';
      added: number;
      updated: number;
      unchanged: number;
      remaining: readonly CalendarEventKind[];
      code: CalendarErrorCode;
    }
  /** iOS: `changed` were added with another day or other words, and were not added again beside those. */
  | {
      kind: 'changed';
      added: number;
      unchanged: number;
      changed: readonly CalendarEventKind[];
    }
  | { kind: 'denied'; state: PermissionState }
  | { kind: 'unsupported' }
  /** No event is in the calendar as the plan has it. */
  | { kind: 'failed'; code: CalendarErrorCode };

/** `check_failed`: an event of the app could not be read or corrected, so it may still show old words. */
export type CalendarErrorCode =
  'calendar.create_failed' | 'calendar.check_failed' | 'calendar.no_calendar';

/** iOS: adds copies the person asked for, of the dates that changed or of all. */
export type CalendarRepeat = 'changed' | 'all';

/**
 * `left`: some events could not be deleted and wait for finishRemovals. `kept`: some may stand that the
 * app cannot tell or cannot delete, because their ids are lost or the person has made them their own.
 * `stays`: iOS with calendar access, where what was added stays and the app cannot see it.
 */
export type CalendarRemoveOutcome = 'removed' | 'left' | 'kept' | 'stays' | 'unsupported';

/** What the events of a run say in the calendar, by which they are known when their ids are lost. */
export type CalendarRunSigns = {
  ownCalendarName: string;
  /** The titles of its opens, deadline, petition and election. */
  titles: readonly string[];
  /** How the title of each of its finance reports ends. */
  reportTitleEnd: string;
  /**
   * Lines of the app's own in its events, those of an earlier build with them. An event without any
   * begins with its link.
   */
  ownLines: readonly string[];
  /** How the line begins that says when filing closes. */
  closingStart: string;
};

export interface CalendarModule {
  /** True on phones (one tap); false on the web. */
  readonly oneTapSupported: boolean;
  /** True on Android, where the app updates and removes its own events (D-172); false on iOS (write-only access) and the web. */
  readonly updatesSupported: boolean;
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  /**
   * Adds the events. Never prompts. Android: corrects an event it added before for the same declaration
   * and kind. iOS: leaves out what it added since the app opened, unless `repeat` asks for a copy.
   */
  addEvents(
    events: readonly CalendarEventInput[],
    ownCalendarName: string,
    repeat?: CalendarRepeat,
  ): Promise<CalendarAddOutcome>;
  /**
   * Android: deletes the events it added for this declaration (a withdrawal), found by `signs` where
   * their ids are lost. iOS and web: nothing. Never prompts.
   */
  removeDeclarationEvents(
    declarationId: string,
    signs: CalendarRunSigns,
  ): Promise<CalendarRemoveOutcome>;
  /** Android: deletes what earlier withdrawals had to leave. iOS and web: nothing. Never prompts and never rejects. */
  finishRemovals(): Promise<void>;
  /** Android: the declarations whose dates the app has in the calendar. Reads no calendar. iOS and web: none. */
  runsWithDates(): Promise<readonly string[]>;
  /** Web: downloads GET /v1/declarations/:id/calendar.ics (E-CAL-01) through the browser. Phones: 'unsupported'. */
  downloadDeclarationFile(declarationId: string): 'started' | 'unsupported';
  /** The subscribe link to offer for the feed URLs the feed endpoint returned (E-CAL-04, D-172). */
  subscribeLink(feed: { url: string; webcalUrl: string }): string;
  /** Hands a subscribe link to the system: a webcal: link opens the calendar app's subscription; an https: link is
   *  copied (web) or offered through the share sheet (Android), because those calendars add a feed by URL. */
  openSubscribeLink(link: string): Promise<'opened' | 'copied' | 'shared' | 'failed'>;
}
