// The router's navigators make an element of their header for each screen, also where `headerShown`
// is false. Only where it is not false do they draw it, and then this runs. It is false in every
// navigator of the app.
export function Header() {
  console.error(
    'The web build has no header of the router: set headerShown to false, or take Header.js off web-build/left-out.cjs.',
  );
  return null;
}
