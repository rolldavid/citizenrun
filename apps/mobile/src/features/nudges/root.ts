// The root layout's entry (D-1058): the bar's view-model, its slot and the note that storage has
// hydrated. The rest of the feature loads through the feature's index, which no route's first load
// imports.
export { GetAppBarSlot } from './screens/get-app-bar-slot';
export { useGetAppBar } from './view-models/use-get-app-bar';
export { noteStorageHydrated } from './data/visit-state';
