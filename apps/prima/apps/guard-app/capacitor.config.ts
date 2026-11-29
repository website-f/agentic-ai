import type { CapacitorConfig } from '@capacitor/cli';

// The guard phone app. It loads the web build of apps/web (built with VITE_API_URL set to the API), which opens
// straight on the guard screen inside the app. App id to confirm before publishing in the stores (Fauzan,
// 28 Nov 2026: "Publish can wait").
const config: CapacitorConfig = {
  appId: 'com.primaplatinumtech.guard',
  appName: 'Prima Guard',
  webDir: '../web/dist',
  // Android serves the app from https://localhost and iOS from capacitor://localhost: both go in the API's
  // WEB_ORIGIN list, or the server refuses the app's calls.
  server: { androidScheme: 'https' },
  android: { allowMixedContent: false },
};

export default config;
