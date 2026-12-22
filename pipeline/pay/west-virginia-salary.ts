// The July 2027 and 2028 raises appear in the same code sections as the old rates.
// A short quote from an older template establishes only the original rate.
type Court = {
  key: RegExp;
  type: 'trial-judge' | 'state-appellate-judge';
  role: string;
  current: string;
  next: string;
  last?: string;
};

const courts = new Map<string, Court>([
  [
    'https://code.wvlegislature.gov/51-1-10a/',
    {
      key: /^supreme-court-justice$/,
      type: 'state-appellate-judge',
      role: 'a justice of the Supreme Court of Appeals',
      current: '149,600',
      next: '154,600',
      last: '159,600',
    },
  ],
  [
    'https://code.wvlegislature.gov/51-11-11/',
    {
      key: /^intermediate-court-of-appeals-judge$/,
      type: 'state-appellate-judge',
      role: 'a Judge of the Intermediate Court of Appeals',
      current: '142,500',
      next: '147,500',
      last: '152,500',
    },
  ],
  [
    'https://code.wvlegislature.gov/51-2-13/',
    {
      key: /^circuit-judge-(?:[1-9]|[12]\d|30)$/,
      type: 'trial-judge',
      role: 'a circuit judge',
      current: '138,600',
      next: '143,600',
      last: '148,600',
    },
  ],
  [
    'https://code.wvlegislature.gov/51-2A-6/',
    {
      key: /^family-court-judge-(?:[1-9]|1\d|2[0-7])$/,
      type: 'trial-judge',
      role: 'a family court judge',
      current: '103,950',
      next: '113,950',
      last: '118,950',
    },
  ],
  [
    'https://code.wvlegislature.gov/50-1-3/',
    {
      key: /^magistrate-[a-z]+$/,
      type: 'trial-judge',
      role: 'a magistrate',
      current: '63,250',
      next: '70,000',
    },
  ],
]);

export function isWestVirginiaCourt(url: string) {
  return courts.has(url);
}

export function westVirginiaSalary(
  source: string,
  quote: string | null,
  today: string,
  officeType: string | undefined,
  key?: string,
) {
  const court = courts.get(source);
  if (!court || !quote || officeType !== court.type || (key !== undefined && !court.key.test(key)))
    return null;
  const { role, current, next, last } = court;
  const intermediate = role === 'a Judge of the Intermediate Court of Appeals';
  const oldRole = role === 'a circuit judge' ? 'a circuit court judge' : role;
  const start = role === 'a family court judge' ? '2020' : '2022';
  const base = intermediate
    ? 'The annual salary of ' + role + ' is $' + current
    : 'beginning July 1, ' + start + ', the annual salary of ' + oldRole + ' shall be $' + current;
  const clause = (year: string, amount: string) =>
    ' July 1, ' + year + ', the annual salary of ' + role + ' shall be $' + amount;
  const second =
    last === undefined
      ? '. Beginning'
      : intermediate
        ? ': Provided, That beginning'
        : ': And provided further, That beginning';
  const third = intermediate
    ? ': Provided, however, That beginning'
    : ': And provided further, That beginning';
  const full =
    base + second + clause('2027', next) + (last ? third + clause('2028', last) : '') + '.';
  if (quote !== full && (today >= '2027-07-01' || quote !== base)) return null;
  // Require a fresh review at the fiscal boundary after the last stated change.
  if (today < start + '-07-01' || today >= '2029-07-01') return null;
  const active = today < '2027-07-01' ? current : today < '2028-07-01' ? next : last;
  if (!active) return null;
  return {
    amount: Number(active.replace(',', '')) * 100,
    base: Number(current.replace(',', '')) * 100,
    effective: today < '2027-07-01' ? null : today < '2028-07-01' ? '2027-07-01' : '2028-07-01',
  };
}
