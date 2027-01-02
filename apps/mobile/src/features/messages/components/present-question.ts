import { formatNumber } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';

import type { GroupChanges, GroupSomebody, RoomQuestion } from '../view-models/room.types';

import { countOf, handleOf, whoOf } from './present-who';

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

function calledOf(user: UserSummary | null, t: TFunction): string {
  return user === null ? t('messages:members.hidden') : (user.name ?? handleOf(user));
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
    return kind === 'admins' ? t('question:alsoAdminYou') : t('question:alsoNoAdminYou');
  }
  const who = whoOf(somebody, t);
  switch (kind) {
    case 'comeIn':
      return t('question:alsoIn', { who });
    case 'admins':
      return t('question:alsoAdmin', { who });
    case 'noAdmins':
      return t('question:alsoNoAdmin', { who });
    case 'gone':
      return t('question:alsoGoes', { who });
  }
}

/** Several changes that come with what is asked, counted. */
function moreText(changes: GroupChanges, kinds: readonly Kind[], ctx: Ctx): string {
  const sizeOf = (kind: Kind): number => (kinds.includes(kind) ? changes[kind].length : 0);
  const roles = sizeOf('admins') + sizeOf('noAdmins');
  return [
    sizeOf('comeIn') === 0 ? null : ctx.t('question:moreIn', countOf(sizeOf('comeIn'), ctx.locale)),
    roles === 0 ? null : ctx.t('question:moreRoles', countOf(roles, ctx.locale)),
    sizeOf('gone') === 0 ? null : ctx.t('question:moreGo', countOf(sizeOf('gone'), ctx.locale)),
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
        ? t('question:youLead')
        : t('question:leads', { who: whoOf(now, t) });
  const means = (then: string): string => [today, then].filter(isText).join(' ');
  const answers = { yes: t('question:yes'), no: t('question:noLead') };
  return next === 'viewer'
    ? {
        ...answers,
        face: undefined,
        question: t('question:leadYou'),
        meaning: means(t('question:leadYouMeans')),
      }
    : {
        ...answers,
        face: next,
        question: t('question:lead', { who: whoOf(next, t) }),
        meaning: means(t('question:leadMeans', { name: calledOf(next, t) })),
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
        ? t('question:comesIn', { who: whoOf(first, t) })
        : t('question:goes', { who: whoOf(first, t) })
      : comes
        ? t('question:comeIn', countOf(people.length, ctx.locale))
        : t('question:go', countOf(people.length, ctx.locale)),
    meaning: comes ? t('question:comesInMeans') : t('question:goesMeans'),
    yes: comes ? t('question:letIn') : t('question:remove'),
    no: t('question:no'),
  };
}

function aboutRoles({ admins, noAdmins }: GroupChanges, ctx: Ctx): Asked {
  const { t } = ctx;
  const [first = null] = [...admins, ...noAdmins];
  const count = admins.length + noAdmins.length;
  if (count > 1) {
    return {
      face: undefined,
      question: ctx.t('question:roles', countOf(count, ctx.locale)),
      meaning: t('question:adminMeans'),
      yes: t('question:change'),
      no: t('question:no'),
    };
  }
  const gets = admins.length === 1;
  return first === 'viewer'
    ? {
        face: undefined,
        question: gets ? t('question:adminYou') : t('question:noAdminYou'),
        meaning: gets ? t('question:adminMeans') : t('question:noAdminYouMeans'),
        yes: t('question:yes'),
        no: t('question:noLead'),
      }
    : {
        face: first,
        question: gets
          ? t('question:admin', { who: whoOf(first, t) })
          : t('question:noAdmin', { who: whoOf(first, t) }),
        meaning: gets ? t('question:adminMeans') : t('question:noAdminMeans'),
        yes: gets ? t('messages:members.makeAdmin') : t('question:remove'),
        no: t('question:no'),
      };
}

function aboutBack(changes: GroupChanges, { t, locale }: Ctx): Asked {
  const { returns, people } = saidOf(changes);
  const [first = null] = people;
  const answers = { meaning: null, yes: t('question:yes'), no: t('question:noLead') };
  if (people.length > 1) {
    const n = formatNumber(people.length, locale);
    const question = returns ? t('question:backs', { n }) : t('question:missings', { n });
    return { ...answers, face: undefined, question };
  }
  if (first === 'viewer') {
    const question = returns ? t('question:backYou') : t('question:missingYou');
    return { ...answers, face: undefined, question };
  }
  const who = whoOf(first, t);
  const question = returns ? t('question:back', { who }) : t('question:missing', { who });
  return { ...answers, face: first, question };
}

/** The same beside another question: never only a count of changes. */
function alsoBack(changes: GroupChanges, { t, locale }: Ctx): string | null {
  if (changes.back.length === 0) return null;
  const { returns, people } = saidOf(changes);
  const [first = null] = people;
  if (people.length > 1) {
    const n = formatNumber(people.length, locale);
    return returns ? t('question:moreBack', { n }) : t('question:moreMissing', { n });
  }
  if (first === 'viewer') {
    return returns ? t('question:alsoBackYou') : t('question:alsoMissingYou');
  }
  const who = whoOf(first, t);
  return returns ? t('question:alsoBack', { who }) : t('question:alsoMissing', { who });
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
          ? ctx.t('question:seeDevices')
          : ctx.t('question:see')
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
    comeIn: t('question:listIn'),
    admins: t('question:listAdmins'),
    noAdmins: t('question:listNoAdmins'),
    gone: t('question:listGone'),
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
    ...(returning.length === 0 ? [] : [{ key: 'back', heading: t('question:listBack') }]),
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
      : [{ key: 'missing', heading: t('question:listMissing') }]),
    ...missing.map(({ key, somebody }) => ({ key, heading: null, somebody })),
  ];
}
