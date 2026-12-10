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
  android: {
    // Vault content never comes from a remote web page.
    allowMixedContent: false,
  },
};

export default config;
