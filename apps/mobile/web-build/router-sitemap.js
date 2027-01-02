import { Redirect } from 'expo-router';

// The router adds a page of its own that lists every route. It is for whoever builds the app, so on
// the web its address leads to the first page.
export function Sitemap() {
  return <Redirect href="/" />;
}

export function getNavOptions() {
  return { headerShown: false };
}
