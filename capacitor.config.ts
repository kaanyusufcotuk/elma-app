import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.kaanyusufcotuk.elma",
  appName: "Elma",
  webDir: "dist",
  plugins: {
    SystemBars: {
      // index.html asks for viewport-fit=cover; the screens pad themselves
      // with env(safe-area-inset-*), so the paper runs under the status bar.
      initialViewportFitValueHint: "cover",
    },
  },
  // Capacitor's logging prints every plugin call's arguments to logcat; that
  // would include the GitHub token and whole files, so it stays off.
  loggingBehavior: "none",
  android: {
    // Vault content never comes from a remote web page.
    allowMixedContent: false,
  },
};

export default config;
