const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: __dirname,
  outputDir: "results",
  fullyParallel: true,
  workers: process.env.CI ? 4 : undefined,
  forbidOnly: !!process.env.CI,
  timeout: 45000,
  reporter: process.env.CI ? [["list"], ["github"]] : [["dot"]],
  use: { browserName: "chromium", timezoneId: "Europe/Paris", locale: "fr-FR", actionTimeout: 8000 },
});
