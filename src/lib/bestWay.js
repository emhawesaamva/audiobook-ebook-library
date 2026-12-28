// "Best way to get it": one line of advice for a book the reader doesn't have
// yet, from three things the app already knows. Pure.
//
//   library  what the reader's library cards say (src/lib/libbyCards.js):
//            { owned, available, waitDays, card } or null when no card is set
//            or the check hasn't answered.
//   offer    what the store says (api/_lib/metadata-core.js productOffer):
//            { price: { amount, currency }, credit, included: [...] } or null.
//   subs     what the reader has declared in Settings:
//            { audible, kindleUnlimited, creditCost }.
//
// The order is cheapest first, then soonest: a free copy on the shelf, a
// subscription they already pay for, a free copy with a wait, then buying.
// Nothing is guessed: with no price there is no buying advice, and a
// subscription only counts when the reader has said they have it.
//
// Returns { way, text, alt } or null. way: "borrow" | "included" | "hold" |
// "credit" | "buy". alt is a second, paid route offered beside a wait.
export function money(price) {
  if (!price || !(Number(price.amount) > 0)) return null;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: price.currency || "USD" }).format(price.amount);
  } catch {
    return `${price.amount.toFixed(2)} ${price.currency}`;
  }
}

const waitText = (days) => {
  const n = days == null || days === "" ? NaN : Number(days);
  if (!Number.isFinite(n)) return "there is a wait";
  if (n < 14) return `about ${Math.max(1, Math.round(n))} day${Math.round(n) === 1 ? "" : "s"}`;
  return `about ${Math.round(n / 7)} weeks`;
};

// The paid route: a credit or cash, whichever is cheaper when that is known.
function buying(offer, subs, storeName) {
  const price = money(offer?.price);
  const amount = Number(offer?.price?.amount);
  const credit = !!offer?.credit && !!subs.audible;
  const cost = Number(subs.creditCost);
  if (credit && price && cost > 0) {
    return amount < cost
      ? { way: "buy", text: `Buy it for ${price}: that is less than a credit costs you` }
      : { way: "credit", text: `Use a credit: the list price is ${price}` };
  }
  if (credit) return { way: "credit", text: price ? `Use a credit, or pay the list price of ${price}` : "Use a credit" };
  if (price) return { way: "buy", text: `Buy it on ${storeName}: list price ${price}` };
  return null;
}

export function bestWay({ library = null, offer = null, subs = {}, several = false, storeName = "Audible" } = {}) {
  const at = several && library?.card ? ` at ${library.card.name || library.card.key}` : "";
  if (library?.owned && library.available) {
    return { way: "borrow", text: `Borrow it now${at || " from your library"}`, alt: null };
  }
  const included = offer?.included ?? [];
  if (subs.audible && included.includes("audible_plus")) {
    return { way: "included", text: "Included with your Audible membership: no credit needed", alt: null };
  }
  if (subs.kindleUnlimited && included.includes("kindle_unlimited")) {
    return { way: "included", text: "Included with Kindle Unlimited", alt: null };
  }
  const paid = buying(offer, subs, storeName);
  if (library?.owned) {
    return { way: "hold", text: `Place a hold${at}: ${waitText(library.waitDays)}`, alt: paid?.text ?? null };
  }
  return paid ? { ...paid, alt: null } : null;
}

// The library half from a saved book's cached availability (libby_state,
// libby_wait_days, libby_card), in the shape bestWay takes. null when the
// book has never been checked.
export function libraryFromBook(book, cards = []) {
  if (!book?.libby_state) return null;
  const card = cards.find((c) => c.key === book.libby_card) ?? cards[0] ?? null;
  if (book.libby_state === "absent") return { owned: false, available: false, waitDays: null, card };
  return { owned: true, available: book.libby_state === "available", waitDays: book.libby_wait_days ?? null, card };
}
