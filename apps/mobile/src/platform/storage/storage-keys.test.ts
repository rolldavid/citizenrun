import { APP_BAR_CLOSED, KEPT_PRESS_KEY, NUDGE_IDS, SIGNED_OUT_KEY } from '@citizenrun/shared';
import type { NudgeId } from '@citizenrun/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { readSessionPersonWith } from '@/lib/session-generation';

import { createStorageCore } from './core';
import {
  APP_BAR_RETURN_DAYS,
  isStorageKey,
  NUDGE_DISMISS_DAYS,
  ruleFor,
  STORAGE_KEY_FAMILIES,
  STORAGE_KEY_RULES,
  WEB_KEY_PREFIX,
} from './keys';
import type { StorageKey } from './types';

const CONVERSATION_ID = '01890000-0000-7000-8000-0000000042ab';
const NOW = new Date('2027-03-10T12:00:00.000Z');

describe('storage keys', () => {
  it("keeps a press where the server's view of sign-in looks for it", () => {
    const key: StorageKey = 'action.pending';
    expect(KEPT_PRESS_KEY).toBe(`${WEB_KEY_PREFIX}${key}`);
    expect(ruleFor(key)?.scope).toBe('visit');
  });

  it("keeps a closed bar where the server's pages look for it, for as long", () => {
    const key: StorageKey = 'appBar.closedAt';
    expect(APP_BAR_CLOSED).toEqual({ key: `${WEB_KEY_PREFIX}${key}`, days: APP_BAR_RETURN_DAYS });
    expect(ruleFor(key)?.scope).toBe('persistent');
  });

  it("keeps a log-out the server has not heard of where the server's view of Explore looks for it", () => {
    const key: StorageKey = 'session.ending';
    expect(SIGNED_OUT_KEY).toBe(`${WEB_KEY_PREFIX}${key}`);
  });

  it('the key union equals the allowed list', () => {
    const patterns = [
      ...Object.keys(STORAGE_KEY_RULES),
      ...STORAGE_KEY_FAMILIES.map(
        ({ prefix, suffix }) =>
          `${prefix}${suffix.test('01890000-0000-7000-8000-000000000001') ? '<uuid>' : '<nudge id>'}`,
      ),
    ];
    expect(patterns.sort()).toEqual([
      'action.pending',
      'appBar.closedAt',
      'draft:message:<uuid>',
      'draft:post',
      'emoji.recent',
      'google.redirect',
      'logoutAll.again',
      'nudge:dismissed:<nudge id>',
      'passkey.used',
      'privateChats.listSeen',
      'privateChats.ownList',
      'privateChats.places',
      'privateChats:of:<uuid>',
      'reload.chunkReloaded',
      'reload.personReloaded',
      'reload.upgradeReloaded',
      'reminders.seen',
      'session.ending',
      'session.epoch',
      'theme',
      'wayIn.told',
    ]);
    expectTypeOf<StorageKey>().toEqualTypeOf<
      | 'theme'
      | 'reload.chunkReloaded'
      | 'reload.personReloaded'
      | 'reload.upgradeReloaded'
      | 'draft:post'
      | 'emoji.recent'
      | 'action.pending'
      | `draft:message:${string}`
      | `nudge:dismissed:${NudgeId}`
      | `privateChats:of:${string}`
      | 'appBar.closedAt'
      | 'privateChats.listSeen'
      | 'privateChats.ownList'
      | 'privateChats.places'
      | 'reminders.seen'
      | 'passkey.used'
      | 'logoutAll.again'
      | 'wayIn.told'
      | 'google.redirect'
      | 'session.epoch'
      | 'session.ending'
    >();
  });

  it('a dismissal key names a nudge id', () => {
    expect(isStorageKey('nudge:dismissed:after_run')).toBe(true);
    expect(isStorageKey('nudge:dismissed:get_app_bar')).toBe(false);
    for (const id of NUDGE_IDS) {
      expect(isStorageKey(`nudge:dismissed:${id}`), id).toBe(true);
    }
    for (const name of [
      'nudge:dismissed:',
      'nudge:dismissed:AFTER_RUN',
      'nudge:dismissed:after_run:x',
      'nudge:dismissed:xafter_run',
      'nudge:dismissed:after_run_',
    ]) {
      expect(isStorageKey(name), name).toBe(false);
    }
    const instant = NOW.toISOString();
    const core = createStorageCore();
    const dropped = core.load(
      'persistent',
      [
        ['nudge:dismissed:after_run', instant],
        ['nudge:dismissed:get_app_bar', instant],
      ],
      NOW,
    );
    expect(dropped).toEqual(['nudge:dismissed:get_app_bar']);
    expect(core.get('nudge:dismissed:after_run', NOW)).toBe(instant);
  });

  it('a dismissal and the bar closing hold a UTC instant, not user data', () => {
    const dismissal = ruleFor('nudge:dismissed:after_post');
    const bar = STORAGE_KEY_RULES['appBar.closedAt'];
    for (const rule of [dismissal, bar]) {
      expect(rule?.scope).toBe('persistent');
      expect(rule?.userData).toBe(false);
      expect(rule?.isValid('2027-03-10T12:00:00.000Z')).toBe(true);
      expect(rule?.isValid('2027-03-10T12:00:00Z')).toBe(true);
      for (const value of [
        '2027-03-10',
        '2027-03-10T12:00:00+01:00',
        '2027-13-40T12:00:00.000Z',
        Date.parse('2027-03-10T12:00:00.000Z'),
        null,
        true,
      ]) {
        expect(rule?.isValid(value)).toBe(false);
      }
      expect(rule?.normalize('2027-03-10T12:00:00.000Z')).toBe('2027-03-10T12:00:00.000Z');
    }
    expect(NUDGE_DISMISS_DAYS).toBe(30);
    expect(APP_BAR_RETURN_DAYS).toBe(14);
  });

  it('what was asked and told of the other places stays after a sign-out, for the same person', () => {
    const { isValid, scope, userData } = STORAGE_KEY_RULES['privateChats.places'];
    expect([scope, userData]).toEqual(['persistent', false]);
    const [person, toldUntil] = [CONVERSATION_ID, NOW.toISOString()];
    for (const value of [
      { person },
      { person, answeredFor: toldUntil },
      { person, answeredFor: toldUntil, toldUntil, knowsMissing: true },
      { person, backAt: toldUntil },
    ]) {
      expect(isValid(value)).toBe(true);
    }
    for (const value of [
      {},
      { person: 'x' },
      { person, answeredFor: 'yesterday' },
      { person, answeredFor: null },
      { person, toldUntil: 'yesterday' },
      { person, knowsMissing: false },
      { person, backAt: 'yesterday' },
    ]) {
      expect(isValid(value)).toBe(false);
    }
  });

  it('what was closed of the reminders stays after a sign-out, for the same person', () => {
    const { isValid, scope, userData } = STORAGE_KEY_RULES['reminders.seen'];
    expect([scope, userData]).toEqual(['persistent', false]);
    const [person, lastAt] = [CONVERSATION_ID, NOW.toISOString()];
    for (const value of [
      { person },
      { person, chats: { count: 1, lastAt } },
      { person, email: { count: 4, lastAt }, shown: { kind: 'email', at: lastAt } },
    ]) {
      expect(isValid(value)).toBe(true);
    }
    for (const value of [
      {},
      { person: 'x' },
      { person, chats: { count: 0, lastAt } },
      { person, chats: { count: 1.5, lastAt } },
      { person, email: { count: 1, lastAt: 'today' } },
      { person, shown: { kind: 'post', at: lastAt } },
      { person, shown: { kind: 'chats' } },
      null,
    ]) {
      expect(isValid(value)).toBe(false);
    }
  });

  it('a sign-in at Google is kept for this tab, for as long as its nonce is good', () => {
    const rule = STORAGE_KEY_RULES['google.redirect'];
    const record = {
      nonce: 'fixture-nonce',
      nonceHash: 'fixture-hash',
      state: 'fixture-state',
      intent: 'reauth',
      back: '/settings/account',
      startedAt: '2027-03-10T11:50:00.000Z',
    };
    expect(rule).toMatchObject({ scope: 'visit', userData: false });
    expect(rule.isValid(record)).toBe(true);
    expect(rule.isValid({ ...record, back: null })).toBe(true);
    for (const wrong of [
      { back: '//elsewhere.example.test' },
      { back: 'https://elsewhere.example.test' },
      { state: '' },
      { intent: 'add' },
      { startedAt: 'now' },
    ]) {
      expect(rule.isValid({ ...record, ...wrong })).toBe(false);
    }
    expect(rule.isExpired(record, NOW)).toBe(false);
    expect(rule.isExpired({ ...record, startedAt: '2027-03-10T11:49:59.000Z' }, NOW)).toBe(true);
  });

  it.each([
    ['the own devices', 'privateChats.listSeen'],
    ['a new way in that was asked for', 'wayIn.told'],
  ] as const)('what was told of %s goes with the person', (_what, key) => {
    const rule = STORAGE_KEY_RULES[key];
    expect(rule).toMatchObject({ scope: 'persistent', userData: true });
    expect(rule.isValid(NOW.toISOString())).toBe(true);
    expect(rule.isValid('soon')).toBe(false);
    expect(rule.isExpired()).toBe(false);
  });

  it('the note on private chats names one person, and until when they stay', () => {
    const rule = ruleFor(`privateChats:of:${CONVERSATION_ID}`);
    expect(rule).toMatchObject({ scope: 'persistent', userData: false });
    expect(rule?.isValid({ until: null })).toBe(true);
    expect(rule?.isValid({ until: NOW.toISOString() })).toBe(true);
    for (const value of [null, {}, { until: 'soon' }, true])
      expect(rule?.isValid(value)).toBe(false);
    expect(isStorageKey('privateChats:of:somebody')).toBe(false);
  });

  it('a message draft needs a conversation id', () => {
    const held = { text: 'fixture draft', savedAt: NOW.toISOString() };
    const draft = { owner: CONVERSATION_ID, value: held };
    readSessionPersonWith(() => ({ id: CONVERSATION_ID, signedInAt: NOW.toISOString() }));
    const core = createStorageCore();
    const dropped = core.load(
      'persistent',
      [
        ['draft:message:abc', draft],
        [`draft:message:${CONVERSATION_ID.toUpperCase()}`, draft],
        ['draft:message:', draft],
        [`draft:message:${CONVERSATION_ID}`, draft],
      ],
      NOW,
    );
    expect(dropped).toEqual([
      'draft:message:abc',
      `draft:message:${CONVERSATION_ID.toUpperCase()}`,
      'draft:message:',
    ]);
    expect(core.get(`draft:message:${CONVERSATION_ID}`, NOW)).toEqual(held);
    readSessionPersonWith(() => null);
    expect(isStorageKey(`draft:message:${CONVERSATION_ID}`)).toBe(true);
    expect(isStorageKey('draft:message:abc')).toBe(false);
    expect(isStorageKey(`draft:message:${CONVERSATION_ID}:x`)).toBe(false);
  });

  it('a message draft is user data in the persistent scope', () => {
    const rule = ruleFor(`draft:message:${CONVERSATION_ID}`);
    expect(rule).toBe(STORAGE_KEY_FAMILIES[0]?.rule);
    expect(rule?.scope).toBe('persistent');
    expect(rule?.userData).toBe(true);
    expect(rule?.isValid({ text: '', savedAt: NOW.toISOString() })).toBe(true);
    expect(rule?.isValid({ text: 'fixture draft' })).toBe(false);
  });

  it('each key has its scope, and the draft and the press of a visitor are user data', () => {
    expect(STORAGE_KEY_RULES.theme.scope).toBe('persistent');
    expect(STORAGE_KEY_RULES['reload.chunkReloaded'].scope).toBe('visit');
    expect(STORAGE_KEY_RULES['reload.upgradeReloaded'].scope).toBe('visit');
    expect(STORAGE_KEY_RULES['draft:post'].scope).toBe('persistent');
    const userData = Object.entries(STORAGE_KEY_RULES)
      .filter(([, rule]) => rule.userData)
      .map(([key]) => key);
    expect(userData).toEqual([
      'draft:post',
      'emoji.recent',
      'action.pending',
      'logoutAll.again',
      'wayIn.told',
      'privateChats.listSeen',
    ]);
    expect(STORAGE_KEY_RULES['action.pending'].scope).toBe('visit');
  });

  it('a log-out goes on within a minute after it was pressed, and never later', () => {
    const { scope, isValid, isExpired } = STORAGE_KEY_RULES['logoutAll.again'];
    expect(scope).toBe('visit');
    const pressed = { others: true, at: NOW.toISOString() };
    expect(isValid(pressed)).toBe(true);
    for (const wrong of [
      null,
      { at: pressed.at },
      { others: 1, at: pressed.at },
      { others: true },
    ]) {
      expect(isValid(wrong)).toBe(false);
    }
    const after = (ms: number): Date => new Date(NOW.getTime() + ms);
    expect([0, 60_000, 60_001, -1].map((ms) => isExpired(pressed, after(ms)))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it('which list of devices a browser knew is hashes alone, and outlasts a session', () => {
    const rule = STORAGE_KEY_RULES['privateChats.ownList'];
    expect(rule).toMatchObject({ scope: 'persistent', userData: false });
    const note = { salt: 'a'.repeat(32), of: 'b'.repeat(64), lists: ['c'.repeat(64)] };
    expect(rule.isValid(note)).toBe(true);
    for (const wrong of [
      null,
      { ...note, salt: '' },
      { ...note, of: 'a-person' },
      { ...note, lists: [] },
      { ...note, lists: ['an-entry'] },
      { ...note, lists: Array(3).fill('c'.repeat(64)) },
    ]) {
      expect(rule.isValid(wrong)).toBe(false);
    }
  });

  it('the emojis chosen last are a short list of short strings', () => {
    const { isValid, scope } = STORAGE_KEY_RULES['emoji.recent'];
    expect(scope).toBe('persistent');
    expect(isValid([])).toBe(true);
    expect(isValid(['\u{1F389}', '\u{1F5F3}\uFE0F'])).toBe(true);
    for (const value of [null, 'x', [''], [4], ['x'.repeat(81)], Array(15).fill('x')]) {
      expect(isValid(value)).toBe(false);
    }
  });

  it('a draft is an object with a text and a UTC instant', () => {
    const draft = STORAGE_KEY_RULES['draft:post'];
    expect(draft.isValid({ text: 'fixture caption', savedAt: '2027-03-10T12:00:00.000Z' })).toBe(
      true,
    );
    expect(draft.isValid({ text: '', savedAt: '2027-03-10T12:00:00Z' })).toBe(true);
    for (const value of [
      { text: 'fixture caption' },
      { text: 4, savedAt: '2027-03-10T12:00:00.000Z' },
      { text: 'fixture caption', savedAt: '2027-03-10' },
      { text: 'fixture caption', savedAt: '2027-03-10T12:00:00+01:00' },
      { text: 'fixture caption', savedAt: '2027-13-40T12:00:00.000Z' },
      'fixture caption',
      null,
    ]) {
      expect(draft.isValid(value)).toBe(false);
    }
  });

  it('the marks of the session hold a random id and the moment of a sign-in, nothing of a person', () => {
    const { 'session.epoch': epoch, 'session.ending': ending } = STORAGE_KEY_RULES;
    for (const rule of [epoch, ending]) {
      expect(rule.scope).toBe('persistent');
      expect(rule.userData).toBe(false);
    }
    const mark = '0-17-4294967295-3';
    for (const id of [mark, null]) {
      expect(epoch.isValid({ id, signedInAt: NOW.toISOString() })).toBe(true);
      expect(epoch.isValid({ id, signedInAt: null })).toBe(true);
    }
    for (const value of [
      CONVERSATION_ID,
      { id: 'x', signedInAt: null },
      { id: CONVERSATION_ID, signedInAt: null },
      { id: mark, signedInAt: 'today' },
      { id: mark },
      null,
    ]) {
      expect(epoch.isValid(value)).toBe(false);
    }
    expect(ending.isValid({ signedInAt: NOW.toISOString() })).toBe(true);
    expect(ending.isValid({ signedInAt: null })).toBe(true);
    for (const value of [{}, { signedInAt: 'today' }, null, NOW.toISOString()]) {
      expect(ending.isValid(value)).toBe(false);
    }
  });

  it('the other keys are written as they are', () => {
    expect(STORAGE_KEY_RULES.theme.normalize('dark')).toBe('dark');
    expect(STORAGE_KEY_RULES['reload.chunkReloaded'].normalize(true)).toBe(true);
    expect(STORAGE_KEY_RULES['reload.upgradeReloaded'].normalize('1.2.0')).toBe('1.2.0');
  });

  it('values are checked', () => {
    const theme = STORAGE_KEY_RULES.theme;
    for (const choice of ['system', 'light', 'dark']) {
      expect(theme.isValid(choice)).toBe(true);
    }
    for (const value of ['sepia', null, 1]) {
      expect(theme.isValid(value)).toBe(false);
    }
    for (const key of ['reload.chunkReloaded', 'reload.personReloaded'] as const) {
      const rule = STORAGE_KEY_RULES[key];
      expect(rule.isValid(true)).toBe(true);
      for (const value of [false, 'true', 1, null, undefined, {}]) {
        expect(rule.isValid(value)).toBe(false);
      }
    }
    const reloadedFor = STORAGE_KEY_RULES['reload.upgradeReloaded'];
    expect(reloadedFor.isValid('1.2.0')).toBe(true);
    // An app from before 1.2.0 noted only that it had reloaded.
    for (const value of [true, '1.2', 'v1.2.0', '', null, {}]) {
      expect(reloadedFor.isValid(value)).toBe(false);
    }
  });

  it('unknown names have no rule', () => {
    expect(ruleFor('token')).toBeNull();
    expect(ruleFor('draft:post')).toBe(STORAGE_KEY_RULES['draft:post']);
    expect(ruleFor('draft:message:fixture')).toBeNull();
    expect(ruleFor('')).toBeNull();
    expect(ruleFor('toString')).toBeNull();
    expect(ruleFor('ageGate')).toBeNull();
    expect(ruleFor('theme')).toBe(STORAGE_KEY_RULES.theme);
    expect(ruleFor('ageGate.blockedUntil')).toBeNull();
  });
});
