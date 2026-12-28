import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Dev: page paths serve audiolib.html, or storylib.html with ?app=storylib
// (plan R8-01). Without the query a page still turns StoryLib if this tab saw
// ?app=storylib before: the first-paint script and main.jsx read the brand
// from sessionStorage, so the page's own meta only matters in production.
function brandEntries() {
  return {
    name: "brand-entries",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url, "http://dev");
        // Any page path, as Vite's own SPA fallback served index.html for:
        // no file extension, and not an API, Vite or source path.
        const page = url.pathname === "/index.html" ||
          (!/\.[a-z0-9]+$/i.test(url.pathname) && !/^\/(@|__|(api|v1|src|node_modules)(\/|$))/.test(url.pathname));
        // The per-host files (vercel.json's rewrites): StoryLib's when the page
        // asking was opened with ?app=storylib, else AudioLib's.
        const hostFile = url.pathname.match(/^\/(robots\.txt|sitemap\.xml|favicon\.svg|favicon\.ico|apple-touch-icon\.png|icon-512\.png)$/);
        if (hostFile) {
          const story = url.searchParams.get("app") === "storylib" || /[?&]app=storylib\b/.test(req.headers.referer ?? "");
          req.url = `/hosts/${story ? "storylib" : "audiolib"}/${hostFile[1]}`;
          return next();
        }
        // HEAD too: CI's `wait-on` probes the page with HEAD before the suites.
        if ((req.method === "GET" || req.method === "HEAD") && page) {
          // Served through Vite's HTML pipeline (transformIndexHtml), as it
          // serves index.html; a rewritten URL would go to the JS transform.
          const entry = url.searchParams.get("app") === "storylib" ? "storylib.html" : "audiolib.html";
          readFile(resolve(__dirname, entry), "utf8")
            .then((html) => server.transformIndexHtml(req.url, html))
            .then((html) => { res.statusCode = 200; res.setHeader("Content-Type", "text/html"); res.end(req.method === "HEAD" ? undefined : html); })
            .catch(next);
          return;
        }
        next();
      });
    },
  };
}

// Dev-only middleware that serves the same /api handlers Vercel runs in prod.
function devApi(env) {
  return {
    name: "dev-api",
    configureServer(server) {
      server.middlewares.use("/api/metadata", async (req, res) => {
        const { handleMetadataRequest } = await server.ssrLoadModule("/api/_lib/metadata-core.js");
        // Vercel mounts handlers at the full path; connect strips the prefix.
        req.url = `/api/metadata${req.url === "/" ? "" : req.url}`;
        await handleMetadataRequest(req, res);
      });
      server.middlewares.use("/api/admin/users", async (req, res) => {
        const { handleAdminUsers } = await server.ssrLoadModule("/api/_lib/admin-core.js");
        await handleAdminUsers(req, res, {
          supabaseUrl: env.VITE_SUPABASE_URL,
          secretKey: env.SUPABASE_SECRET_KEY,
        });
      });
      server.middlewares.use("/api/admin/delete-user", async (req, res) => {
        const { handleDeleteUser } = await server.ssrLoadModule("/api/_lib/admin-core.js");
        await handleDeleteUser(req, res, {
          supabaseUrl: env.VITE_SUPABASE_URL,
          secretKey: env.SUPABASE_SECRET_KEY,
        });
      });
      // The connector's sign-in; vercel.json maps the same addresses.
      const oauth = (step) => async (req, res) => {
        const { handleOauth } = await server.ssrLoadModule("/api/_lib/oauth-core.js");
        await handleOauth(req, res, step ?? req.url.split("?")[0].slice(1), {
          supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
          secretKey: env.SUPABASE_SECRET_KEY,
        });
      };
      server.middlewares.use("/api/oauth", oauth());
      server.middlewares.use("/.well-known/oauth-protected-resource", oauth("protected-resource"));
      server.middlewares.use("/.well-known/oauth-authorization-server", oauth("authorization-server"));
      // MCP endpoint. Same handler Vercel runs; needs the service key, which is
      // why it reads from env here rather than the publishable key the SPA uses.
      server.middlewares.use("/api/mcp", async (req, res) => {
        const { handleMcpRequest } = await server.ssrLoadModule("/api/_lib/mcp-core.js");
        await handleMcpRequest(req, res, {
          supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
          secretKey: env.SUPABASE_SECRET_KEY,
        });
      });
      // Same Anthropic proxy + Gemini fallback the Vercel function runs in prod.
      server.middlewares.use("/v1/messages", async (req, res) => {
        const { handleMessages } = await server.ssrLoadModule("/api/_lib/messages-core.js");
        await handleMessages(req, res, {
          anthropicKey: env.ANTHROPIC_API_KEY,
          geminiKey: env.GEMINI_API_KEY,
          supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
          supabaseSecret: env.SUPABASE_SECRET_KEY,
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react(), tailwindcss(), devApi(env), brandEntries()],
    build: {
      rollupOptions: {
        // Two entries (plan R8-01), one per brand; vercel.json picks by host.
        // Both load the same src/main.jsx, so they share one app bundle. The
        // bundle keeps the "index-" name the single index.html build gave it;
        // the vendor chunks below add modulepreload links to both pages.
        input: { audiolib: resolve(__dirname, "audiolib.html"), storylib: resolve(__dirname, "storylib.html") },
        output: {
          entryFileNames: "assets/index-[hash].js",
          chunkFileNames: (chunk) => (chunk.name.startsWith("vendor-") ? "assets/[name]-[hash].js" : "assets/index-[hash].js"),
          // Libraries change far less often than the app, so they get their
          // own long-cached files; a deploy then re-downloads only app code.
          // (Backlog: the single bundle passed Vite's 500 kB warning.)
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("/@supabase/") || id.includes("/iceberg-js/") || id.includes("/tslib/")) return "vendor-supabase";
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "vendor-react";
            return undefined;
          },
          assetFileNames: (info) => (/\.css$/.test(info.names?.[0] ?? info.name ?? "") ? "assets/index-[hash][extname]" : "assets/[name]-[hash][extname]"),
        },
      },
    },
  };
});
