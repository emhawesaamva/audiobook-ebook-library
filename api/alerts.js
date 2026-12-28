// The link at the foot of every alert email: turns that account's alerts off
// (api/_lib/alerts-core.js handleAlertsOff). Public, and safe to be: the link
// carries a signature only the server can make.
import { handleAlertsOff, supabaseDb } from "./_lib/alerts-core.js";

export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  await handleAlertsOff(req, res, { secret, db: supabaseUrl && secret ? supabaseDb(supabaseUrl, secret) : null });
}
