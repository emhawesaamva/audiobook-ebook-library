// StoryLib's chrome (D-01). Same shape as audiolib.js. Served on storylib.io
// since R8; preview hosts reach it with ?app=storylib.
export default {
  id: "storylib",
  name: "StoryLib",
  tld: ".io",
  domain: "storylib.io",
  titleSuffix: "StoryLib.io",
  recommenderName: "StoryLib",
  affiliateDisclosure: "As an Amazon Associate, StoryLib.io earns from qualifying purchases.",
  defaultKind: "ebook",
  // Live since R8 (D-16): audiobook share links on storylib.io and ebook ones
  // on audiolib.io redirect here.
  live: true,
  // D-13: Google's consent screen names AudioLib, so say up front that the
  // account is shared.
  signInNote: "StoryLib and AudioLib share one account — sign in with the same email or Google account you use on AudioLib.",
  mcpUrl: "https://storylib.io/api/mcp",
  mcp: {
    name: "storylib",
    title: "StoryLib",
    version: "1.0.0",
    websiteUrl: "https://storylib.io",
    description: "One ebook library: what you have read, loved, abandoned, and want next.",
    icons: [
      { src: "https://storylib.io/favicon.svg", mimeType: "image/svg+xml" },
      { src: "https://storylib.io/apple-touch-icon.png", mimeType: "image/png", sizes: ["180x180"] },
      { src: "https://storylib.io/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
    ],
  },
};
