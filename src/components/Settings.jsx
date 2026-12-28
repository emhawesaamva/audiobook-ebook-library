// Settings dialog: library (profile) management, Goodreads import,
// CSV/JSON export, and account info. The library dropdown at the top selects
// which library the panel configures (it also switches the active library).
import { useState, useEffect, useRef } from "react";
import { Dialog, btnPrimary, btnSecondary, btnDanger, inputCls, selectCls, selectArrowStyle, labelCls, Spinner, ConfirmRow } from "./shared.jsx";
import { booksToCSV, download } from "../lib/csv.js";
import { parseImportFile } from "../lib/importPipeline.js";
import ImportGuides from "./ImportGuides.jsx";
import ImportConfirm from "./ImportConfirm.jsx";
import UpdateConfirm from "./UpdateConfirm.jsx";
import PasteImport from "./PasteImport.jsx";
import McpTokens from "./McpTokens.jsx";
import { Upload, Download, RefreshCw, X } from "lucide-react";
import { searchBooks, resultToBook } from "../lib/metadata.js";
import { updateBook } from "../lib/db.js";
import { runImport, diffImport, formatToSource } from "../lib/importBooks.js";
import { useKind } from "../kinds/KindContext.jsx";
import { fieldList, fieldWithRole } from "../kinds/fields.js";
import { flattenBooks } from "../lib/bookUtils.js";
import { MAX_CARDS, prefsForCards } from "../lib/libbyCards.js";

const AGE_GROUPS = [
  { value: "adult", label: "Adult" },
  { value: "teens", label: "Teens" },
  { value: "children", label: "Children" },
];

export default function Settings({
  profile, profiles, books, session, cards = [],
  audibleSubscriber = false, onAudibleSubscriberChange,
  subs = {}, onSubsChange,
  alerts = false, onAlertsChange, newBooks = false, onNewBooksChange,
  autoRecommend = true, onAutoRecommendChange,
  blockedNarrators = [], onUnblockNarrator,
  onSelectProfile, onRenameProfile, onAgeGroupChange, onDeleteProfile, onImportBooks, onUpdateBooks,
  onCardsChange, onRefreshDone, onClose, onSignOut, onToast,
}) {
  const { t, tRich, config } = useKind();
  // Volumes, not entries: a series counts each of its books.
  const bookCount = flattenBooks(books ?? []).length;
  const [name, setName] = useState(profile.name);
  const [confirming, setConfirming] = useState(false);
  // The library cards being edited: a draft until Save. Always at least one
  // row, so there is somewhere to type the first code.
  const blank = { key: "", name: "", limit: "" };
  const [draft, setDraft] = useState(cards.length ? cards.map((c) => ({ ...c, limit: c.limit ?? "" })) : [blank]);
  const setCard = (i, patch) => setDraft((d) => d.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const tidied = prefsForCards(draft).libby_cards;
  const cardsChanged = JSON.stringify(tidied) !== JSON.stringify(prefsForCards(cards).libby_cards);

  // Keep the rename field in sync when a different library is selected.
  useEffect(() => { setName(profile.name); setConfirming(false); }, [profile.id, profile.name]);
  const [importing, setImporting] = useState(null); // {total, done} during import
  const [refreshing, setRefreshing] = useState(null); // {total, done, filled} during metadata refresh
  const refreshAbort = useRef(false);
  const [enrich, setEnrich] = useState(true);
  const [triage, setTriage] = useState(null); // post-import crowd suggestions
  const [pendingImport, setPendingImport] = useState(null); // AI-assisted result awaiting confirmation
  const [pendingUpdate, setPendingUpdate] = useState(null); // { result, diff, source } awaiting update confirmation
  const [analyzing, setAnalyzing] = useState(false); // AI cascade running on an uploaded file
  const fileRef = useRef(null);
  const lastProfile = profiles.length <= 1;

  // Metadata refresh: searches Audible for every book in the library and fills
  // missing narrator / duration / cover / year / asin / goodreads_rating.
  // Existing values are never overwritten. Runs fully client-side via the
  // /api/metadata proxy — no admin credentials needed.
  const refreshMetadata = async () => {
    const leafBooks = books.flatMap((b) => (b.is_series ? (b.books ?? []) : [b]));
    if (!leafBooks.length) { onToast?.({ text: "Library is empty" }); return; }
    refreshAbort.current = false;
    setRefreshing({ total: leafBooks.length, done: 0, filled: 0 });

    const norm = (s) =>
      (s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ")
        .replace(/^(the|a|an) /, "").replace(/\s+/g, " ").trim();
    const surname = (a) => norm(a).split(" ").pop() ?? "";

    let filled = 0;
    for (const book of leafBooks) {
      if (refreshAbort.current) break;
      try {
        const { source, results } = await searchBooks(`${book.title} ${book.author ?? ""}`, 5, config.kind);
        if (source === config.metadata.source) {
          const match = results.find((r) => {
            const bt = norm(book.title), rt = norm(r.title);
            if (!bt || !rt) return false;
            const titleOk = bt === rt || rt.startsWith(bt) || bt.startsWith(rt) || rt.includes(bt);
            if (!titleOk) return false;
            if (book.author && r.author) {
              const bs = surname(book.author);
              return bs.length >= 3 ? norm(r.author).includes(bs) : true;
            }
            return true;
          });
          if (match) {
            const meta = resultToBook(match, config);
            // Fill what's missing, never overwrite: the registry's "refresh" fields.
            const patch = {};
            for (const k of [...fieldList(config, "refresh"), ...config.metadata.refreshExtra]) if (!book[k] && meta[k]) patch[k] = meta[k];
            if (Object.keys(patch).length) {
              await updateBook(book.id, patch, config);
              filled++;
            }
          }
        }
      } catch { /* skip this book */ }
      await new Promise((r) => setTimeout(r, config.metadata.refreshPaceMs));
      setRefreshing((p) => p ? { ...p, done: p.done + 1, filled } : null);
    }

    const wasCancelled = refreshAbort.current;
    setRefreshing(null);
    onToast?.({ text: wasCancelled ? `Refresh stopped — ${filled} books updated` : `Refresh complete — ${filled} books updated` });
    if (filled > 0) onRefreshDone?.();
  };

  // Apply a parsed file to the library: reconcile against existing books, create
  // new ones (enriched + series-grouped) and patch changed ones via runImport,
  // then toast and surface import triage. Used by file/paste imports and by both
  // confirmation modals. Books are stamped with `source` (from the detected
  // format) so a later re-import can scope its diff to that service.
  const importParsed = async (parsed, sourceLabel, { note = null, skippedRows = 0, format = null } = {}) => {
    setImporting({ total: parsed.length, done: 0 });
    try {
      const source = formatToSource(format);
      const r = await runImport(parsed, {
        config,
        books, enrich, source, onImportBooks, onUpdateBooks, onProgress: setImporting,
      });
      if (r.allExisting) {
        onToast?.({ text: `All ${sourceLabel} books are already in this library` });
      } else {
        onToast?.({
          text: `Imported ${r.imported} books from ${sourceLabel}` +
            (r.updated ? `, updated ${r.updated}` : "") +
            (r.seriesCount ? `, organized ${r.seriesCount} series` : "") +
            (note ? ` (${note})` : "") +
            (skippedRows ? ` (${skippedRows} rows skipped)` : ""),
        });
        // Import triage: surface the crowd's favorite unread imports as a
        // ready-made starting point.
        if (r.top.length >= 2) setTriage({ imported: r.imported, top: r.top });
      }
    } catch (err) {
      onToast?.({ text: `Import failed: ${err.message}`, isError: true });
    }
    setImporting(null);
  };


  const handleImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();

    setAnalyzing(true);
    let result;
    try {
      result = await parseImportFile(text, file.name, config);
    } catch (err) {
      setAnalyzing(false);
      onToast?.({ text: `Couldn't read that file: ${err.message}`, isError: true });
      return;
    }
    setAnalyzing(false);

    if (!result.books.length) {
      onToast?.({ text: result.errors?.[0] ?? "No books found in file", isError: true });
      return;
    }
    // Confirmation rule: anything AI touched (tier 2 mapping / tier 3 repair)
    // is previewed before import; recognized clean formats import directly.
    if (result.aiUsed) {
      setPendingImport(result);
      return;
    }
    // A recognized export that overlaps the existing library is an *update*:
    // preview the diff (new / changed / no-longer-present) before applying. A
    // file with no overlap is a fresh import and lands directly, as before.
    const source = formatToSource(result.format);
    const diff = diffImport(result.books, books, { source });
    if (diff.update.length || diff.unchanged) {
      setPendingUpdate({ result, diff, source });
      return;
    }
    await importParsed(result.books, result.sourceLabel, { note: result.note, skippedRows: result.errors?.length ?? 0, format: result.format });
  };

  const confirmPendingImport = async () => {
    const r = pendingImport;
    setPendingImport(null);
    if (!r) return;
    await importParsed(r.books, r.sourceLabel, { note: r.note, skippedRows: r.errors?.length ?? 0, format: r.format });
  };

  const confirmPendingUpdate = async () => {
    const p = pendingUpdate;
    setPendingUpdate(null);
    if (!p) return;
    const { result: r } = p;
    await importParsed(r.books, r.sourceLabel, { note: r.note, skippedRows: r.errors?.length ?? 0, format: r.format });
  };

  const section = "border-t border-zinc-100 pt-4 mt-4 dark:border-zinc-800";

  return (
    <Dialog title="Library settings" onClose={onClose}>

      {/* ---- which library ---- */}
      <div>
        <label className={labelCls}>Library</label>
        <select
          value={profile.id}
          onChange={(e) => onSelectProfile(e.target.value)}
          className={selectCls}
          style={selectArrowStyle}
        >
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Everything below applies to <strong>{profile.name}</strong>.
        </p>
      </div>

      {/* ---- rename ---- */}
      <div className="mt-4">
        <label className={labelCls}>Rename this library</label>
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          <button
            onClick={() => name.trim() && name !== profile.name && onRenameProfile(name.trim())}
            disabled={!name.trim() || name === profile.name}
            className={btnSecondary}
          >
            Rename
          </button>
        </div>
      </div>

      <div className="mt-4">
        <label className={labelCls}>Profile type <span className="normal-case font-normal">(tunes AI recommendations)</span></label>
        <div className="flex gap-2">
          {AGE_GROUPS.map((ag) => (
            <button
              key={ag.value}
              onClick={() => onAgeGroupChange(ag.value)}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition cursor-pointer ${
                profile.age_group === ag.value
                  ? "border-accent-500 bg-accent-50 text-accent-700 dark:bg-accent-700/15 dark:text-accent-400"
                  : "border-zinc-300/90 text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:border-zinc-700"
              }`}
            >
              {ag.label}
            </button>
          ))}
        </div>
      </div>

      {/* Shown only once there is one: they are added from a pick on the
          Recommend tab. */}
      {fieldWithRole(config, "secondaryCreator") && blockedNarrators.length > 0 && (
        <div className="mt-4" data-blocked-narrators>
          <div className={labelCls}>Narrators never suggested</div>
          <ul className="flex flex-wrap gap-2">
            {blockedNarrators.map((n) => (
              <li key={n}>
                <button onClick={() => onUnblockNarrator?.(n)} aria-label={`Allow ${n} again`} className={`${btnSecondary} !py-1 text-xs`}>
                  {n} <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Remove a name to let their books be suggested again. Books already in your library are not affected.
          </p>
        </div>
      )}

      {/* ---- Libby ---- */}
      <div className={section}>
        <div className={labelCls}>Where you get your books <span className="normal-case font-normal">(applies to your whole account)</span></div>
        <div className="mb-1 text-sm text-zinc-600 dark:text-zinc-300">Libby library cards</div>
        <div data-library-cards className="space-y-2">
          {draft.map((c, i) => (
            <div key={i} data-library-card className="flex flex-wrap items-center gap-2">
              <input
                value={c.key} aria-label={`Library code, card ${i + 1}`}
                onChange={(e) => setCard(i, { key: e.target.value.trim().toLowerCase() })}
                placeholder="Code, e.g. lapl"
                className={`${inputCls} min-w-0 flex-1 basis-28`}
              />
              <input
                value={c.name} aria-label={`Name, card ${i + 1}`} maxLength={40}
                onChange={(e) => setCard(i, { name: e.target.value })}
                placeholder="Name (optional)"
                className={`${inputCls} min-w-0 flex-1 basis-28`}
              />
              <input
                type="number" min="1" max="99" inputMode="numeric" value={c.limit ?? ""} aria-label={`Holds allowed, card ${i + 1}`}
                onChange={(e) => setCard(i, { limit: e.target.value })}
                placeholder="Holds"
                className={`${inputCls} !w-20`}
              />
              {(draft.length > 1 || c.key) && (
                <button
                  onClick={() => setDraft((d) => (d.length > 1 ? d.filter((_, j) => j !== i) : [blank]))}
                  aria-label={`Remove card ${i + 1}`}
                  className="cursor-pointer rounded-md px-2 py-1.5 text-xs text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            onClick={() => { onCardsChange?.(tidied); onToast?.({ text: tidied.length ? `Saved ${tidied.length} library card${tidied.length === 1 ? "" : "s"}` : "Libby library cleared" }); }}
            disabled={!cardsChanged}
            className={btnSecondary}
          >
            Save
          </button>
          {draft.length < MAX_CARDS && (
            <button
              onClick={() => setDraft((d) => [...d, blank])}
              className="cursor-pointer text-xs font-medium text-accent-600 hover:text-accent-700"
            >
              + Add another library card
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          The code is the slug from your library's Libby URL (libbyapp.com/library/<strong>code</strong>). With one set, every book's
          “Libby” action searches that library directly; without it, the universal OverDrive search is used. With several
          cards, each book is checked at all of them and shows the one where it is on the shelf, or has the shortest wait.
          Holds is how many holds that card allows, for the Libby Holds tab.
        </p>

        {/* Email alerts: on for new accounts (20270107000000). They need a library card,
            because a card is what gets checked. */}
        <label data-alerts-setting className={`mt-4 flex w-fit items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300 ${cards.length ? "cursor-pointer" : "opacity-60"}`}>
          <input
            type="checkbox" checked={!!alerts && cards.length > 0} disabled={!cards.length}
            onChange={(e) => onAlertsChange?.(e.target.checked)}
            className="accent-accent-500"
          />
          Email me when a book I want can be borrowed, or a hold may be ready or come much sooner
        </label>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          {cards.length
            ? `Your libraries are checked once a day for the books you want and the ones you have on hold, and anything new is sent to ${session?.user?.email ?? "your sign-in address"}. Each book is mentioned once. Every email has a link that turns this off.`
            : "Save a library card above to use this."}
        </p>

        {/* New books: no library card needed; the catalogue is what's asked. */}
        <label data-new-books-setting className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
          <input
            type="checkbox" checked={!!newBooks}
            onChange={(e) => onNewBooksChange?.(e.target.checked)}
            className="accent-accent-500"
          />
          Email me about new books from authors and series I like
        </label>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          That's authors of books you loved or rated 4 stars or more, and series you've started. You hear once, when the
          book is out. The link in any email turns off both kinds.
        </p>

        <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
          <input
            type="checkbox"
            checked={!!audibleSubscriber}
            onChange={(e) => onAudibleSubscriberChange?.(e.target.checked)}
            className="accent-accent-500"
          />
          {t("settings.storeSubscriber")}
        </label>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          {t("settings.storeSubscriberHelp")} It is also used for the “best way to get it” advice on books you want.
        </p>
        {/* AudioLib only: the store's prices and plans come from Audible's
            catalogue, and the ebook catalogue has none. */}
        {config.kind !== "ebook" && (
          <div data-subscriptions className="mt-3 space-y-2 text-sm text-zinc-600 dark:text-zinc-300">
            {audibleSubscriber && (
              <label className="flex flex-wrap items-center gap-2">
                A credit costs me
                <input
                  key={subs.creditCost ?? "unset"} type="number" min="1" max="100" step="0.01" inputMode="decimal"
                  aria-label="What an Audible credit costs me" defaultValue={subs.creditCost ?? ""} placeholder="e.g. 14.95"
                  onBlur={(e) => {
                    const n = Math.round(Number(e.target.value) * 100) / 100;
                    const next = n > 0 && n <= 100 ? n : null;
                    if (next !== (subs.creditCost ?? null)) onSubsChange?.({ credit_cost: next });
                  }}
                  className={`${inputCls} !w-28`}
                />
                <span className="text-xs text-zinc-500 dark:text-zinc-400">Optional. With it, the advice says when cash is cheaper than a credit.</span>
              </label>
            )}
            <label className="flex w-fit cursor-pointer items-center gap-2">
              <input
                type="checkbox" checked={!!subs.kindleUnlimited}
                onChange={(e) => onSubsChange?.({ kindle_unlimited_subscriber: e.target.checked })}
                className="accent-accent-500"
              />
              I have Kindle Unlimited
            </label>
          </div>
        )}

        <label className="mt-4 flex w-fit cursor-pointer items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
          <input
            type="checkbox"
            checked={!!autoRecommend}
            onChange={(e) => onAutoRecommendChange?.(e.target.checked)}
            className="accent-accent-500"
          />
          Suggest books for me automatically
        </label>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Keeps two AI-picked suggestions in each library, chosen from your ratings. Turn it off and nothing is
          suggested unless you ask on the Recommend tab.
        </p>
      </div>

      {/* ---- import / export ---- */}
      <div className={section}>
        <div className={labelCls}>Import & export</div>
        {analyzing ? (
          <div className="flex items-center gap-3 rounded-lg border border-zinc-300/90 p-3 text-sm dark:border-zinc-700">
            <Spinner />
            <span>Reading your file…</span>
          </div>
        ) : importing ? (
          <div className="flex items-center gap-3 rounded-lg border border-zinc-300/90 p-3 text-sm dark:border-zinc-700">
            <Spinner />
            <span>Importing… {importing.done}/{importing.total}</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div className="h-full bg-accent-500 transition-all" style={{ width: `${(importing.done / importing.total) * 100}%` }} />
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => fileRef.current?.click()} className={btnSecondary}><Upload className="h-4 w-4" /> Import</button>
              <PasteImport onConfirm={(rows) => importParsed(rows, "your list")} onToast={onToast} />
              <button onClick={() => download(`${profile.name}-library.csv`, booksToCSV(books, config), "text/csv")} className={btnSecondary}><Download className="h-4 w-4" /> Export CSV</button>
              <button onClick={() => download(`${profile.name}-library.json`, JSON.stringify(books, null, 2), "application/json")} className={btnSecondary}><Download className="h-4 w-4" /> Export JSON</button>
              <input ref={fileRef} type="file" accept=".csv,.json" onChange={handleImport} className="hidden" />
            </div>
            <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              <input type="checkbox" checked={enrich} onChange={(e) => setEnrich(e.target.checked)} className="accent-accent-500" />
              {t("import.enrichLabel")}
            </label>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {tRich("settings.importHelp")}
            </p>
            <ImportGuides />
          </>
        )}
      </div>

      {/* ---- metadata refresh ---- */}
      <div className={section}>
        <div className={labelCls}>Refresh metadata</div>
        {refreshing ? (
          <div className="space-y-2">
            <div className="flex items-center gap-3 rounded-lg border border-zinc-300/90 p-3 text-sm dark:border-zinc-700">
              <Spinner />
              <div className="flex-1">
                <div className="flex justify-between text-xs text-zinc-500 dark:text-zinc-400 mb-1">
                  <span>Checking book {refreshing.done} of {refreshing.total}…</span>
                  <span>{refreshing.filled} updated</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                  <div className="h-full bg-accent-500 transition-all" style={{ width: `${(refreshing.done / refreshing.total) * 100}%` }} />
                </div>
              </div>
            </div>
            <button onClick={() => { refreshAbort.current = true; }} className={`${btnSecondary} w-full text-xs`}>
              Stop
            </button>
          </div>
        ) : (
          <>
            <button onClick={refreshMetadata} className={btnSecondary}>
              <RefreshCw className="h-4 w-4" /> Refresh this library
            </button>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              {tRich("settings.refreshHelp", { name: profile.name, minutes: Math.ceil(books.flatMap(b => b.is_series ? (b.books ?? []) : [b]).length * 0.2 / 60) })}
            </p>
          </>
        )}
      </div>

      {/* ---- MCP access ---- */}
      <div className={section}>
        <McpTokens profile={profile} onToast={onToast} />
      </div>

      {/* ---- danger zone ---- */}
      <div className={section}>
        {confirming ? (
          <ConfirmRow
            message={`Delete "${profile.name}" and all ${bookCount} book${bookCount === 1 ? "" : "s"} in it? This cannot be undone.`}
            onConfirm={onDeleteProfile}
            onCancel={() => setConfirming(false)}
          />
        ) : (
          <button onClick={() => setConfirming(true)} disabled={lastProfile} className={`${btnDanger} w-full`} title={lastProfile ? "You can't delete your only library" : undefined}>
            Delete the library “{profile.name}”{lastProfile ? " (create another first)" : ""}
          </button>
        )}
      </div>

      {/* ---- account ---- */}
      <div className={section}>
        <div className={labelCls}>Account</div>
        <div className="flex items-center justify-between text-sm">
          <span className="truncate text-zinc-600 dark:text-zinc-400">{session.user.email}</span>
          <button onClick={onSignOut} className={`${btnSecondary} !py-1.5 text-xs`}>Sign out</button>
        </div>
      </div>

      {/* Convenience close button at the bottom of the settings page. */}
      <div className={`${section} flex justify-end`}>
        <button onClick={onClose} className={btnPrimary}>OK</button>
      </div>

      {triage && (
        <Dialog title="Where to start" onClose={() => setTriage(null)}>
          <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-300">
            {t("settings.triageIntro", { n: triage.imported })}
          </p>
          <div className="mb-4 space-y-2">
            {triage.top.map((b, i) => (
              <div key={i} className="flex items-baseline justify-between gap-2 rounded-lg border border-zinc-300/90 px-3 py-2 text-sm dark:border-zinc-800">
                <span className="truncate font-medium">{i + 1}. {b.title}</span>
                <span className="shrink-0 text-xs font-semibold text-accent-600">★ {Number(b.goodreads_rating)}</span>
              </div>
            ))}
          </div>
          <button onClick={() => setTriage(null)} className={`${btnPrimary} w-full`}>Got it</button>
        </Dialog>
      )}

      {pendingImport && (
        <ImportConfirm result={pendingImport} onConfirm={confirmPendingImport} onCancel={() => setPendingImport(null)} />
      )}

      {pendingUpdate && (
        <UpdateConfirm
          diff={pendingUpdate.diff}
          sourceLabel={pendingUpdate.result.sourceLabel}
          onConfirm={confirmPendingUpdate}
          onCancel={() => setPendingUpdate(null)}
        />
      )}

    </Dialog>
  );
}
