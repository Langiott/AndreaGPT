import { useState, type ChangeEvent } from "react";
import { byActivity, instagramExportFileLimit, parseInstagramExport, selectInstagramPosts, type InstagramImportPost, type InstagramSelection, type InstagramSource } from "../../backend/social/instagram_import";
import { userErrorMessage } from "../utils/errors";

export type InstagramImportResult = { added: number; updated: number; unchanged: number };

type Exports = Partial<Record<InstagramSource, InstagramImportPost[]>>;
const previewPageSize = 60;

export function InstagramImportPanel({ selection, max, disabled, onImport }: {
  selection: InstagramSelection;
  max: number;
  disabled: boolean;
  onImport: (posts: InstagramImportPost[]) => Promise<InstagramImportResult | undefined>;
}) {
  const [exports, setExports] = useState<Exports>({});
  const [selected, setSelected] = useState<Partial<Record<InstagramSelection, string[]>>>({});
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<InstagramImportResult>();
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(previewPageSize);
  const ready = selection === "entrambi" ? Boolean(exports.saved && exports.liked) : Boolean(exports[selection]);
  const candidates = selectInstagramPosts(exports, selection);
  const filtered = candidates.filter(post => `${post.author} ${post.url}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedIds = new Set((selected[selection] ?? []).slice(0, max));
  const choose = (ids: Iterable<string>) => setSelected(current => ({ ...current, [selection]: [...ids] }));
  const locked = disabled || reading;

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setError("");
    setResult(undefined);
    setReading(true);
    try {
      if (files.reduce((bytes, file) => bytes + file.size, 0) > instagramExportFileLimit) throw new Error("Seleziona file JSON fino a 20 MB complessivi.");
      const next = { ...exports };
      const seen = new Set<InstagramSource>();
      for (const file of files) {
        let value: unknown;
        try { value = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); }
        catch { throw new Error(`Il file ${file.name} non è un JSON leggibile.`); }
        const { source, posts } = parseInstagramExport(value);
        const combined = seen.has(source) ? [...(next[source] ?? []), ...posts] : posts;
        const unique = new Map<string, InstagramImportPost>();
        for (const post of combined.sort(byActivity)) if (!unique.has(post.id)) unique.set(post.id, post);
        next[source] = [...unique.values()];
        seen.add(source);
      }
      setExports(next);
      setSelected({});
      setVisibleCount(previewPageSize);
    } catch (caught) { setError(userErrorMessage(caught, "Impossibile leggere l’esportazione.")); }
    finally { setReading(false); }
  }

  async function submit() {
    const posts = candidates.filter(post => selectedIds.has(post.id));
    if (!ready || !posts.length) return;
    const imported = await onImport(posts);
    if (imported) { setResult(imported); choose([]); }
  }

  return <section className="social-import" aria-label="Importazione da Instagram">
    <p>Estrai lo ZIP di Instagram e scegli solo <code>saved_posts.json</code> o <code>liked_posts.json</code>. Per <strong>Entrambi</strong> servono i due file e vengono mostrati i post in comune.</p>
    <input type="file" accept=".json,application/json" multiple aria-label="Scegli file JSON di Instagram" disabled={locked} onChange={event => void load(event)} />
    <div className="social-import-sources" aria-live="polite">
      {exports.saved && <span>Salvati {exports.saved.length}</span>}
      {exports.liked && <span>Mi piace {exports.liked.length}</span>}
      {reading && <span>Lettura dei file…</span>}
    </div>
    {error && <p className="cand-error" role="alert">{error}</p>}
    {result && <p role="status">Nuovi {result.added} · Aggiornati {result.updated} · Già presenti o esclusi {result.unchanged}</p>}
    {ready && !candidates.length && <p role="status">Nessun post per la selezione corrente.</p>}
    {ready && candidates.length > 0 && <>
      <label className="social-import-search">Cerca nell’anteprima<input type="search" value={query} disabled={locked} onChange={event => { setQuery(event.target.value); setVisibleCount(previewPageSize); }} placeholder="Nome profilo o link" /></label>
      <div className="cand-actions">
        <button type="button" disabled={locked || !filtered.length} onClick={() => choose(filtered.slice(0, max).map(post => post.id))}>Seleziona i primi {Math.min(max, filtered.length)}</button>
        <button type="button" disabled={locked || !selectedIds.size} onClick={() => choose([])}>Deseleziona</button>
      </div>
      <ul className="social-import-posts" aria-label="Post da importare">
        {filtered.slice(0, visibleCount).map(post => <li key={post.id}>
          <label><input type="checkbox" checked={selectedIds.has(post.id)} disabled={locked || (selectedIds.size >= max && !selectedIds.has(post.id))}
            onChange={event => { if (event.target.checked) selectedIds.add(post.id); else selectedIds.delete(post.id); choose(selectedIds); }} />
            <span>{post.author ? `@${post.author}` : post.id}{post.activityAt ? ` · ${new Date(post.activityAt).toLocaleDateString("it-IT")}` : ""}</span>
          </label>
          <a href={post.url} target="_blank" rel="noopener noreferrer" aria-label={`Apri post ${post.id} su Instagram`}>Apri post</a>
        </li>)}
      </ul>
      {filtered.length > visibleCount && <button className="social-sync" type="button" disabled={locked} onClick={() => setVisibleCount(count => count + previewPageSize)}>Mostra altri post</button>}
      <button className="social-sync" type="button" disabled={locked || !selectedIds.size} onClick={() => void submit()}>Importa selezionati ({selectedIds.size})</button>
    </>}
  </section>;
}
