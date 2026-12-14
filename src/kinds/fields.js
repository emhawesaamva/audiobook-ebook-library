// Field lists derived from the registry (src/kinds/sharedFields.js + a kind's
// own config.fields). Node-safe. Every consumer that used to declare its own
// list asks here instead, so a field added to a kind reaches all of them
// (plan R3-01).
import { SHARED_FIELDS } from "./sharedFields.js";

export function allFields(config) {
  return [...SHARED_FIELDS, ...config.fields];
}

const position = (m) => (typeof m === "number" ? m : m.at);

// The fields in one list, in that list's order, as { field, opts } where opts
// is the membership's extra options ({} for a bare position).
const cache = new WeakMap();
export function fieldEntries(config, list) {
  if (!cache.has(config)) cache.set(config, new Map());
  const byList = cache.get(config);
  if (!byList.has(list)) {
    const entries = allFields(config)
      .filter((f) => f.in?.[list] != null)
      .map((f) => ({ field: f, at: position(f.in[list]), opts: typeof f.in[list] === "object" ? f.in[list] : {} }))
      .sort((a, b) => a.at - b.at);
    const seen = new Set();
    for (const e of entries) {
      if (seen.has(e.at)) throw new Error(`Two fields at position ${e.at} of "${list}"`);
      seen.add(e.at);
    }
    byList.set(list, entries);
  }
  return byList.get(list);
}

// Just the keys, in order.
export function fieldList(config, list) {
  return fieldEntries(config, list).map((e) => e.field.key);
}

// key → label for a list's fields (the import preview's mapping table).
export function fieldLabels(config, list = "mappable") {
  return Object.fromEntries(fieldEntries(config, list).map((e) => [e.field.key, e.field.label]));
}

// The AI mapping prompt's field list: "title (required), author, …".
export function mappingFieldText(config) {
  return fieldEntries(config, "mappable")
    .map(({ field }) => (field.mapHint ? `${field.key} (${field.mapHint})` : field.key))
    .join(", ");
}

// The book form's empty state. Arrays are fresh per call.
export function emptyForm(config) {
  return Object.fromEntries(fieldEntries(config, "form").map(({ field, opts }) => [
    field.key, Array.isArray(opts.empty) ? [...opts.empty] : opts.empty,
  ]));
}

// MCP write-tool properties. Schemas name shared enums as "$NAME"; the caller
// passes their values.
export function mcpProperties(config, enums) {
  const resolve = (v) => (typeof v === "string" && v.startsWith("$") ? enums[v.slice(1)] : v);
  return Object.fromEntries(fieldEntries(config, "mcp").map(({ field, opts }) => [
    field.key, Object.fromEntries(Object.entries(opts.schema).map(([k, v]) => [k, resolve(v)])),
  ]));
}

// Copy a list's fields from a source object, in the list's order.
// `override` supplies values the source doesn't hold under the field's own
// name (a different property, a default, a transform); a key present in
// override wins even when its value is undefined.
export function copyFields(config, list, src, override = {}) {
  const out = {};
  for (const { field, opts } of fieldEntries(config, list)) {
    const k = field.key;
    out[k] = k in override ? override[k] : opts.orNull ? src[k] || null : src[k];
  }
  return out;
}

// The field playing a role (e.g. "secondaryCreator"), or null.
export function fieldWithRole(config, role) {
  return config.fields.find((f) => f.role === role) ?? null;
}
