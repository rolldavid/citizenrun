import { PersonDetailSchema } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { personClaimed, personLoggedOut } from '../view-models/person.fixtures';

import { personPlaceholderFromPage } from './person-page-data';
import type { PersonPageAnswer } from './use-person-page-answer';

function personOf(): PersonDetail {
  if (personLoggedOut.status !== 'ready') throw new Error('the personLoggedOut fixture is ready');
  return personLoggedOut.data.person;
}

function claimedOf(): PersonDetail {
  if (personClaimed.status !== 'ready') throw new Error('the personClaimed fixture is ready');
  return personClaimed.data.person;
}

/** The page's person: every key E-PPL-01 sends but the one that holds user content. */
function answerOf(person: PersonDetail): PersonPageAnswer {
  const { claimedBy: _owner, ...data } = person;
  return { v: 1, route: 'person', params: { slug: person.slug }, mode: 'placeholder', data };
}

describe('personPlaceholderFromPage', () => {
  it('sets claimedBy to null and keeps every other key', () => {
    const answer = answerOf(personOf());
    const result = personPlaceholderFromPage(answer);
    expect(result).toEqual({ ...answer.data, claimedBy: null });
  });

  it('gives nothing for a claimed person, whose owner the page leaves out', () => {
    const person = claimedOf();
    expect(person.claimedBy).not.toBeNull();
    expect(personPlaceholderFromPage(answerOf(person))).toBeNull();
  });

  it('does not change the answer', () => {
    const answer = answerOf(personOf());
    const before = structuredClone(answer);
    const result = personPlaceholderFromPage(answer);
    expect(answer).toEqual(before);
    expect(result).not.toBe(answer.data);
    expect('claimedBy' in answer.data).toBe(false);
  });

  it('parses as a PersonDetail', () => {
    const result = personPlaceholderFromPage(answerOf(personOf()));
    expect(() => PersonDetailSchema.parse(result)).not.toThrow();
  });
});
