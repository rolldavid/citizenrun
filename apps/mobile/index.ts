// First of all, so its requests go out before the app starts.
import './first-page';
import 'react-native-get-random-values';
import '@formatjs/intl-pluralrules/polyfill.js';
import '@formatjs/intl-pluralrules/locale-data/en.js';
import './src/lib/zod-config';
import 'expo-router/entry';
// Every page draws the root layout and the layout of its folder first. Read from here, the web build
// holds them in the first file. Asked for by themselves they came a round trip later, and the page
// behind them later still: React waits 300 ms after a placeholder before it draws what replaces it.
import './app/_layout';
import './app/(tabs)/_layout';
import './app/office/[slug]/_layout';
import './app/c/[slug]/_layout';
