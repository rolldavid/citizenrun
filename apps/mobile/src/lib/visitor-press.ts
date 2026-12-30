/**
 * What a visitor's press on Explore asks besides: where they are (D-1184). The code comes with the
 * press; without it Explore stays as it opened.
 */
export function askWithPress(): void {
  void import('./visitor-near').then(
    ({ askWhereVisitorIs }) => {
      askWhereVisitorIs();
    },
    () => undefined,
  );
}
