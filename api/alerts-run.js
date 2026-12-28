// The daily alerts run (api/_lib/alerts-core.js). A private function: it has
// no public address and only Vercel's scheduler can invoke it (vercel.json,
// "schedules"), so there is no shared secret to keep.
//
// With no mail key configured it does nothing and says so in the log; it
// never half-runs.
import { handleSchedule } from "@vercel/schedules";
import { runAlerts, supabaseDb, resendSender } from "./_lib/alerts-core.js";
import { libbyAvailability, newReleases } from "./_lib/metadata-core.js";

export const POST = handleSchedule(async () => {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const resendKey = process.env.RESEND_API_KEY;
  if (!supabaseUrl || !secret || !resendKey) {
    console.log("alerts: not configured, nothing sent");
    return;
  }
  const counts = await runAlerts({
    db: supabaseDb(supabaseUrl, secret),
    availability: libbyAvailability,
    newReleases,
    send: resendSender(resendKey),
    secret,
  });
  // Counts only: no titles, no addresses.
  console.log(`alerts: ${JSON.stringify(counts)}`);
});
