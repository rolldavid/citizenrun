import { formatNumber } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';

import type { GroupChanges, GroupSomebody, RoomQuestion } from '../view-models/room.types';

const AT = '@';
const KINDS = ['comeIn', 'admins', 'noAdmins', 'gone'] as const;
const isText = (part: string | null): part is string => part !== null;
const ROLES = ['admins', 'noAdmins'] as const;
type Kind = (typeof KINDS)[number];

export type QuestionWords = {
  /** Whose face stands beside it; undefined where it is about several, or about the viewer. */
  face: UserSummary | null | undefined;
  question: string;
  /** Null where the question says it all. */
  meaning: string | null;
  /** Leads to the list of everybody it is about; null where all of them are named already. */
  toList: string | null;
  yes: string;
  no: string;
};

type Ctx = { t: TFunction; locale: string };

function handleOf(user: UserSummary): string {
  return AT + user.handle;
}

/** Somebody by the name they gave themselves and the one nobody else can have. */
export function whoOf(user: UserSummary | null, t: TFunction): string {
  if (user === null) return t('messages:members.hidden');
  return user.name === null
    ? handleOf(user)
    : t('sealed:ask.who', { name: user.name, handle: user.handle });
}

function calledOf(user: UserSummary | null, t: TFunction): string {
  return user === null ? t('messages:members.hidden') : (user.name ?? handleOf(user));
}

/** A count as the words take it: for their form, and as it is written. */
export function countOf(count: number, locale: string): { count: number; n: string } {
  return { count, n: formatNumber(count, locale) };
}

/**
 * Whose devices the sentence is about: of those who may have taken one off that comes in again, else of
 * those of whom one may be missing. The first is the graver one.
 */
function saidOf({ back }: GroupChanges): { returns: boolean; people: GroupSomebody[] } {
  const returning = back.filter(({ devices }) => devices.length > 0);
  const returns = returning.length > 0;
  return { returns, people: (returns ? returning : back).map(({ somebody }) => somebody) };
}

/** Whether the question can be put into words. Where it cannot, too little is known for a yes. */
export function canBeAsked({ lead, changes }: Pick<RoomQuestion, 'lead' | 'changes'>): boolean {
  return lead !== null || KINDS.some((kind) => changes[kind].length > 0) || changes.back.length > 0;
}

/** Whether there is more to see than the sentence says: several people, or names of devices. */
function hasBackList(back: GroupChanges['back']): boolean {
  return back.length > 1 || back.some(({ devices }) => devices.some(isText));
}

/** One change that comes with what is asked, by name. */
function alsoText(kind: Kind, somebody: GroupSomebody, t: TFunction): string {
  if (somebody === 'viewer') {
    return kind === 'admins' ? t('sealed:ask.alsoAdminYou') : t('sealed:ask.alsoNoAdminYou');
  }
  const who = whoOf(somebody, t);
  switch (kind) {
    case 'comeIn':
      return t('sealed:ask.alsoIn', { who });
    case 'admins':
      return t('sealed:ask.alsoAdmin', { who });
    case 'noAdmins':
      return t('sealed:ask.alsoNoAdmin', { who });
    case 'gone':
      return t('sealed:ask.alsoGoes', { who });
  }
}

/** Several changes that come with what is asked, counted. */
function moreText(changes: GroupChanges, kinds: readonly Kind[], ctx: Ctx): string {
  const sizeOf = (kind: Kind): number => (kinds.includes(kind) ? changes[kind].length : 0);
  const roles = sizeOf('admins') + sizeOf('noAdmins');
  return [
    sizeOf('comeIn') === 0
      ? null
      : ctx.t('sealed:ask.moreIn', countOf(sizeOf('comeIn'), ctx.locale)),
    roles === 0 ? null : ctx.t('sealed:ask.moreRoles', countOf(roles, ctx.locale)),
    sizeOf('gone') === 0 ? null : ctx.t('sealed:ask.moreGo', countOf(sizeOf('gone'), ctx.locale)),
  ]
    .filter(isText)
    .join(' ');
}

type Asked = Pick<QuestionWords, 'face' | 'question' | 'meaning' | 'yes' | 'no'>;

function aboutLead({ now, next }: NonNullable<RoomQuestion['lead']>, t: TFunction): Asked {
  const today =
    now === 'nobody'
      ? null
      : now === 'viewer'
        ? t('sealed:ask.youLead')
        : t('sealed:ask.leads', { who: whoOf(now, t) });
  const means = (then: string): string => [today, then].filter(isText).join(' ');
  const answers = { yes: t('sealed:ask.yes'), no: t('sealed:ask.noLead') };
  return next === 'viewer'
    ? {
        ...answers,
        face: undefined,
        question: t('sealed:ask.leadYou'),
        meaning: means(t('sealed:ask.leadYouMeans')),
      }
    : {
        ...answers,
        face: next,
        question: t('sealed:ask.lead', { who: whoOf(next, t) }),
        meaning: means(t('sealed:ask.leadMeans', { name: calledOf(next, t) })),
      };
}

function aboutPeople(kind: 'comeIn' | 'gone', people: GroupChanges['comeIn'], ctx: Ctx): Asked {
  const { t } = ctx;
  const comes = kind === 'comeIn';
  const [first = null] = people;
  const isOne = people.length === 1;
  return {
    face: isOne ? first : undefined,
    question: isOne
      ? comes
        ? t('sealed:ask.comesIn', { who: whoOf(first, t) })
        : t('sealed:ask.goes', { who: whoOf(first, t) })
      : comes
        ? t('sealed:ask.comeIn', countOf(people.length, ctx.locale))
        : t('sealed:ask.go', countOf(people.length, ctx.locale)),
    meaning: comes ? t('sealed:ask.comesInMeans') : t('sealed:ask.goesMeans'),
    yes: comes ? t('sealed:ask.letIn') : t('sealed:ask.remove'),
    no: t('sealed:ask.no'),
  };
}

function aboutRoles({ admins, noAdmins }: GroupChanges, ctx: Ctx): Asked {
  const { t } = ctx;
  const [first = null] = [...admins, ...noAdmins];
  const count = admins.length + noAdmins.length;
  if (count > 1) {
    return {
      face: undefined,
      question: ctx.t('sealed:ask.roles', countOf(count, ctx.locale)),
      meaning: t('sealed:ask.adminMeans'),
      yes: t('sealed:ask.change'),
      no: t('sealed:ask.no'),
    };
  }
  const gets = admins.length === 1;
  return first === 'viewer'
    ? {
        face: undefined,
        question: gets ? t('sealed:ask.adminYou') : t('sealed:ask.noAdminYou'),
        meaning: gets ? t('sealed:ask.adminMeans') : t('sealed:ask.noAdminYouMeans'),
        yes: t('sealed:ask.yes'),
        no: t('sealed:ask.noLead'),
      }
    : {
        face: first,
        question: gets
          ? t('sealed:ask.admin', { who: whoOf(first, t) })
          : t('sealed:ask.noAdmin', { who: whoOf(first, t) }),
        meaning: gets ? t('sealed:ask.adminMeans') : t('sealed:ask.noAdminMeans'),
        yes: gets ? t('messages:members.makeAdmin') : t('sealed:ask.remove'),
        no: t('sealed:ask.no'),
      };
}

function aboutBack(changes: GroupChanges, { t, locale }: Ctx): Asked {
  const { returns, people } = saidOf(changes);
  const [first = null] = people;
  const answers = { meaning: null, yes: t('sealed:ask.yes'), no: t('sealed:ask.noLead') };
  if (people.length > 1) {
    const n = formatNumber(people.length, locale);
    const question = returns ? t('sealed:ask.backs', { n }) : t('sealed:ask.missings', { n });
    return { ...answers, face: undefined, question };
  }
  if (first === 'viewer') {
    const question = returns ? t('sealed:ask.backYou') : t('sealed:ask.missingYou');
    return { ...answers, face: undefined, question };
  }
  const who = whoOf(first, t);
  const question = returns ? t('sealed:ask.back', { who }) : t('sealed:ask.missing', { who });
  return { ...answers, face: first, question };
}

/** The same beside another question: never only a count of changes. */
function alsoBack(changes: GroupChanges, { t, locale }: Ctx): string | null {
  if (changes.back.length === 0) return null;
  const { returns, people } = saidOf(changes);
  const [first = null] = people;
  if (people.length > 1) {
    const n = formatNumber(people.length, locale);
    return returns ? t('sealed:ask.moreBack', { n }) : t('sealed:ask.moreMissing', { n });
  }
  if (first === 'viewer') {
    return returns ? t('sealed:ask.alsoBackYou') : t('sealed:ask.alsoMissingYou');
  }
  const who = whoOf(first, t);
  return returns ? t('sealed:ask.alsoBack', { who }) : t('sealed:ask.alsoMissing', { who });
}

/**
 * What is asked: who leads, else who comes in, else the roles, else who is out, else whose
 * devices are not as the group knew them. The rest of what a yes changes is said with it, by name where it is one and as a count that leads to the list where it is
 * more.
 */
export function presentQuestion(
  { lead, changes }: Pick<RoomQuestion, 'lead' | 'changes'>,
  ctx: Ctx,
): QuestionWords {
  const roles = changes.admins.length + changes.noAdmins.length;
  const [asked, about]: [readonly Kind[], Asked] =
    lead !== null
      ? [[], aboutLead(lead, ctx.t)]
      : changes.comeIn.length > 0
        ? [['comeIn'], aboutPeople('comeIn', changes.comeIn, ctx)]
        : roles > 0
          ? [ROLES, aboutRoles(changes, ctx)]
          : changes.gone.length > 0
            ? [['gone'], aboutPeople('gone', changes.gone, ctx)]
            : [[], aboutBack(changes, ctx)];
  const others = KINDS.filter((kind) => !asked.includes(kind));
  const more = others.flatMap((kind) => changes[kind].map((somebody) => ({ kind, somebody })));
  const isAboutMany = asked.reduce((sum, kind) => sum + changes[kind].length, 0) > 1;
  const isAboutOwnDevices =
    more.length === 0 && !isAboutMany && changes.back.every((one) => one.somebody === 'viewer');
  const isBackAsked = lead === null && KINDS.every((kind) => changes[kind].length === 0);
  const [first] = more;
  const named =
    more.length === 1 && first !== undefined ? alsoText(first.kind, first.somebody, ctx.t) : null;
  const besides = more.length > 1 ? moreText(changes, others, ctx) : named;
  return {
    ...about,
    meaning:
      [about.meaning, besides, isBackAsked ? null : alsoBack(changes, ctx)]
        .filter(isText)
        .join(' ') || null,
    toList:
      more.length > 1 || isAboutMany || hasBackList(changes.back)
        ? isAboutOwnDevices
          ? ctx.t('sealed:ask.seeDevices')
          : ctx.t('sealed:ask.see')
        : null,
  };
}

/** A line of the list of changes: the words over a group of people, one of them, or a device of theirs. */
export type ChangeLine =
  | { key: string; heading: string }
  | { key: string; heading: null; somebody: GroupSomebody }
  | { key: string; heading: null; device: string };

/** Everybody whom a yes is about, group by group; a group with nobody is left out. */
export function changeLines(changes: GroupChanges, t: TFunction): ChangeLine[] {
  const headings: Record<Kind, string> = {
    comeIn: t('sealed:ask.listIn'),
    admins: t('sealed:ask.listAdmins'),
    noAdmins: t('sealed:ask.listNoAdmins'),
    gone: t('sealed:ask.listGone'),
  };
  const people = KINDS.flatMap((kind): ChangeLine[] =>
    changes[kind].length === 0
      ? []
      : [
          { key: kind, heading: headings[kind] },
          ...changes[kind].map((somebody, at) => ({
            key: `${kind}-${String(at)}`,
            heading: null,
            somebody,
          })),
        ],
  );
  const back = changes.back.map((one, at) => ({ ...one, key: `back-${String(at)}` }));
  const returning = back.filter(({ devices }) => devices.length > 0);
  const missing = back.filter(({ devices }) => devices.length === 0);
  const above: ChangeLine[] = [
    ...people,
    ...(returning.length === 0 ? [] : [{ key: 'back', heading: t('sealed:ask.listBack') }]),
    ...returning.flatMap(({ key, somebody, devices }): ChangeLine[] => [
      { key, heading: null, somebody },
      ...devices.filter(isText).map((device, index) => ({
        key: `${key}-${String(index)}`,
        heading: null,
        device,
      })),
    ]),
  ];
  return [
    ...above,
    // Alone they are whom the question names, and nothing more is said of them.
    ...(missing.length === 0 || above.length === 0
      ? []
      : [{ key: 'missing', heading: t('sealed:ask.listMissing') }]),
    ...missing.map(({ key, somebody }) => ({ key, heading: null, somebody })),
  ];
}
