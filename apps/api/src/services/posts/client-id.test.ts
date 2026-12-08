import { ApiError } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { CLIENT_ID_FUTURE_MS, CLIENT_ID_PAST_MS, checkClientId } from './client-id.ts';

const NOW = new Date('2027-03-01T12:00:00.000Z');

/** A version 7 uuid whose embedded time is `ms`, with fixed random bits. */
function v7At(ms: number): string {
  const hex = ms.toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7abc-9def-0123456789ab`;
}

function refusal(id: string): ApiError {
  try {
    checkClientId(id, NOW);
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('The id was accepted.');
}

describe('checkClientId', () => {
  it('a version 7 id from now is accepted', () => {
    const id = v7At(NOW.getTime());
    expect(checkClientId(id, NOW)).toBe(id);
  });

  it('exactly 24 hours old is accepted, one millisecond older is 422', () => {
    const edge = v7At(NOW.getTime() - CLIENT_ID_PAST_MS);
    expect(checkClientId(edge, NOW)).toBe(edge);
    const error = refusal(v7At(NOW.getTime() - CLIENT_ID_PAST_MS - 1));
    expect(error.code).toBe('id_out_of_window');
    expect(error.status).toBe(422);
  });

  it('exactly 5 minutes ahead is accepted, one millisecond more is 422', () => {
    const edge = v7At(NOW.getTime() + CLIENT_ID_FUTURE_MS);
    expect(checkClientId(edge, NOW)).toBe(edge);
    const error = refusal(v7At(NOW.getTime() + CLIENT_ID_FUTURE_MS + 1));
    expect(error.code).toBe('id_out_of_window');
    expect(error.status).toBe(422);
  });

  it('a version 4 id is 400 with fields.id invalid_format', () => {
    const error = refusal('0f8fad5b-d9cb-469f-a165-70867728950e');
    expect(error.code).toBe('invalid_request');
    expect(error.status).toBe(400);
    expect(error.fields).toEqual({ id: 'invalid_format' });
    expect(refusal('not-a-uuid').fields).toEqual({ id: 'invalid_format' });
  });

  it('an upper-case id is accepted and lower-cased', () => {
    const id = v7At(NOW.getTime());
    expect(checkClientId(id.toUpperCase(), NOW)).toBe(id);
  });
});
