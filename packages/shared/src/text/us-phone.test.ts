import { describe, expect, it } from 'vitest';
import { formatUsPhone, normaliseUsPhone, usPhoneHref } from './us-phone.ts';

describe('a United States telephone number', () => {
  it('reads the usual ways of writing one, without its extension', () => {
    for (const raw of [
      '(336) 555-2368',
      '336.555.2368',
      '+1 336 555 2368',
      '1-336-555-2368',
      '3365552368',
      ' 336-555-2368 ext. 12 ',
      '336-555-2368 x4',
    ]) {
      expect(normaliseUsPhone(raw), raw).toBe('3365552368');
    }
  });

  it('refuses what is no number of an office', () => {
    for (const raw of [
      '',
      '911',
      '555-2368',
      '136-555-2368',
      '336-155-2368',
      '911-555-2368',
      '336-411-2368',
      '336-555-0123',
      '222-222-2222',
      '900-555-2368',
      '336-976-2368',
      '44 20 7946 0958 11',
    ]) {
      expect(normaliseUsPhone(raw), raw).toBeNull();
      expect(formatUsPhone(raw), raw).toBeNull();
      expect(usPhoneHref(raw), raw).toBeNull();
    }
  });

  it('writes one form and dials it', () => {
    expect(formatUsPhone('336.555.2368')).toBe('(336) 555-2368');
    expect(formatUsPhone('(336) 555-2368')).toBe('(336) 555-2368');
    expect(usPhoneHref('(336) 555-2368')).toBe('tel:+13365552368');
  });
});
