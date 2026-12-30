import { describe, expect, it } from 'vitest';
import { sameOfficer } from './same-officer.ts';

describe('one county officer in two printings', () => {
  it('joins an initial, a point, a quoted or listed short name', () => {
    for (const [a, b] of [
      ['Fonda H. Lee', 'Fonda H Lee'],
      ['JP Lemay', 'J.P. Lemay'],
      ['John Williams', 'John Q. Williams'],
      ['Craig Peavy', 'S. Craig Peavy'],
      ['W. Brooke Hixon', 'W Brooke Hixon'],
      ['Wade McCord', 'S Wade McCord'],
      ['Chris Johnson', 'T. Chris Johnson'],
      ['Greg Countryman', 'Gregory Countryman'],
      ['Jeff Chapman', "J.L 'Jeff' Chapman"],
      ['Thornell “T.K.” King', 'Thornell “T.K.“ King'],
      ['Bobby Gates, Jr.', 'Bobby Gates Jr'],
      ['James "Jimmy" Eaton', 'Jimmy Eaton'],
      ['Jacob "Jake" A. Adkins', 'Jake Adkins'],
    ] as const) {
      expect(sameOfficer(a, b), a + ' / ' + b).not.toBeNull();
      expect(sameOfficer(b, a), b + ' / ' + a).not.toBeNull();
    }
  });
  it('holds fathers and sons, another name and what no list proves', () => {
    for (const [a, b] of [
      ['Richard J. Daley', 'Richard M. Daley'],
      ['George H. W. Bush', 'George W. Bush'],
      ['Harold Ford', 'Harold Ford Jr.'],
      ['Bill Clay', 'William Lacy Clay'],
      ['Craig Owens', 'Craig D. Owens, Sr'],
      ['Gino Brantley', 'Eugene Brantley'],
      ['Judy Liles', 'Julie Liles'],
      ['T. Example', 'Taylor Example'],
      ['J. Mark Smith', 'R. Mark Smith'],
      ['Catherine Barnes', 'Jason Nugent'],
      ['Nicole Stewart Brooksher', 'Nicole Stewart'],
      ['Todd Earlywine', 'Travis Earlywine'],
    ] as const) {
      expect(sameOfficer(a, b), a + ' / ' + b).toBeNull();
      expect(sameOfficer(b, a), b + ' / ' + a).toBeNull();
    }
  });
});
