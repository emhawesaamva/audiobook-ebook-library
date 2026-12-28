// Vercel Serverless Function — the connector's sign-in (api/_lib/oauth-core.js).
// vercel.json sends /api/oauth/<step> and the two /.well-known documents here
// as ?step=.
import { handleOauth } from "./_lib/oauth-core.js";

export default async function handler(req, res) {
  const step = req.query?.step ?? new URL(req.url, "http://x").searchParams.get("step");
  await handleOauth(req, res, String(step ?? ""), {
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    secretKey: process.env.SUPABASE_SECRET_KEY,
  });
}
