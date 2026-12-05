import { describe, expect, it } from 'vitest';
import { OfficeRefRowSchema } from './office-ref.ts';

describe('office reference rows', () => {
  it('hold up to 1,000 seats and a body of up to 1,000, as B-offices does', () => {
    const seats = OfficeRefRowSchema.shape.seats;
    const bodySize = OfficeRefRowSchema.shape.body_size;
    expect(seats.safeParse(0).success).toBe(false);
    expect(seats.safeParse(1).success).toBe(true);
    expect(seats.safeParse(510).success).toBe(true);
    expect(seats.safeParse(1000).success).toBe(true);
    expect(seats.safeParse(1001).success).toBe(false);
    expect(bodySize.safeParse(null).success).toBe(true);
    expect(bodySize.safeParse(1000).success).toBe(true);
    expect(bodySize.safeParse(1001).success).toBe(false);
  });
});
