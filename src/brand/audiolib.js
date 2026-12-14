// AudioLib's chrome: everything that names the product rather than the format.
// Data only and Node-safe — the MCP server imports this too. (Plan R1-03)
export default {
  id: "audiolib",
  name: "AudioLib",
  // The wordmark renders as name + tld, with the tld in the accent colour.
  tld: ".io",
  domain: "audiolib.io",
  titleSuffix: "AudioLib.io",
  // Written to books.recommended_by when the app itself suggests a book.
  recommenderName: "AudioLib",
  affiliateDisclosure: "As an Amazon Associate, AudioLib.io earns from qualifying purchases.",
  defaultKind: "audiobook",
  // Served on its own domain. A share link for this brand's kind opened on the
  // other brand's production domain redirects here only while this is true
  // (D-16).
  live: true,
  // Shown under the sign-in form (D-13); AudioLib shows none.
  signInNote: null,
  mcpUrl: "https://audiolib.io/api/mcp",
  // The MCP handshake's serverInfo. title, websiteUrl and icons are what a
  // client shows in its connector list.
  mcp: {
    name: "audiolib",
    title: "AudioLib",
    version: "1.0.0",
    websiteUrl: "https://audiolib.io",
    description: "One audiobook library: what you have listened to, loved, abandoned, and want next.",
    icons: [
      { src: "https://audiolib.io/favicon.svg", mimeType: "image/svg+xml" },
      { src: "https://audiolib.io/apple-touch-icon.png", mimeType: "image/png", sizes: ["180x180"] },
      { src: "https://audiolib.io/icon-512.png", mimeType: "image/png", sizes: ["512x512"] },
    ],
  },
};
