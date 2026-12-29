// State-scoped consolidated city-county and city-parish place keys where Census lists one merged
// municipal/county unit under a compound name while statewide directories and results exports cite
// the constituent county, parish, or city name. Matched only after zero direct matches and only on
// a unique unit.
export const CONSOLIDATED_STATE_ALIASES: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  GA: {
    bibb: ['maconbibb'],
    chattahoochee: ['cussetachattahoochee'],
    clarke: ['athensclarke'],
    columbusmuscogee: ['columbus'],
    muscogee: ['columbus'],
    quitman: ['georgetownquitman'],
    richmond: ['augustarichmond'],
  },
  HI: {
    honolulu: ['urbanhonolulu'],
  },
  IN: {
    marion: ['indianapolis'],
  },
  KS: {
    wyandotte: ['kansas', 'kansascity'],
  },
  KY: {
    fayette: ['lexingtonfayette'],
    jefferson: ['louisvillejefferson'],
  },
  LA: {
    eastbatonrouge: ['batonrouge'],
    lafayette: ['lafayette'],
    terrebonne: ['houma', 'terrebonne'],
  },
  MT: {
    deerlodge: ['anacondadeerlodge'],
    silverbow: ['buttesilverbow'],
  },
  TN: {
    davidson: ['nashvilledavidson'],
    hartsville: ['hartsvilletrousdale'],
    lynchburg: ['lynchburgmoore'],
    moore: ['lynchburgmoore'],
    nashville: ['nashvilledavidson'],
    trousdale: ['hartsvilletrousdale'],
  },
};
