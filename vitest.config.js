// Component tests (npm run test:components): React components rendered in jsdom.
// Separate from vite.config.js so the dev-server API middleware never loads.
// Tailwind isn't built here, so these check structure and text, not colour;
// colour is scripts/ui-test/theme-check.mjs's job. (Plan R1-05)
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["test/components/**/*.test.jsx"],
    // Components that touch Supabase import src/lib/supabase.js at load; give
    // it a harmless local URL so importing never throws.
    env: { VITE_SUPABASE_URL: "http://127.0.0.1:54321", VITE_SUPABASE_PUBLISHABLE_KEY: "test" },
  },
});
