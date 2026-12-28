// Vercel Serverless Function — proxies /v1/messages to Anthropic via the shared
// core, which also falls back to Gemini Flash and flags app_settings when the
// Anthropic credit balance is exhausted. Node.js runtime. maxDuration: 120 because
// a recommendation search has the model reason and then write 15 candidates,
// which has run past half a minute; a streamed answer is passed through as it
// arrives.
import { handleMessages } from "../_lib/messages-core.js";

export const config = { maxDuration: 120 };

export default async function handler(req, res) {
  await handleMessages(req, res, {
    anthropicKey: process.env.ANTHROPIC_API_KEY,
    geminiKey: process.env.GEMINI_API_KEY,
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    supabaseSecret: process.env.SUPABASE_SECRET_KEY,
  });
}
