export const onboarding = {
  progress: {
    label: 'Step {{step}} of {{total}}',
  },
  photo: {
    title: 'Add a photo',
    choose: 'Choose a photo',
    chooseAnother: 'Choose another',
    skip: 'Skip',
    continue: 'Continue',
    uploading: 'Uploading',
  },
  handle: {
    title: 'Pick your handle',
    label: 'Handle',
    helper: 'You can change it once every 30 days.',
    continue: 'Continue',
    needHandle: 'Pick a handle that is free',
    free: 'That one is free.',
    freeNamed: '{{handle}} is free.',
    taken: 'Taken. Try another.',
    reserved: 'That one is not available. Try another.',
    tooShort: 'Use at least 3 characters.',
    tooLong: 'Use 20 characters or fewer.',
    characters: 'Use letters, numbers, underscores and periods.',
    dots: "A period can't start or end a handle, or follow another period.",
    noLetter: 'Use at least one letter or number.',
    notAllowed: 'That handle is not allowed. Try another.',
    checkFailed: 'We could not check that. Try again.',
  },
  issues: {
    title: 'What do you care about?',
    body: 'Star up to three to rank them first.',
    privacy:
      'Your issues are private. They help choose which offices come first and are never shown publicly.',
    continueWith: 'Continue with {{picked}}',
    showAll: 'Show all {{total}}',
    count: '{{picked}} picked, {{starred}} starred',
    maxPicked: '10 is the most',
    maxStarred: '3 stars is the most',
    needMore: 'Pick 3 or more',
  },
  location: {
    title: 'Where do you live?',
    body: "It finds your districts, and we don't keep it.",
    useDevice: 'Use my location',
    or: 'or',
    addressLabel: 'Address or ZIP',
    find: 'Find my districts',
    skip: 'Skip for now',
    continue: 'Continue',
    notCovered: "We don't cover {{territory}} yet. Explore covers the whole country for now.",
    needStreet: 'Enter an address or a ZIP code.',
    unknownZip: 'We could not find that ZIP code. Check it.',
    notFound: 'We could not find that address. Check it, or use your location.',
    usOnly: 'United States only.',
    lookupDown: "We can't look up addresses right now. Try again, or use your location.",
  },
  reveal: {
    // The office count picks the key by its plural category; the plural is the district count's.
    // The office count and its noun stay on one line.
    summaryOneOffice_one:
      'You live in <n>{{count}}</n> district with <n>{{offices}}</n>\u00a0elected\u00a0office.',
    summaryOneOffice_other:
      'You live in <n>{{count}}</n> districts with <n>{{offices}}</n>\u00a0elected\u00a0office.',
    summaryManyOffices_one:
      'You live in <n>{{count}}</n> district with <n>{{offices}}</n>\u00a0elected\u00a0offices.',
    summaryManyOffices_other:
      'You live in <n>{{count}}</n> districts with <n>{{offices}}</n>\u00a0elected\u00a0offices.',
    mayInclude_one: '{{count}} more district may include you.',
    mayInclude_other: '{{count}} more districts may include you.',
    action: 'See them',
  },
} as const;
