import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import { ExternalLink, Import, Pencil, QrCode, RefreshCw, Save, Trash2, Undo2, Wand2 } from "lucide-react";
import { instagramImportLimit, type InstagramImportPost, type InstagramSelection } from "../../backend/social/instagram_import";
import { InstagramImportPanel, type InstagramImportResult } from "./InstagramImportPanel";
import { MarkdownMessage } from "./MarkdownMessage";
import { userErrorMessage } from "../utils/errors";

const INSTAGRAM_URL = "https://www.instagram.com/andrea_langiotti/";
type Fonte = "saved" | "liked";
interface Post { id: string; url: string; author: string; caption: string; takenAt?: string; activityAt?: string; fromExport?: true; sources: Fonte[]; images: string[]; transcript?: string; summary?: string; error?: string }
type Passo = "lista" | "media" | "trascrizione" | "riassunto" | "salvataggio" | "";
interface Stato { running: boolean; passo: Passo; corrente: string; fatti: number; totale: number; utente: string; ultimo: string; errori: string[]; sessione: boolean; sessioneFine: string; sessioneSorgente: "app" | "env" | ""; authRequired: boolean; modello: string; limite: number; importAvailable?: boolean }
type Scelta = InstagramSelection;
const SCELTE: Array<{ key: Scelta; label: string; fonti: Fonte[] }> = [{ key: "liked", label: "Mi piace", fonti: ["liked"] }, { key: "saved", label: "Salvati", fonti: ["saved"] }, { key: "entrambi", label: "Entrambi", fonti: ["saved", "liked"] }];
const leggi = (key: string) => { try { return localStorage.getItem(key) || ""; } catch { return ""; } };
const scrivi = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage non disponibile */ } };

const PASSI: Array<{ key: Passo; label: string }> = [{ key: "media", label: "Estrai video" }, { key: "trascrizione", label: "Testo video" }, { key: "riassunto", label: "Riassunto" }, { key: "salvataggio", label: "Invio" }];

type Tab = "tutti" | "entrambi" | Fonte;
const TABS: Array<{ key: Tab; label: string }> = [{ key: "tutti", label: "Tutti" }, { key: "saved", label: "Salvati" }, { key: "liked", label: "Mi piace" }, { key: "entrambi", label: "Entrambi" }];
const inTab = (post: Post, tab: Tab) => tab === "tutti" || (tab === "entrambi" ? post.sources.includes("saved") && post.sources.includes("liked") : post.sources.includes(tab));

async function api<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetch(url, { method: init?.method || "GET", headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" }, body: init?.body === undefined ? undefined : JSON.stringify(init.body) });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

const data = (iso?: string) => iso ? new Date(iso).toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "2-digit" }) : "";
// Titolo della riga: la frase "In breve" del riassunto, altrimenti l'inizio della didascalia.
const titolo = (post: Post) => (post.summary?.match(/In breve:\**\s*(.+)/)?.[1] ?? post.caption.split("\n")[0] ?? "").replace(/\*+/g, "").slice(0, 140) || (post.fromExport ? "Post Instagram" : "Senza testo");

export function SocialPanel({ onStart }: { onStart: () => void }) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [stato, setStato] = useState<Stato>();
  const [tab, setTab] = useState<Tab>("tutti");
  const [aperto, setAperto] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [scelta, setScelta] = useState<Scelta>(() => (SCELTE.find(item => item.key === leggi("social.fonti"))?.key ?? "entrambi"));
  const [limite, setLimite] = useState(() => leggi("social.limite"));
  const [sessioneDraft, setSessioneDraft] = useState<string>();
  const [headerActions, setHeaderActions] = useState<HTMLElement | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [content, setContent] = useState<{ id: string; caption: string; transcript: string }>();
  const [qr, setQr] = useState("");
  const [qrOpen, setQrOpen] = useState(false);

  const ricarica = useCallback(async () => {
    try { const result = await api<{ posts: Post[]; stato: Stato }>("/api/social"); setPosts(result.posts); setStato(result.stato); }
    catch (caught) { setError(userErrorMessage(caught, "Elenco non disponibile.")); }
  }, []);

  useEffect(() => { void ricarica(); }, [ricarica]);
  useEffect(() => { setHeaderActions(document.getElementById("social-modal-actions")); }, []);
  useEffect(() => {
    if (!stato?.running) return;
    const timer = window.setInterval(() => void ricarica(), 2000);
    return () => window.clearInterval(timer);
  }, [stato?.running, ricarica]);

  async function esegui<T>(key: string, task: () => Promise<T>) {
    setBusy(key); setError("");
    try { const result = await task(); await ricarica(); return result; }
    catch (caught) { setError(userErrorMessage(caught, "Operazione non riuscita.")); }
    finally { setBusy(undefined); }
  }

  const avviaSincronizzazione = () => {
    onStart();
    return api("/api/social/sincronizza", { method: "POST", body: { fonti: SCELTE.find(item => item.key === scelta)?.fonti, limite: Number(limite) || undefined } });
  };
  const sincronizza = () => esegui("sync", avviaSincronizzazione);
  const scegli = (key: Scelta) => { setScelta(key); scrivi("social.fonti", key); };
  const cambiaLimite = (value: string) => { const pulito = value.replace(/\D/g, "").slice(0, 3); setLimite(pulito); scrivi("social.limite", pulito); };
  const salvaSessione = () => esegui("sessione", async () => {
    const sessione = sessioneDraft?.trim() ?? "";
    await api("/api/social/sessione", { method: "PUT", body: { sessione } });
    setSessioneDraft(undefined);
    if (sessione) await avviaSincronizzazione();
  });
  const importa = (posts: InstagramImportPost[]) => esegui("importa", () => api<InstagramImportResult>("/api/social/importa", { method: "POST", body: { posts } }));
  const rigenera = (post: Post, input?: { caption: string; transcript: string }) => esegui(post.id, async () => {
    await api(`/api/social/${post.id}/riassunto`, { method: "POST", body: input ?? {} });
    if (input) setContent(undefined);
  });
  const elimina = (post: Post) => esegui(post.id, () => api(`/api/social/${post.id}`, { method: "DELETE" }));

  const apriQr = () => void QRCode.toDataURL(INSTAGRAM_URL, { width: 640, margin: 2 }).then(src => { setQr(src); setQrOpen(true); }).catch(() => setError("QR non generato."));

  const visibili = posts.filter(post => inTab(post, tab));
  const conteggio = (key: Tab) => posts.filter(post => inTab(post, key)).length;
  const importMax = Math.min(instagramImportLimit, Math.max(1, Math.floor(Number(limite) || stato?.limite || 30)));
  const mostraSessione = sessioneDraft !== undefined || stato?.sessione === false;
  const toolbar = <div className="social-toolbar">
    <button type="button" className="social-sync" onClick={sincronizza} disabled={!!busy || mostraSessione || !stato?.sessione || stato.running}>
      <RefreshCw size={15} className={stato?.running ? "spin" : undefined} /> Sincronizza
    </button>
    <button type="button" className="social-sync" aria-label="QR Instagram" title="QR Instagram" onClick={apriQr}><QrCode size={15} /></button>
    {stato?.importAvailable && <button type="button" className="social-sync" disabled={!!busy || stato.running} aria-expanded={importOpen} aria-label="Importa da Instagram" title="Importa da Instagram" onClick={() => setImportOpen(current => !current)}><Import size={15} /><span className="social-import-label"> Importa da Instagram</span></button>}
  </div>;

  return (
    <div className="social-panel">
      {headerActions ? createPortal(toolbar, headerActions) : toolbar}
      {qrOpen && qr && createPortal(<div className="social-qr" role="dialog" aria-label="QR Instagram" onClick={() => setQrOpen(false)}>
        <div onClick={event => event.stopPropagation()}>
          <img src={qr} alt="QR del mio account Instagram" />
          <b>@andrea_langiotti</b>
          <div><button type="button" onClick={() => setQrOpen(false)}>Chiudi</button></div>
        </div>
      </div>, document.body)}
      <div className="social-bar">
        <div className="cand-status">
          {stato && <span className={stato.sessione && !stato.authRequired ? "ok" : undefined}>{!stato.sessione ? "Non configurato" : stato.authRequired ? "Accesso da rinnovare" : stato.utente ? `@${stato.utente}` : "Sessione configurata"}</span>}
          <a className="social-instagram-link" href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Apri Instagram</a>
          <button type="button" className="social-qr-tasto" onClick={apriQr}><QrCode size={14} /> QR Instagram</button>
          {stato?.ultimo && <span>Ultimo {new Date(stato.ultimo).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>}
        </div>
        <div className="social-sessione">
          <label className="social-sessione-label" htmlFor={mostraSessione ? "social-sessione-input" : undefined}>ID_SESSION</label>
          {!mostraSessione ? <>
            {stato?.sessione && <span className="social-key" title={`ID_SESSION ${stato.sessioneSorgente === "env" ? "da .env — salvalo nell'app" : "salvato nell'app"}`}><span aria-hidden="true">••••••••••••</span>{stato.sessioneFine}</span>}
            {stato?.sessioneSorgente === "env" && <span className="social-sessione-note">da .env</span>}
            <button type="button" disabled={!stato || !!busy || stato.running} onClick={() => setSessioneDraft("")} aria-label="Modifica ID_SESSION" title="Modifica ID_SESSION"><Pencil size={13} /></button>
          </> : <form className="social-sessione-form" onSubmit={event => { event.preventDefault(); void salvaSessione(); }}>
            <input id="social-sessione-input" type="password" autoComplete="off" spellCheck={false} value={sessioneDraft ?? ""} placeholder={stato?.sessione ? "Incolla il cookie sessionid (vuoto per rimuovere)" : "Incolla il valore di sessionid"} disabled={!!busy || stato?.running} onChange={event => setSessioneDraft(event.target.value)} />
            <button type="submit" className="go" disabled={!!busy || stato?.running || (!stato?.sessione && !sessioneDraft?.trim())}>
              {sessioneDraft?.trim() || !stato?.sessione ? <Save size={14} aria-label="Salva e sincronizza" /> : "Rimuovi ID_SESSION"}
            </button>
            {stato?.sessione && <button type="button" onClick={() => setSessioneDraft(undefined)} disabled={!!busy} aria-label="Annulla modifiche" title="Annulla"><Undo2 size={13} /></button>}
          </form>}
        </div>
        <div className="cand-actions social-opzioni">
          {SCELTE.map(item => <label key={item.key} className="social-check"><input type="radio" name="social-fonti" checked={scelta === item.key} disabled={!!busy || stato?.running} onChange={() => scegli(item.key)} />{item.label}</label>)}
          <label className="social-check">Max<input type="text" inputMode="numeric" className="social-max" value={limite} placeholder={String(stato?.limite ?? 30)} disabled={!!busy || stato?.running} onChange={event => cambiaLimite(event.target.value)} /></label>
        </div>
      </div>
      {stato?.importAvailable && importOpen && <InstagramImportPanel selection={scelta} max={importMax} disabled={!!busy || stato.running} onImport={importa} />}
      {stato?.running && <Avanzamento stato={stato} />}
      {error && <p className="cand-error">{error}</p>}
      {stato?.errori.map(item => <p key={item} className="cand-error">{item}</p>)}
      <div className="cand-tabs" role="tablist">
        {TABS.map(entry => <button key={entry.key} type="button" role="tab" aria-selected={tab === entry.key} className={tab === entry.key ? "active" : ""} onClick={() => setTab(entry.key)}>{entry.label} {conteggio(entry.key)}</button>)}
      </div>
      <div className="cand-list social-list">
        {!visibili.length && <p className="cand-empty">Vuoto.</p>}
        {visibili.map(post => {
          const open = aperto === post.id;
          return (
            <div key={post.id} className={`cand-item${post.error ? " due" : ""}`}>
              <button type="button" className="cand-head" onClick={() => setAperto(open ? undefined : post.id)} aria-expanded={open}>
                {post.images[0] ? <img className="social-thumb" src={post.images[0]} alt="" loading="lazy" /> : <span className="social-thumb" />}
                <span className="cand-title"><strong>{titolo(post)}</strong><small>{[post.author && `@${post.author}`, data(post.takenAt ?? post.activityAt), post.transcript && "video"].filter(Boolean).join(" · ")}</small></span>
                {post.sources.map(source => <span key={source} className="cand-badge">{source === "saved" ? "salvato" : "♥"}</span>)}
                {!post.summary && !post.error && <span className="cand-badge">{post.fromExport ? "Importato" : "…"}</span>}
              </button>
              {open && (
                <div className="cand-body">
                  {post.error && <p className="cand-error">{post.error}</p>}
                  <div className={`social-content${post.images.length === 1 ? " single" : ""}`}>
                    {post.images.length > 0 && <div className="social-gallery">{post.images.map(src => <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt="" loading="lazy" /></a>)}</div>}
                    {post.summary && <div className="social-summary"><MarkdownMessage content={post.summary} privateMode={false} /></div>}
                  </div>
                  <div className="cand-actions">
                    <a href={post.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> Instagram</a>
                    {(!post.fromExport || post.summary) && <button type="button" disabled={!!busy} onClick={() => rigenera(post)}><Wand2 size={14} /> {busy === post.id ? "…" : "Rigenera"}</button>}
                    {post.fromExport && content?.id !== post.id && <button type="button" disabled={!!busy} onClick={() => setContent({ id: post.id, caption: post.caption, transcript: post.transcript ?? "" })}><Pencil size={14} /> {post.summary ? "Modifica contenuto" : "Aggiungi contenuto"}</button>}
                    <button type="button" disabled={!!busy} onClick={() => elimina(post)} aria-label="Elimina" title="Elimina"><Trash2 size={14} /></button>
                  </div>
                  {content?.id === post.id && <form className="social-import-content" onSubmit={event => { event.preventDefault(); void rigenera(post, { caption: content.caption, transcript: content.transcript }); }}>
                    <label>Didascalia<textarea rows={3} maxLength={4000} value={content.caption} disabled={!!busy} onChange={event => setContent({ ...content, caption: event.target.value })} /></label>
                    <label>Trascrizione<textarea rows={4} maxLength={12000} value={content.transcript} disabled={!!busy} onChange={event => setContent({ ...content, transcript: event.target.value })} /></label>
                    <div className="cand-actions">
                      <button type="submit" disabled={!!busy || (!content.caption.trim() && !content.transcript.trim())}><Wand2 size={14} /> {busy === post.id ? "Riassumo…" : "Salva e riassumi"}</button>
                      <button type="button" disabled={!!busy} onClick={() => setContent(undefined)}>Annulla</button>
                    </div>
                  </form>}
                  {post.caption && <details className="social-text"><summary>Didascalia</summary><p>{post.caption}</p></details>}
                  {post.transcript && <details className="social-text"><summary>Trascrizione</summary><p>{post.transcript}</p></details>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Barra generale (post finiti / totale) e i quattro passi del post in lavorazione. */
function Avanzamento({ stato }: { stato: Stato }) {
  if (stato.passo === "lista" || !stato.totale) return <div className="social-progress"><div className="social-progress-head"><strong>Leggo i post…</strong></div><div className="social-progress-bar is-indeterminate"><span /></div></div>;
  const attuale = PASSI.findIndex(item => item.key === stato.passo);
  return (
    <div className="social-progress">
      <div className="social-progress-head"><strong>{Math.min(stato.fatti + 1, stato.totale)}/{stato.totale} post</strong><span>{stato.corrente}</span></div>
      <div className="social-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={stato.totale} aria-valuenow={stato.fatti}><span style={{ width: `${(stato.fatti / stato.totale) * 100}%` }} /></div>
      <ol className="social-steps">
        {PASSI.map((item, index) => <li key={item.key} className={index < attuale ? "done" : index === attuale ? "now" : undefined}>{index < attuale ? "✓" : index === attuale ? <span className="social-dot" /> : index + 1} {item.label}</li>)}
      </ol>
    </div>
  );
}
