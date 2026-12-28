// The connector guide tells people how many tools Claude should list; keep it
// in step with the server for both apps.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mcpSurface } from "../api/_lib/mcp-tools.js";

test("McpTokens' tool count matches the MCP server", () => {
  const jsx = readFileSync(new URL("../src/components/McpTokens.jsx", import.meta.url), "utf8");
  const said = Number(/Claude should then list (\d+) tools/.exec(jsx)?.[1]);
  assert.equal(said, mcpSurface().tools.length);
  assert.equal(said, mcpSurface({ kind: "ebook" }).tools.length);
});
