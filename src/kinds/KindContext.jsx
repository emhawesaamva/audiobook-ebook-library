// The active library's kind, for components: useKind() → { kind, config, t,
// tRich, icons }. The provider wraps the signed-in app and the shared page;
// anything outside one (landing, sign-in) gets the default kind. (Plan R2-01)
import { createContext, useContext, useMemo, Fragment, createElement } from "react";
import { kindConfig, kindT, DEFAULT_KIND } from "./index.js";
import { kindIcons } from "./icons.jsx";
import { interpolate, makeT } from "./translate.js";

// tRich: a sentence with inline markup, e.g. "Use <strong>Paste a list</strong>".
// Each <tag>…</tag> is rendered by renderers[tag](text, i); <strong> defaults to
// a plain <strong>. Tags don't nest; that's all the copy needs.
//
// The template's markup is parsed BEFORE {placeholders} are filled, piece by
// piece, so a value can never be read as markup: a book titled "a <b>x</b>"
// shows those characters rather than breaking the sentence.
export function richText(str, renderers = {}, vars) {
  const fill = (x) => interpolate(x, vars);
  const parts = [];
  const re = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(str))) {
    if (m.index > last) parts.push(fill(str.slice(last, m.index)));
    const [, tag, raw] = m;
    const text = fill(raw);
    const render = renderers[tag] ?? (tag === "strong" ? (txt, k) => createElement("strong", { key: k }, txt) : null);
    if (!render) throw new Error(`No renderer for <${tag}> in: ${str}`);
    parts.push(createElement(Fragment, { key: `r${i}` }, render(text, i)));
    i++;
    last = re.lastIndex;
  }
  if (last < str.length) parts.push(fill(str.slice(last)));
  return parts.length === 1 && typeof parts[0] === "string" ? parts[0] : parts;
}

function build(kind, override) {
  const config = override ?? kindConfig(kind);
  const t = override ? makeT(config.strings) : kindT(kind);
  const tRich = (key, vars, renderers) => {
    const raw = config.strings[key];
    if (raw === undefined) return t(key); // logs and returns the key
    return richText(raw, renderers, vars);
  };
  return { kind, config, t, tRich, icons: kindIcons(kind) };
}

const KindContext = createContext(build(DEFAULT_KIND));

// `config` replaces the registered kind's config: for tests, and for checking a
// kind before it is registered.
export function KindProvider({ kind = DEFAULT_KIND, config, children }) {
  const value = useMemo(() => build(kind, config), [kind, config]);
  return <KindContext.Provider value={value}>{children}</KindContext.Provider>;
}

export function useKind() {
  return useContext(KindContext);
}
