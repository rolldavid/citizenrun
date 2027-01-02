import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { GroupQuestion, GroupStand, GroupWaits } from '@/lib/private-groups';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { canBeAsked, presentQuestion } from '../components/present-question';

import { askedOf, declinedAbout, placeOf } from './private-group.build';
import type { GroupPlace } from './private-group.build';

/** A stand-in for the translate function: the key's last part, then its values. */
const t: TFunction = (key, vars) =>
  [key.split(/[.:]/).at(-1), ...Object.values(vars ?? {})].join('|');

const ME = fixtureUser({ id: 'me', handle: 'test_me', name: 'Morgan Fixture' });
const SAM = fixtureUser({ id: 'sam', handle: 'sam.reed', name: 'Sam Reed' });
const JO = fixtureUser({ id: 'jo', handle: 'test_jo', name: null });
const NAMED = new Map([SAM, JO].map((one) => [one.id, one]));
const WHO = { viewer: ME, of: (account: string) => NAMED.get(account) ?? null };

const ask = (changes: Partial<GroupQuestion>): GroupQuestion => ({
  key: 'a-key',
  lead: null,
  comeIn: [],
  admins: [],
  noAdmins: [],
  gone: [],
  back: [],
  ...changes,
});
const back = (account: string, ...names: (string | null)[]) => ({
  account,
  devices: names.map((name, at) => ({ device: `${account}-${String(at)}`, name })),
});

/** The question as it stands over its two answers. */
const wordsOf = (changes: Partial<GroupQuestion>): [string, string | null] => {
  const { question, meaning } = presentQuestion(askedOf(ask(changes), WHO), { t, locale: 'en' });
  return [question.split('|')[0] ?? '', meaning === null ? null : (meaning.split('|')[0] ?? '')];
};

describe('a question of the client, as it is asked', () => {
  it.each<[string, Partial<GroupQuestion>, string]>([
    ['one comes in', { comeIn: ['sam'] }, 'comesIn'],
    ['several come in', { comeIn: ['sam', 'jo'] }, 'comeIn'],
    ['somebody goes', { gone: ['sam'] }, 'goes'],
    ['a new admin', { admins: ['sam'] }, 'admin'],
    ['the reader as an admin', { admins: ['me'] }, 'adminYou'],
    ['no longer an admin', { noAdmins: ['sam'] }, 'noAdmin'],
    ['the reader no longer an admin', { noAdmins: ['me'] }, 'noAdminYou'],
    ['several roles', { admins: ['sam'], noAdmins: ['jo'] }, 'roles'],
    ['somebody else leads', { lead: { now: 'jo', next: 'sam' } }, 'lead'],
    ['the reader leads', { lead: { now: 'jo', next: 'me' } }, 'leadYou'],
    ['a removed device comes in again', { back: [back('sam', null)] }, 'back'],
    ['removed devices of several', { back: [back('sam', null), back('jo', null)] }, 'backs'],
    ['a removed device of the reader', { back: [back('me', 'Old iPhone')] }, 'backYou'],
    ['a device may be missing', { back: [back('sam')] }, 'missing'],
    ['devices of several may be missing', { back: [back('sam'), back('jo')] }, 'missings'],
    ['a device of the reader may be missing', { back: [back('me')] }, 'missingYou'],
  ])('%s', (_row, changes, question) => {
    expect(canBeAsked(askedOf(ask(changes), WHO))).toBe(true);
    expect(wordsOf(changes)[0]).toBe(question);
  });

  it('says one more change beside it, and counts several', () => {
    const said = (changes: Partial<GroupQuestion>) =>
      presentQuestion(askedOf(ask(changes), WHO), { t, locale: 'en' });
    expect(said({ comeIn: ['sam'], gone: ['jo'] }).meaning).toContain('alsoGoes');
    expect(said({ comeIn: ['sam'], gone: ['jo'] }).toList).toBeNull();
    const more = said({ comeIn: ['sam'], gone: ['jo'], admins: ['me'] });
    expect(more.toList).not.toBeNull();
  });

  it('asks nothing where nothing changes, and where it is not known who would lead', () => {
    expect(canBeAsked(askedOf(ask({}), WHO))).toBe(false);
    const nobody = askedOf(ask({ comeIn: ['sam'], lead: { now: 'jo', next: null } }), WHO);
    expect(canBeAsked(nobody)).toBe(false);
  });

  it('leaves out who leads today where this device does not know', () => {
    const [question, meaning] = wordsOf({ lead: { now: null, next: 'sam' } });
    expect([question, meaning]).toEqual(['lead', 'leadMeans']);
  });

  it('keeps the place of somebody the room does not name, and the names of the own devices', () => {
    const { changes, viewer } = askedOf(
      ask({ comeIn: ['hidden', 'me'], back: [back('me', 'Old iPhone')] }),
      WHO,
    );
    expect(changes.comeIn).toEqual([null, ME]);
    expect(changes.back).toEqual([{ somebody: 'viewer', devices: ['Old iPhone'] }]);
    expect(viewer).toBe(ME);
  });
});

describe('how a group stands, and what its page shows', () => {
  const question = ask({ comeIn: ['sam'] });
  const chat = (
    shut: Extract<GroupPlace, { page: 'chat' }>['shut'],
    asked: GroupQuestion | null = null,
  ): GroupPlace => ({ page: 'chat', shut, question: asked });
  it.each<[GroupStand | GroupWaits, GroupPlace]>([
    [{ is: 'invited', letInBy: null }, { page: 'invited' }],
    [{ is: 'out', how: 'left' }, chat('left')],
    [{ is: 'out', how: 'removed' }, chat('removed')],
    [{ is: 'leaving' }, chat('leaving')],
    [{ is: 'joining' }, chat('joining')],
    [{ is: 'waiting' }, chat('waiting')],
    [{ is: 'noRoom' }, chat('noRoom')],
    [{ is: 'asked', question }, chat(null, question)],
    [{ is: 'unanswered', question }, chat('undecided')],
    [{ is: 'open', declined: [] }, chat(null)],
    [{ is: 'open', declined: [question] }, chat(null)],
  ])('%o', (stand, place) => {
    expect(placeOf(stand, { isOwner: false, again: null })).toEqual(place);
  });

  it('is begun by its owner, and waited for by anybody else', () => {
    const stand = { is: 'notBegun' } as const;
    expect(placeOf(stand, { isOwner: true, again: null })).toEqual({ page: 'begins' });
    expect(placeOf(stand, { isOwner: false, again: null })).toEqual(chat('joining'));
  });

  it('asks again what was answered with no, for as long as that question stands', () => {
    for (const stand of [
      { is: 'unanswered', question },
      { is: 'open', declined: [question] },
    ] as const) {
      expect(placeOf(stand, { isOwner: false, again: 'a-key' })).toEqual(chat(null, question));
    }
    const other = { is: 'open', declined: [] } as const;
    expect(placeOf(other, { isOwner: false, again: 'a-key' })).toEqual(chat(null));
  });

  it('finds the no that is about somebody', () => {
    const stand = { is: 'open', declined: [question] } as const;
    expect(declinedAbout(stand, 'sam')).toBe(question);
    expect(declinedAbout(stand, 'jo')).toBeNull();
    expect(declinedAbout({ is: 'joining' }, 'sam')).toBeNull();
  });
});
