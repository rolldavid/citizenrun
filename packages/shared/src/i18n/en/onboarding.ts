export const onboarding = {
  progress: {
    label: 'Step {{step}} of {{total}}',
    count: '{{step}} / {{total}}',
  },
  photo: {
    title: 'Add a photo',
    body: 'So people know it is you. You can skip this.',
    choose: 'Choose a photo',
    chooseAnother: 'Choose another',
    skip: 'Skip',
    continue: 'Continue',
    needPhoto: 'Choose a photo, or skip',
    uploading: 'Uploading',
  },
  handle: {
    title: 'Pick your handle',
    body: 'This is how people find you. It does not have to be your real name.',
    label: 'Handle',
    helper: '3 to 20 characters: letters, numbers, _ and . You can change it once every 30 days.',
    continue: 'Continue',
    needHandle: 'Pick a handle that is free',
    free: 'That one is free.',
    taken: 'Taken. Try another.',
    reserved: 'That one is not available. Try another.',
    tooShort: 'Use at least 3 characters.',
    tooLong: 'Use 20 characters or fewer.',
    characters: 'Use letters, numbers, underscores and periods.',
    dots: "A period can't start or end a handle, or follow another period.",
    noLetter: 'Use at least one letter or number.',
    checkFailed: 'We could not check that. Try again.',
  },
  issues: {
    title: 'What do you want to change?',
    body: 'Pick 3 to 10. Star up to three.',
    privacy: 'Your issues are stored privately to rank your feed and are never shown publicly.',
    changeLater: 'You can change these later.',
    continue: 'Continue',
    count: '{{picked}} picked, {{starred}} starred',
    maxPicked: '10 is the most',
    maxStarred: '3 stars is the most',
    needMore: 'Pick 3 or more',
  },
  location: {
    title: 'Where do you live?',
    body: 'We use it to find your districts and the offices on your ballot.',
    useDevice: 'Use my location',
    or: 'or',
    addressLabel: 'Address or ZIP',
    find: 'Find my districts',
    skip: 'Skip',
    continue: 'Continue',
    notCovered: "We don't cover {{territory}} yet. Your feed covers the whole country for now.",
    needStreet: 'Add a street address.',
    notFound: 'We could not find that address. Check it, or use your location.',
    usOnly: 'United States only.',
    lookupDown: "We can't look up addresses right now. Try again, or use your location.",
  },
  reveal: {
    // The office count picks the key by its plural category; the plural is the district count's.
    summaryOneOffice_one:
      'You live in <n>{{count}}</n> district with <n>{{offices}}</n> elected office.',
    summaryOneOffice_other:
      'You live in <n>{{count}}</n> districts with <n>{{offices}}</n> elected office.',
    summaryManyOffices_one:
      'You live in <n>{{count}}</n> district with <n>{{offices}}</n> elected offices.',
    summaryManyOffices_other:
      'You live in <n>{{count}}</n> districts with <n>{{offices}}</n> elected offices.',
    mayInclude_one: '{{count}} more district may include you. Each office page says how to check.',
    mayInclude_other:
      '{{count}} more districts may include you. Each office page says how to check.',
    action: 'See them',
  },
} as const;
