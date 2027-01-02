import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/api/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => {
  const isProd = mode === "production";

  return {
    worker: {
      name: isProd ? "life-companion" : "life-companion-dev",
      entrypoint,
      compatibilityDate: "2026-12-01",
      assets: {
        // Ensure API and OAuth routes always execute the Worker before static assets.
        runWorkerFirst: ["/api/*", "/auth/*"],
      },
      env: {
        ASSETS: bindings.assets(),
        DB: bindings.d1({
          name: "life-companion-db",
          id: process.env.D1_DATABASE_ID ?? "20459991-fb7e-4eba-ba2a-d6b28ed15a08",
        }),
        // Declared secrets are loaded from .dev.vars locally and Workers Secrets in production.
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        SESSION_SECRET: bindings.secret(),
        ALLOWED_EMAILS: bindings.secret(),
      },
    },
  };
});
