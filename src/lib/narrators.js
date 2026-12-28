// Narrators a library never wants suggested again (blocked_narrators).
// Pure: who a credit names, and whether any of them is blocked.

// A catalogue credit lists everyone: "Kate Reading, Michael Kramer".
export const creditNames = (credit) => String(credit ?? "").split(",").map((s) => s.trim()).filter(Boolean);

// Accents, case, dots and spacing vary between listings of one person.
export const narratorKey = (name) => String(name ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// blocked: names. Returns credit -> true when any narrator on it is blocked.
// Also how the Recommend tab's narrator limit tells whose edition it is.
export function makeNarratorBlock(blocked = []) {
  const keys = new Set(blocked.map(narratorKey).filter(Boolean));
  return (credit) => keys.size > 0 && creditNames(credit).some((n) => keys.has(narratorKey(n)));
}
