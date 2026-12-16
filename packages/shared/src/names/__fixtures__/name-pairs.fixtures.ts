import type { QueueReason } from '../match.ts';

// The name-pair fixture of L-filing-match-decision (D-291). Similarities are not stored: tests
// compute them from the parsed names. `person` is null when the pool is empty; `twoPeople` puts two
// people of that name in the pool. Each row's reasons are what the queue rules give, in rule order.

export type NamePairFixture = {
  id: number;
  filing: string;
  person: string | null;
  sameOffice: boolean;
  notSamePerson: boolean;
  twoPeople: boolean;
  expected: 'match' | 'queue' | 'new';
  reasons: readonly QueueReason[];
};

/** The nickname pairs the fixture is decided with, as 'canonical|alias'. */
export const NAME_PAIR_NICKNAMES: readonly string[] = [
  'christopher|chris',
  'william|bill',
  'katherine|kate',
  'robert|bob',
];

const SIMILAR = 'name_similar_in_jurisdiction';
const NICKNAME = 'nickname_same_last';
const LAST_SIMILAR = 'same_office_last_similar';
const CONFLICT = 'conflict_on_exact_match';

function row(
  id: number,
  filing: string,
  person: string | null,
  expected: NamePairFixture['expected'],
  reasons: readonly QueueReason[] = [],
  flags: Partial<Pick<NamePairFixture, 'sameOffice' | 'notSamePerson' | 'twoPeople'>> = {},
): NamePairFixture {
  return {
    id,
    filing,
    person,
    sameOffice: flags.sameOffice ?? true,
    notSamePerson: flags.notSamePerson ?? false,
    twoPeople: flags.twoPeople ?? false,
    expected,
    reasons,
  };
}

export const NAME_PAIRS: readonly NamePairFixture[] = [
  row(1, 'Smith, John', 'John Smith', 'match'),
  row(2, 'John A. Smith', 'John Smith', 'match'),
  row(3, 'John Smith Jr.', 'John Smith', 'match'),
  row(4, 'John Smith III', 'John Smith', 'queue', [SIMILAR, LAST_SIMILAR, CONFLICT]),
  row(5, 'Mary Jo Kopechne', 'Mary Kopechne', 'match'),
  row(6, 'Anne Lee', 'Ann Lee', 'queue', [SIMILAR, LAST_SIMILAR]),
  row(7, 'Garcia Lopez, Maria', 'Maria Garcia', 'queue', [SIMILAR]),
  row(8, 'Chris Rodriguez', 'Christopher Rodriguez', 'queue', [SIMILAR, NICKNAME, LAST_SIMILAR]),
  row(9, 'John Allen Smith', 'John Smith', 'match'),
  row(10, 'James Milner', 'James Miller', 'queue', [SIMILAR]),
  row(11, 'Jon Smith', 'John Smith', 'queue', [SIMILAR, LAST_SIMILAR]),
  row(12, 'John Smyth', 'John Smith', 'new'),
  row(13, 'Joan Smith', 'John Smith', 'queue', [LAST_SIMILAR]),
  row(14, 'Michelle Johnson', 'Michael Johnson', 'queue', [LAST_SIMILAR]),
  row(15, 'Michelle Johnson', 'Michael Johnson', 'new', [], { sameOffice: false }),
  row(16, 'Jose Hernandez', 'José Hernández', 'match'),
  row(17, 'Bill Johnson', 'William Johnson', 'queue', [NICKNAME]),
  row(18, 'Kate OBrien', "Katherine O'Brien", 'queue', [NICKNAME, LAST_SIMILAR]),
  row(19, 'Bob Smith', 'Robert Smith', 'queue', [NICKNAME]),
  row(20, 'John Smith', 'John Smith', 'queue', [SIMILAR], { sameOffice: false }),
  row(21, 'John Smith', 'John Smith', 'new', [], { notSamePerson: true }),
  row(22, 'John Smith', 'John Smith', 'queue', ['ambiguous'], { twoPeople: true }),
  row(23, 'Smith, John Sr.', 'John Smith Jr.', 'queue', [SIMILAR, LAST_SIMILAR, CONFLICT]),
  row(24, 'Pat Doe', null, 'new'),
];
