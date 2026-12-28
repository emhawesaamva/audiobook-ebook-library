// The one switch for everything that earns, or asks for, commission from
// Audible, Kindle or Amazon. Off since 2026-12-28 (Em's decision). Off means:
//   - store links carry no affiliate tag, in the app, on share pages and from
//     the MCP server, whatever is saved in app_settings.affiliate_tag
//   - no "grab it free" / "find it on Kindle" prompt after adding a book
//   - no Amazon Associates disclosure, as there is nothing to disclose
//   - no affiliate tag field in Admin
// The code behind each is kept, so setting this to true brings them all back.
export const COMMISSIONS = false;

export const withTag = (url, tag, on = COMMISSIONS) => (on && tag ? `${url}&tag=${tag}` : url);
