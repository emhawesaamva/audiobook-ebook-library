// t(): whole sentences by key, with {name} placeholders. Node-safe, so library
// code (status labels, prompts, the MCP server) can use it too. The React side
// (tRich, the provider) is in KindContext.jsx. (Plan Part D, R2-02)

// "{name}" → vars.name. A placeholder with no value is left as written, so a
// missing variable shows up in a test rather than as "undefined".
export function interpolate(str, vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

export function makeT(strings) {
  return function t(key, vars) {
    const s = strings[key];
    if (s === undefined) {
      // Never throw in the UI: a missing key renders as itself, and
      // test/kinds.test.js fails on any key used but not defined.
      if (typeof console !== "undefined") console.error(`Missing string: ${key}`);
      return key;
    }
    return interpolate(s, vars);
  };
}
