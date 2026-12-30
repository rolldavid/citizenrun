import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { officeReady } from '../view-models/office.fixtures';

import { officePlaceholderFromPage } from './office-page-data';
import type { OfficePageAnswer } from './use-office-page-answer';

function officeOf(): OfficeDetail {
  if (officeReady.status !== 'ready') throw new Error('the officeReady fixture is ready');
  return officeReady.data.office;
}

/** The page's office: every key E-OFF-01 sends but the one that holds user content. */
function answerOf(office: OfficeDetail): OfficePageAnswer {
  const { declaredRunners: _runners, ...data } = office;
  return { v: 1, route: 'office', params: { slug: office.slug }, mode: 'placeholder', data };
}

describe('officePlaceholderFromPage', () => {
  it('keeps every key the page sent', () => {
    const answer = answerOf(officeOf());
    const result = officePlaceholderFromPage(answer);
    for (const [key, value] of Object.entries(answer.data)) {
      expect(Reflect.get(result, key), key).toEqual(value);
    }
  });

  it('completes only the user-content key, and keeps how many there are', () => {
    const answer = answerOf({ ...officeOf(), declaredRunnersCount: 3 });
    const result = officePlaceholderFromPage(answer);
    expect(result.declaredRunners).toEqual([]);
    expect(result.declaredRunnersCount).toBe(3);
    expect(Object.keys(result)).toHaveLength(Object.keys(answer.data).length + 1);
  });

  it('does not change the answer', () => {
    const answer = answerOf(officeOf());
    const before = structuredClone(answer);
    const result = officePlaceholderFromPage(answer);
    expect(answer).toEqual(before);
    expect(result).not.toBe(answer.data);
    expect('declaredRunners' in answer.data).toBe(false);
  });

  it('parses as an OfficeDetail', () => {
    const result = officePlaceholderFromPage(answerOf(officeOf()));
    expect(() => OfficeDetailSchema.parse(result)).not.toThrow();
  });
});
