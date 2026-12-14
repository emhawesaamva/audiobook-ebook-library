// Length formatters. Node-safe and dependency-free so a kind config can use
// them (bookUtils re-exports them under their old names).
export function fmtDuration(minutes) {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

export function fmtHours(minutes) {
  if (!minutes) return "0";
  return (minutes / 60).toFixed(minutes >= 600 ? 0 : 1);
}
