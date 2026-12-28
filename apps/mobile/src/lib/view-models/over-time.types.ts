import type { Href } from '@/lib/view-models/common.types';
import type { FieldMeta, HolderRoleView, PastHolderView, PersonFactView } from '@citizenrun/shared';

// What a person did over time, as the screens read it: raw values, for which a screen writes the words.

/** Where a line was read: one press away from it, with the words of the source. */
export type LineSource = {
  url: string | null; // https; null when no address is sent
  host: string | null; // the site of `url`
  withheld: boolean; // there is a page, and its address is not sent
  quote: string | null;
  checkedOn: string | null; // YYYY-MM-DD, the day it was read
  confidence: FieldMeta['confidence'] | null; // null where the answer states none
  stale: boolean; // it was not confirmed since
};

/** A role inside the body, held today: one short line under the name. */
export type RoleLine = {
  key: string;
  role: HolderRoleView['role'];
  text: string; // the words of the source, 'Speaker of the House'
  chosenBy: string | null;
  since: string | null; // a year, a month or a day (formatPartDay)
  source: LineSource;
  pay: { annualCents: number; source: LineSource } | null; // the whole year's pay in the post
};

/** A role of the person whose page it is, with the office the body of it belongs to. */
export type PersonRoleLine = RoleLine & { office: { id: string; title: string } };

/** A fact about the person, under the portrait. */
export type FactLine = {
  key: string;
  kind: PersonFactView['kind'];
  values: readonly string[];
  issuer: string | null; // the school, the branch, the office that made the evaluation
  year: number | null;
  statedBy: PersonFactView['statedBy'];
  source: LineSource;
};

/** Someone who held the office before. */
export type PastHolderEntry = {
  key: string;
  name: string;
  href: Href | null; // the person's page; null for a name without one
  seatLabel: string | null;
  from: string | null; // a year, a month or a day; null when it is not known
  to: string;
  days: 'term' | 'listed'; // 'listed': the days of the lists that name them, not those of the term
  chosen: PastHolderView['chosen'];
  source: LineSource;
  next: { on: string; url: string | null } | null; // the first list after it that names somebody else
};

/** Block "Who held it before": closed at first; no block when `total` is 0. */
export type PastHolders = {
  entries: readonly PastHolderEntry[]; // the newest first
  total: number; // the terms on file; once all are here, the entries themselves
  onShowMore: (() => void) | null; // the next page; null once all are here
  more: 'idle' | 'loading' | 'failed' | 'offline'; // the page asked for last; after 'failed' onShowMore asks again, 'offline' reads on by itself
};
