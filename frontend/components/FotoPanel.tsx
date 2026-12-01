import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FotoCollegamento } from './FotoCollegamento';
import { AlertTriangle, Check, CheckCheck, ChevronLeft, ChevronRight, FolderPlus, Link2, Maximize, Minimize, RefreshCw, Search, Square, Trash2, X } from "lucide-react";
import type { Collection } from "../../backend/office/office_collections";
import { userErrorMessage } from "../utils/errors";
import { SearchField } from "./SearchField";

type Passo = "" | "collegamento" | "elenco" | "analisi" | "volti";
interface Stato { running: boolean; passo: Passo; fatti: number; totale: number; foto: number; errori: string[]; ultimo: string; collegato: boolean; dispositivo: string; ip: string; porta: number | ""; categorie: Record<string, number> }
interface Persona { id: number; nome: string; copertina: number; n: number }
interface Foto { id: number; data: number; categoria: string }
interface Volto { id: number; persona: number | null; nome: string | null; confermato: number }
interface Dettaglio { id: number; remoto: string; scattata: number; categoria: string; tag: string; testo: string; volti: Volto[] }

const PAGINA = 72;
const CESTINO = "cestino";
const VOLTI_RIGA = 10;
const PASSI: Record<Passo, string> = { "": "", collegamento: "Collego…", elenco: "Leggo la galleria…", analisi: "Analisi", volti: "Raggruppo i volti…" };

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
const leggi = (key: string) => { try { return localStorage.getItem(key) || ""; } catch { return ""; } };
const data = (secondi?: number) => secondi ? new Date(secondi * 1000).toLocaleDateString("it-IT", { day: "2-digit", month: "short", year: "numeric" }) : "";
const thumb = (id: number) => `/media/foto/thumbs/${id}.jpg`;
const volto = (id: number) => `/media/foto/volti/${id}.jpg`;

type RiepilogoFoto = Pick<Stato, "foto" | "categorie">;
let riepilogoMemoria: RiepilogoFoto | undefined;
function riepilogoSalvato(): RiepilogoFoto | undefined {
  if (riepilogoMemoria) return riepilogoMemoria;
  try {
    const saved = JSON.parse(leggi("foto.riepilogo"));
    if (typeof saved?.foto === "number" && saved.categorie && typeof saved.categorie === "object" && !Array.isArray(saved.categorie)
      && Object.values(saved.categorie).every(value => typeof value === "number")) return saved;
  } catch { /* riepilogo non ancora disponibile */ }
  return undefined;
}

export function FotoPanel() {
  const [stato, setStato] = useState<Stato>();
  const [riepilogo, setRiepilogo] = useState<RiepilogoFoto | undefined>(riepilogoSalvato);
  const [persone, setPersone] = useState<Persona[]>([]);
  const [foto, setFoto] = useState<Foto[]>([]);
  const [totale, setTotale] = useState(0);
  const [q, setQ] = useState("");
  const [cerca, setCerca] = useState("");
  const [persona, setPersona] = useState<number>();
  const [scegliProfilo, setScegliProfilo] = useState<number>();
  const [categoria, setCategoria] = useState("");
  const [aperta, setAperta] = useState<number>();
  const [selezione, setSelezione] = useState<Set<number>>(new Set());
  const [chiediElimina, setChiediElimina] = useState<number[]>();
  const [fotoDaAssociare, setFotoDaAssociare] = useState<number[]>();
  const tocco = useRef<{ timer?: number; lungo?: boolean }>({});
  const [collega, setCollega] = useState(false);
  const [error, setError] = useState("");
  const [tuttiVolti, setTuttiVolti] = useState(false);
  const [intero, setIntero] = useState(() => leggi("foto.intero") === "1");
  const fondo = useRef<HTMLDivElement>(null);
  const fotoCaricate = useRef(0);
  const caricamento = useRef<{ filtro: string; chiamata?: symbol }>({ filtro: "" });
  const [aggiornamento, setAggiornamento] = useState(false);
  const [revision, setRevision] = useState(0);
  const versioneIndice = useRef("");
  // Comandi nell'intestazione della finestra, accanto al titolo (slot della Modal).
  const [testata, setTestata] = useState<HTMLElement | null>(null);
  useEffect(() => { setTestata(document.getElementById("foto-modal-actions")); }, []);
  // Schermo intero: classe sulla finestra che contiene il pannello, ricordata tra un'apertura e l'altra.
  useEffect(() => {
    testata?.closest(".modal")?.classList.toggle("foto-intero", intero);
    try { localStorage.setItem("foto.intero", intero ? "1" : "0"); } catch { /* storage non disponibile */ }
  }, [testata, intero]);

  const ricaricaStato = useCallback(async () => {
    try {
      const nuovo = await api<Stato>("/api/foto/stato");
      setStato(nuovo);
      riepilogoMemoria = { foto: nuovo.foto, categorie: nuovo.categorie };
      setRiepilogo(riepilogoMemoria);
      try { localStorage.setItem("foto.riepilogo", JSON.stringify(riepilogoMemoria)); } catch { /* storage non disponibile */ }
    } catch (caught) { setError(userErrorMessage(caught, "Stato non disponibile.")); }
  }, []);
  const ricaricaPersone = useCallback(async () => {
    try { setPersone((await api<{ persone: Persona[] }>("/api/foto/persone")).persone.sort((a, b) => (a.nome || "\uffff").localeCompare(b.nome || "\uffff", "it", { sensitivity: "base", numeric: true }) || a.id - b.id)); } catch { /* indice ancora vuoto */ }
  }, []);
  const filtro = JSON.stringify([cerca, persona, categoria]);
  const cestino = categoria === CESTINO;
  const carica = useCallback(async (offset: number) => {
    const corrente = caricamento.current;
    if (corrente.filtro !== filtro || corrente.chiamata) return;
    const chiamata = Symbol();
    corrente.chiamata = chiamata;
    const params = new URLSearchParams({ q: "", offset: String(offset), limit: String(PAGINA) });
    if (cestino) params.set("categoria", CESTINO);
    else {
      if (cerca) params.set("persone", cerca);
      if (persona) params.set("persona", String(persona));
      // Con una persona scelta valgono tutte le sue foto, anche quelle classificate come screenshot o schermo.
      else if (categoria && !cerca) params.set("categoria", categoria);
    }
    try {
      const result = await api<{ foto: Foto[]; totale: number }>(`/api/foto/lista?${params}`);
      if (caricamento.current !== corrente) return;
      setFoto(prev => {
        if (!offset) return result.foto;
        const presenti = new Set(prev.map(item => item.id));
        return [...prev, ...result.foto.filter(item => !presenti.has(item.id))];
      });
      fotoCaricate.current = offset + result.foto.length;
      setTotale(result.totale);
      setRevision(value => value + 1);
    } catch (caught) {
      if (caricamento.current === corrente) setError(userErrorMessage(caught, "Ricerca non riuscita."));
    } finally { if (corrente.chiamata === chiamata) corrente.chiamata = undefined; }
  }, [cerca, persona, categoria, cestino, filtro]);

  useEffect(() => { void ricaricaStato(); void ricaricaPersone(); }, [ricaricaStato, ricaricaPersone]);
  useEffect(() => {
    caricamento.current = { filtro };
    fotoCaricate.current = 0;
    setFoto([]);
    setTotale(0);
    fondo.current?.closest(".modal-body")?.scrollTo({ top: 0 });
    void carica(0);
    return () => { caricamento.current = { filtro: "" }; };
  }, [carica, filtro]);
  useEffect(() => { if (categoria === "persone") void ricaricaPersone(); }, [categoria, ricaricaPersone]);
  useEffect(() => { const timer = window.setTimeout(() => setCerca(q.trim()), 350); return () => window.clearTimeout(timer); }, [q]);
  useEffect(() => {
    const timer = window.setInterval(() => void ricaricaStato(), stato?.running ? 2000 : 20000);
    return () => window.clearInterval(timer);
  }, [stato?.running, ricaricaStato]);
  useEffect(() => {
    if (!stato) return;
    const versione = `${stato.foto}:${stato.ultimo}`;
    if (versioneIndice.current && versioneIndice.current !== versione) setAggiornamento(true);
    if (versioneIndice.current !== versione && !stato.running) void ricaricaPersone();
    versioneIndice.current = versione;
  }, [stato, ricaricaPersone]);
  useEffect(() => {
    const nodo = fondo.current;
    if (!nodo || !fotoCaricate.current || fotoCaricate.current >= totale) return;
    const osservatore = new IntersectionObserver(entries => { if (entries[0].isIntersecting) void carica(fotoCaricate.current); }, { root: nodo.closest(".modal-body"), rootMargin: "0px 0px 1400px" });
    osservatore.observe(nodo);
    return () => osservatore.disconnect();
  }, [revision, totale, carica]);

  function aggiornaGriglia() {
    caricamento.current = { filtro };
    setAggiornamento(false);
    fondo.current?.closest(".modal-body")?.scrollTo({ top: 0 });
    void carica(0);
  }

  async function azione(task: () => Promise<unknown>) {
    setError("");
    try { await task(); } catch (caught) { setError(userErrorMessage(caught, "Operazione non riuscita.")); }
  }
  function alterna(id: number) {
    setSelezione(prev => { const nuova = new Set(prev); if (!nuova.delete(id)) nuova.add(id); return nuova; });
  }
  function scegliCategoria(next: string) {
    if (cestino !== (next === CESTINO)) {
      window.clearTimeout(tocco.current.timer);
      tocco.current.lungo = false;
      setQ("");
      setCerca("");
      setSelezione(new Set());
      setAperta(undefined);
      setScegliProfilo(undefined);
    }
    setCategoria(next);
    setPersona(undefined);
  }
  async function elimina(ids: number[]) {
    await azione(async () => {
      await api("/api/foto/elimina", { ids });
      setSelezione(new Set());
      setAperta(undefined);
      const rimossi = new Set(ids);
      setFoto(current => current.filter(item => !rimossi.has(item.id)));
      fotoCaricate.current = Math.max(0, fotoCaricate.current - ids.length);
      setTotale(current => Math.max(0, current - ids.length));
      setRevision(value => value + 1);
      if (cestino) aggiornaGriglia();
      await Promise.all([ricaricaPersone(), ricaricaStato()]);
    });
  }
  const selezionata = persone.find(item => item.id === persona);
  const visibili = persone.filter(item => !cerca || item.nome.toLocaleLowerCase().includes(cerca.toLocaleLowerCase()));
  const categorie = Object.entries(riepilogo?.categorie ?? {});

  const comandi = (
    <div className="foto-testata">
      <SearchField className="foto-cerca" label="Cerca persone" value={q} onChange={value => { if (cestino) scegliCategoria(""); setQ(value); setPersona(undefined); setScegliProfilo(undefined); }} />
      <button type="button" className="foto-tasto foto-icona foto-intero-toggle" onClick={() => setIntero(!intero)} aria-label={intero ? "Riduci" : "Schermo intero"} title={intero ? "Riduci" : "Schermo intero"}>{intero ? <Minimize size={14} /> : <Maximize size={14} />}</button>
      <button type="button" className={`foto-tasto${collega ? " active" : ""}`} onClick={() => setCollega(!collega)} aria-expanded={collega} title={stato?.collegato ? `Collegato · ${stato.dispositivo}` : "Non collegato"}>
        <span className={`foto-punto${stato?.collegato ? " ok" : ""}`} /><Link2 size={14} /><span className="foto-etichetta">Collega</span>
      </button>
      <button type="button" className="foto-tasto go" disabled={!stato?.collegato || stato.running} onClick={() => azione(async () => { await api("/api/foto/aggiorna", {}); await ricaricaStato(); })} title="Aggiorna foto nuove, eliminate e persone">
        <RefreshCw size={14} className={stato?.running ? "spin" : undefined} /><span className="foto-etichetta">Aggiorna</span>
      </button>
    </div>
  );

  return (
    <div className="foto-panel">
      {testata ? createPortal(comandi, testata) : comandi}
      {collega && <Collega stato={stato} onFatto={async () => { setCollega(false); await ricaricaStato(); }} />}
      {stato?.running && <Avanzamento stato={stato} onFerma={() => azione(() => api("/api/foto/ferma", {}))} />}
      <Avvisi voci={[...(error ? [error] : []), ...(stato?.errori ?? [])]} />
      {aggiornamento && <button type="button" className="foto-tasto foto-griglia-aggiorna" onClick={aggiornaGriglia}>Aggiorna griglia</button>}

      <Schede>
        <button type="button" role="tab" aria-selected={!categoria} className={!categoria ? "active" : ""} onClick={() => scegliCategoria("")}>Tutte {riepilogo?.foto ?? ""}</button>
        {categorie.map(([nome, n]) => <button key={nome} type="button" role="tab" aria-selected={categoria === nome} className={categoria === nome ? "active" : ""} onClick={() => scegliCategoria(categoria === nome ? "" : nome)}>{nome} {n}</button>)}
        <button type="button" role="tab" aria-selected={cestino} className={cestino ? "active" : ""} onClick={() => scegliCategoria(CESTINO)}>Cestino</button>
      </Schede>

      {(categoria === "persone" || !!cerca) && persone.length > 0 && (
        <div className={`foto-volti${tuttiVolti ? " tutti" : ""}`} role="list">
          {visibili.slice(0, tuttiVolti ? undefined : VOLTI_RIGA).concat(!tuttiVolti && visibili.slice(VOLTI_RIGA).some(item => item.id === persona) ? visibili.filter(item => item.id === persona) : []).map(item => (
            <button key={item.id} type="button" role="listitem" className={`foto-volto${persona === item.id ? " active" : ""}`} onClick={() => { setScegliProfilo(undefined); setPersona(persona === item.id ? undefined : item.id); }} onContextMenu={event => { event.preventDefault(); setQ(""); setCategoria("persone"); setPersona(item.id); setSelezione(new Set()); setScegliProfilo(item.id); }} title={`${item.nome || "Senza nome"} · ${item.n}`}>
              <img src={volto(item.copertina)} alt="" loading="lazy" />
              <span>{item.nome || "?"}</span>
            </button>
          ))}
          {visibili.length > VOLTI_RIGA && <button type="button" className="foto-altri" onClick={() => setTuttiVolti(!tuttiVolti)} aria-expanded={tuttiVolti}>{tuttiVolti ? "−" : `+${visibili.length - VOLTI_RIGA}`}</button>}
        </div>
      )}
      {selezionata && <SchedaPersona key={selezionata.id} persona={selezionata} persone={persone} onCambio={async (via) => { if (via) setPersona(undefined); await ricaricaPersone(); }} onErrore={setError} />}
      {scegliProfilo === persona && scegliProfilo && <div className="foto-profilo-scelta" role="status"><span>Scegli una foto di {selezionata?.nome || "questa persona"} per il profilo.</span><button type="button" aria-label="Annulla scelta foto profilo" title="Annulla" onClick={() => setScegliProfilo(undefined)}><X size={14} /></button></div>}

      {(cerca || persona || categoria) && <small className="foto-conta">{totale} foto{cestino ? " da rivedere" : ""}</small>}
      <div className="foto-griglia">
        {foto.map((item, index) => (
          <button key={item.id} type="button" className={selezione.has(item.id) ? "scelta" : undefined} aria-pressed={selezione.size ? selezione.has(item.id) : undefined}
            onClick={() => {
              if (scegliProfilo === persona && scegliProfilo) {
                void azione(async () => { await api(`/api/foto/persone/${scegliProfilo}`, { copertina: item.id }); setScegliProfilo(undefined); await ricaricaPersone(); });
                return;
              }
              if (tocco.current.lungo) { tocco.current.lungo = false; return; }
              if (selezione.size) { alterna(item.id); return; }
              window.clearTimeout(tocco.current.timer);
              tocco.current.timer = window.setTimeout(() => setAperta(index), 230);
            }}
            onDoubleClick={() => { window.clearTimeout(tocco.current.timer); if (!scegliProfilo && !selezione.size) alterna(item.id); }}
            onTouchStart={() => { if (scegliProfilo) return; tocco.current.lungo = false; window.clearTimeout(tocco.current.timer); tocco.current.timer = window.setTimeout(() => { tocco.current.lungo = true; alterna(item.id); navigator.vibrate?.(15); }, 450); }}
            onTouchMove={() => window.clearTimeout(tocco.current.timer)}
            onTouchEnd={() => { if (!tocco.current.lungo) window.clearTimeout(tocco.current.timer); }}
            onTouchCancel={() => { tocco.current.lungo = false; window.clearTimeout(tocco.current.timer); }}
            onContextMenu={event => event.preventDefault()}>
            <img src={thumb(item.id)} alt="" loading={index < 12 ? "eager" : "lazy"} decoding="async" draggable={false} />
            {selezione.has(item.id) && <span className="foto-spunta"><Check size={14} /></span>}
          </button>
        ))}
      </div>
      {!foto.length && <p className="cand-empty">{cestino ? "Nessuna foto nel cestino." : stato?.foto ? "Nessuna foto." : "Vuoto."}</p>}
      <div ref={fondo} aria-hidden="true" />
      {fotoCaricate.current < totale && <button type="button" className="foto-tasto" onClick={() => void carica(fotoCaricate.current)}>Carica altre foto</button>}
      {selezione.size > 0 && (
        <div className="foto-selezione">
          <strong>{selezione.size}</strong>
          <button type="button" onClick={() => setSelezione(new Set(foto.map(item => item.id)))} title="Seleziona tutte quelle caricate"><CheckCheck size={15} /> Tutte</button>
          <button type="button" onClick={() => setFotoDaAssociare([...selezione])}><FolderPlus size={15} /> Associa</button>
          <button type="button" className="pericolo" onClick={() => setChiediElimina([...selezione])}><Trash2 size={15} /> Elimina</button>
          <button type="button" aria-label="Annulla selezione" onClick={() => setSelezione(new Set())}><X size={15} /></button>
        </div>
      )}
      {chiediElimina && <Dialogo titolo={chiediElimina.length === 1 ? "Eliminare la foto?" : `Eliminare ${chiediElimina.length} foto?`} testo="Tolte dall'app, restano sul telefono." conferma="Elimina" onAnnulla={() => setChiediElimina(undefined)} onOk={() => { const ids = chiediElimina; setChiediElimina(undefined); void elimina(ids); }} />}
      {fotoDaAssociare && <AssociaCollezione ids={fotoDaAssociare} onChiudi={() => setFotoDaAssociare(undefined)} onSalvate={ids => {
        setSelezione(current => new Set([...current].filter(id => !ids.has(id))));
      }} />}
      {aperta !== undefined && foto[aperta] && (
        <Visore id={foto[aperta].id} persone={persone} onChiudi={() => setAperta(undefined)} onPrecedente={aperta > 0 ? () => setAperta(aperta - 1) : undefined} onSuccessiva={aperta < foto.length - 1 ? () => setAperta(aperta + 1) : undefined} onCambio={ricaricaPersone} onElimina={id => setChiediElimina([id])} onAssocia={id => setFotoDaAssociare([id])} dialogoAperto={Boolean(chiediElimina || fotoDaAssociare)} />
      )}
    </div>
  );
}

const indirizzoValido = (value: string) => /^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(value.trim());
const soloIndirizzo = (value: string) => value.replace(/[^\d.:]/g, "").slice(0, 21);

/** Schede categoria senza barra di scorrimento: < e > spostano di 4 alla volta. */
function Schede({ children }: { children: React.ReactNode }) {
  const riga = useRef<HTMLDivElement>(null);
  const [inizio, setInizio] = useState(0);
  const [frecce, setFrecce] = useState({ sx: false, dx: false });
  const misura = useCallback(() => {
    const nodo = riga.current;
    if (!nodo) return;
    setFrecce({ sx: nodo.scrollLeft > 2, dx: nodo.scrollLeft + nodo.clientWidth < nodo.scrollWidth - 2 });
  }, []);
  useEffect(() => {
    const nodo = riga.current;
    if (!nodo) return;
    const osservatore = new ResizeObserver(misura);
    osservatore.observe(nodo);
    nodo.addEventListener("scroll", misura, { passive: true });
    misura();
    return () => { osservatore.disconnect(); nodo.removeEventListener("scroll", misura); };
  }, [misura]);
  function sposta(passo: number) {
    const nodo = riga.current;
    if (!nodo) return;
    const schede = [...nodo.children] as HTMLElement[];
    const nuovo = Math.max(0, Math.min(schede.length - 1, inizio + passo));
    setInizio(nuovo);
    nodo.scrollTo({ left: schede[nuovo]?.offsetLeft - schede[0].offsetLeft, behavior: "smooth" });
  }
  return (
    <div className="foto-schede">
      {frecce.sx && <button type="button" className="foto-freccia sx" aria-label="Categorie precedenti" onClick={() => sposta(-4)}><ChevronLeft size={16} /></button>}
      <div ref={riga} className="cand-tabs foto-schede-riga" role="tablist">{children}</div>
      {frecce.dx && <button type="button" className="foto-freccia dx" aria-label="Altre categorie" onClick={() => sposta(4)}><ChevronRight size={16} /></button>}
    </div>
  );
}

/** Avvisi in una card compatta: primi 3, gli altri dietro "+N"; chiusa resta chiusa finché non arrivano avvisi nuovi. */
function Avvisi({ voci }: { voci: string[] }) {
  const [chiusi, setChiusi] = useState<string[]>([]);
  const [tutti, setTutti] = useState(false);
  const nuove = voci.filter(voce => !chiusi.includes(voce));
  if (!nuove.length) return null;
  const visibili = tutti ? nuove : nuove.slice(0, 3);
  return (
    <div className="foto-avvisi" role="status">
      <AlertTriangle size={15} />
      <ul>
        {visibili.map(voce => <li key={voce}>{voce}</li>)}
        {nuove.length > 3 && <li><button type="button" onClick={() => setTutti(!tutti)}>{tutti ? "meno" : `+${nuove.length - 3}`}</button></li>}
      </ul>
      <button type="button" className="foto-avvisi-chiudi" aria-label="Chiudi avvisi" onClick={() => { setChiusi(voci); setTutti(false); }}><X size={14} /></button>
    </div>
  );
}

function Collega({ stato, onFatto }: { stato?: Stato; onFatto: () => Promise<void> }) {
  const [indirizzo, setIndirizzo] = useState(stato?.ip && stato.porta ? `${stato.ip}:${stato.porta}` : leggi("foto.indirizzo"));
  const indirizzoModificato = useRef(false);
  useEffect(() => {
    if (!indirizzoModificato.current && stato?.ip && stato.porta) {
      setIndirizzo(`${stato.ip}:${stato.porta}`);
    }
  }, [stato?.ip, stato?.porta]);
  const [associazione, setAssociazione] = useState("");
  const [codice, setCodice] = useState("");
  const [associato, setAssociato] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const puoAssociare = indirizzoValido(associazione) && codice.length === 6;
  async function invia() {
    setBusy(true); setError("");
    try {
      const result = await api<{ associato: boolean; collegato: boolean; indirizzo?: string }>("/api/foto/collega", { indirizzo: indirizzoValido(indirizzo) ? indirizzo.trim() : undefined, associazione: puoAssociare ? associazione.trim() : undefined, codice: puoAssociare ? codice : undefined });
      if (result.associato) { setAssociato(true); setCodice(""); setAssociazione(""); }
      if (result.collegato) {
        try { localStorage.setItem("foto.indirizzo", result.indirizzo || indirizzo.trim()); } catch { /* storage non disponibile */ }
        await onFatto();
      }
    } catch (caught) { setError(userErrorMessage(caught, "Collegamento non riuscito.")); }
    finally { setBusy(false); }
  }
  return (
    <form className="foto-collega" onSubmit={event => { event.preventDefault(); void invia(); }}>
      <FotoCollegamento onFatto={onFatto} />
      <p>Collegamento manuale (facoltativo)</p>
      <div className="foto-collega-riga">
        <label className="lungo"><span>Debug wireless</span><input inputMode="decimal" value={indirizzo} onChange={event => { indirizzoModificato.current = true; setIndirizzo(soloIndirizzo(event.target.value)); }} /></label>
        <label><span>Indirizzo accoppiamento</span><input inputMode="decimal" value={associazione} onChange={event => setAssociazione(soloIndirizzo(event.target.value))} /></label>
        <label className="corto"><span>Codice autenticazione</span><input inputMode="numeric" value={codice} onChange={event => setCodice(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
        <button type="submit" className="go" disabled={busy || (!indirizzoValido(indirizzo) && !puoAssociare)}>{busy ? "…" : puoAssociare && !indirizzoValido(indirizzo) ? "Associa" : "Collega"}</button>
      </div>
      {associato && <small className="foto-associato">Associato ✓</small>}
      {error && <p className="cand-error">{error}</p>}
    </form>
  );
}

function Avanzamento({ stato, onFerma }: { stato: Stato; onFerma: () => void }) {
  const ferma = <button type="button" className="foto-ferma" onClick={onFerma} aria-label="Ferma" title="Ferma"><Square size={12} /></button>;
  if (!["analisi", "volti"].includes(stato.passo) || !stato.totale) return <div className="social-progress"><div className="social-progress-head"><strong>{PASSI[stato.passo] || "…"}</strong>{ferma}</div><div className="social-progress-bar is-indeterminate"><span /></div></div>;
  return (
    <div className="social-progress">
      <div className="social-progress-head"><strong>{stato.fatti}/{stato.totale} {stato.passo === "volti" ? "persone" : "foto"}</strong><span>{Math.round((stato.fatti / stato.totale) * 100)}%</span>{ferma}</div>
      <div className="social-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={stato.totale} aria-valuenow={stato.fatti}><span style={{ width: `${(stato.fatti / stato.totale) * 100}%` }} /></div>
    </div>
  );
}

function SchedaPersona({ persona, persone, onCambio, onErrore }: { persona: Persona; persone: Persona[]; onCambio: (via: boolean) => Promise<void>; onErrore: (message: string) => void }) {
  const [nome, setNome] = useState(persona.nome);
  const [elimina, setElimina] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!persona.nome) input.current?.focus(); }, [persona.nome]);
  async function invia(body: Record<string, unknown>, via = false) {
    try { await api(`/api/foto/persone/${persona.id}`, body); await onCambio(via); }
    catch (caught) { onErrore(userErrorMessage(caught, "Modifica non riuscita.")); }
  }
  const altre = persone.filter(item => item.id !== persona.id);
  return (
    <form className="foto-persona" onSubmit={event => { event.preventDefault(); void invia({ nome }); }}>
      <input ref={input} value={nome} placeholder="Nome" maxLength={60} onChange={event => setNome(event.target.value)} />
      <button type="submit" className="go" disabled={nome.trim() === persona.nome}>Salva</button>
      {altre.length > 0 && (
        <PersonaPicker persone={altre} label="Unisci a…" onChange={value => { if (typeof value === "number") void invia({ unisci: value }, true); }} />
      )}
      <button type="button" className="foto-elimina" onClick={() => setElimina(true)}><Trash2 size={14} /> Elimina</button>
      {elimina && <Dialogo volto={persona.copertina} titolo={`Eliminare ${persona.nome || "questa persona"}?`} testo="Volti ignorati anche nelle foto nuove." conferma="Elimina" onOk={() => { setElimina(false); void invia({ nascondi: true }, true); }} onAnnulla={() => setElimina(false)} />}
    </form>
  );
}

function Visore({ id, persone, onChiudi, onPrecedente, onSuccessiva, onCambio, onElimina, onAssocia, dialogoAperto }: {
  id: number; persone: Persona[]; onChiudi: () => void; onPrecedente?: () => void; onSuccessiva?: () => void;
  onCambio: () => Promise<void>; onElimina: (id: number) => void; onAssocia: (id: number) => void; dialogoAperto: boolean;
}) {
  const [dettaglio, setDettaglio] = useState<Dettaglio>();
  const [originale, setOriginale] = useState(false);
  const gesto = useRef<{ x: number; y: number } | undefined>(undefined);
  const ricarica = useCallback(async () => { try { setDettaglio(await api<Dettaglio>(`/api/foto/${id}`)); } catch { setDettaglio(undefined); } }, [id]);
  useEffect(() => { setOriginale(false); setDettaglio(undefined); void ricarica(); }, [ricarica]);
  useEffect(() => {
    if (dialogoAperto) return;
    const tasti = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopImmediatePropagation(); onChiudi(); }
      else if (event.key === "ArrowLeft") onPrecedente?.();
      else if (event.key === "ArrowRight") onSuccessiva?.();
    };
    window.addEventListener("keydown", tasti, true);
    return () => window.removeEventListener("keydown", tasti, true);
  }, [dialogoAperto, onChiudi, onPrecedente, onSuccessiva]);
  const [nuovo, setNuovo] = useState<{ volto: number; nome: string }>();
  async function assegna(faccia: Volto, valore: string, nome = "") {
    if (valore === "nuova" && !nome) { setNuovo({ volto: faccia.id, nome: "" }); return; }
    setNuovo(undefined);
    const body = valore === "no" ? { persona: null } : valore === "nuova" ? { persona: "nuova", nome } : { persona: Number(valore) };
    await api(`/api/foto/volti/${faccia.id}`, body).catch(() => undefined);
    await Promise.all([ricarica(), onCambio()]);
  }
  // Portale sul body: dentro la Modal un antenato con transform sposterebbe il position: fixed.
  return createPortal(
    <div className="foto-visore" role="dialog" aria-modal="true" onClick={event => { if (event.target === event.currentTarget) onChiudi(); }}>
      <div className="foto-visore-img" onTouchStart={event => {
        const contatto = event.touches[0];
        gesto.current = event.touches.length === 1 && !(event.target instanceof Element && event.target.closest("button")) ? { x: contatto.clientX, y: contatto.clientY } : undefined;
      }} onTouchCancel={() => { gesto.current = undefined; }} onTouchEnd={event => {
        const inizio = gesto.current;
        gesto.current = undefined;
        const fine = event.changedTouches[0];
        if (!inizio || !fine || event.touches.length) return;
        const orizzontale = fine.clientX - inizio.x;
        if (Math.abs(orizzontale) > 55 && Math.abs(orizzontale) > Math.abs(fine.clientY - inizio.y) * 1.5) {
          if (orizzontale < 0) onSuccessiva?.();
          else onPrecedente?.();
        }
      }}>
        <img src={thumb(id)} alt="" className={originale ? "nascosta" : undefined} />
        <img src={`/api/foto/${id}/originale`} alt="" className={originale ? undefined : "nascosta"} onLoad={() => setOriginale(true)} />
        {onPrecedente && <button type="button" className="foto-nav sx" aria-label="Precedente" onClick={onPrecedente}><ChevronLeft size={22} /></button>}
        {onSuccessiva && <button type="button" className="foto-nav dx" aria-label="Successiva" onClick={onSuccessiva}><ChevronRight size={22} /></button>}
        <button type="button" className="foto-chiudi" aria-label="Chiudi" onClick={onChiudi}><X size={20} /></button>
        <button type="button" className="foto-chiudi foto-cestino" aria-label="Elimina foto" title="Elimina" onClick={() => onElimina(id)}><Trash2 size={18} /></button>
        <button type="button" className="foto-chiudi foto-associa-collezione" aria-label="Associa" title="Associa" onClick={() => onAssocia(id)}><FolderPlus size={18} /></button>
      </div>
      {dettaglio && (
        <div className="foto-info">
          <div className="foto-meta"><span>{data(dettaglio.scattata)}</span><span className="cand-badge">{dettaglio.categoria}</span>{dettaglio.tag.split(" ").filter(Boolean).map(tag => <span key={tag} className="cand-badge">{tag}</span>)}</div>
          {dettaglio.volti.length > 0 && (
            <div className="foto-facce">
              {dettaglio.volti.map(faccia => (
                <div key={faccia.id} className="foto-faccia">
                  <img src={volto(faccia.id)} alt="" />
                  {nuovo?.volto === faccia.id ? (
                    <span className="foto-nuovo">
                      <input autoFocus value={nuovo.nome} placeholder="Nome" maxLength={60} onChange={event => setNuovo({ volto: faccia.id, nome: event.target.value })} onKeyDown={event => { if (event.key === "Enter" && nuovo.nome.trim()) void assegna(faccia, "nuova", nuovo.nome.trim()); if (event.key === "Escape") { event.stopPropagation(); setNuovo(undefined); } }} />
                      <button type="button" disabled={!nuovo.nome.trim()} onClick={() => void assegna(faccia, "nuova", nuovo.nome.trim())}>OK</button>
                      <button type="button" aria-label="Annulla" onClick={() => setNuovo(undefined)}><X size={14} /></button>
                    </span>
                  ) : <PersonaPicker volto={faccia} persone={persone} onChange={value => void assegna(faccia, String(value))} />}
                </div>
              ))}
            </div>
          )}
          {dettaglio.testo && <details className="social-text"><summary>Testo</summary><p>{dettaglio.testo}</p></details>}
        </div>
      )}
    </div>,
    document.querySelector(".app-shell") ?? document.body,
  );
}

function PersonaPicker({ volto: faccia, persone, label, onChange }: { volto?: Volto; label?: string; persone: Persona[]; onChange: (value: number | "no" | "nuova") => void }) {
  const [aperto, setAperto] = useState(false);
  const [cerca, setCerca] = useState("");
  const scelta = persone.find(item => item.id === faccia?.persona);
  const filtrate = persone.filter(item => (item.nome || "").toLocaleLowerCase().includes(cerca.trim().toLocaleLowerCase())).slice(0, 5);
  const contenitore = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [posizione, setPosizione] = useState({ sopra: false, altezza: 320 });
  useLayoutEffect(() => {
    if (!aperto) return;
    const misura = () => {
      if (!contenitore.current || !menu.current) return;
      const rect = contenitore.current.getBoundingClientRect();
      let limiteAlto = 0;
      let limiteBasso = window.innerHeight;
      for (let nodo = contenitore.current.parentElement; nodo; nodo = nodo.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(nodo).overflowY)) {
          const bordo = nodo.getBoundingClientRect();
          limiteAlto = Math.max(limiteAlto, bordo.top);
          limiteBasso = Math.min(limiteBasso, bordo.bottom);
        }
      }
      const sopra = Math.max(0, rect.top - limiteAlto - 12);
      const sotto = Math.max(0, limiteBasso - rect.bottom - 12);
      const necessaria = menu.current.scrollHeight;
      const apriSopra = sotto < necessaria && sopra > sotto;
      setPosizione({ sopra: apriSopra, altezza: apriSopra ? sopra : sotto });
    };
    misura();
    window.addEventListener("resize", misura);
    window.addEventListener("scroll", misura, true);
    return () => { window.removeEventListener("resize", misura); window.removeEventListener("scroll", misura, true); };
  }, [aperto, cerca, persone.length]);
  useEffect(() => {
    if (!aperto) return;
    const chiudi = (event: PointerEvent) => { if (!contenitore.current?.contains(event.target as Node)) setAperto(false); };
    document.addEventListener("pointerdown", chiudi);
    return () => document.removeEventListener("pointerdown", chiudi);
  }, [aperto]);
  return <div ref={contenitore} className={`foto-persona-picker${faccia ? " foto-picker-volto" : ""}`}>
    <button type="button" className="foto-persona-trigger" onClick={() => setAperto(!aperto)} aria-expanded={aperto}>
      {label || scelta?.nome || faccia?.nome || "?"}{!faccia && <span>⌄</span>}
    </button>
    {aperto && <div ref={menu} className={`foto-persona-menu${posizione.sopra ? " sopra" : ""}`} style={{ maxHeight: posizione.altezza }}>
      <input autoFocus type="search" placeholder="Cerca persona…" value={cerca} onChange={event => setCerca(event.target.value)} />
      <div className="foto-persona-options">
        {filtrate.map(item => <button type="button" key={item.id} className={item.id === faccia?.persona ? "active" : ""} onClick={() => { onChange(item.id); setAperto(false); }}>{item.nome || `Senza nome (${item.n})`}</button>)}
        {!filtrate.length && <small>Nessuna persona trovata.</small>}
        {faccia && <div className="foto-persona-menu-azioni"><button type="button" onClick={() => { onChange("nuova"); setAperto(false); }}>Nuova persona…</button><button type="button" onClick={() => { onChange("no"); setAperto(false); }}>Ignora</button></div>}
      </div>
    </div>}
  </div>;
}

/** Conferma nello stile dell'app (al posto di window.confirm). */
function AssociaCollezione({ ids, onChiudi, onSalvate }: { ids: number[]; onChiudi: () => void; onSalvate: (ids: Set<number>) => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [pendenti, setPendenti] = useState(ids);
  const [collezioni, setCollezioni] = useState<Collection[]>();
  const [destinazione, setDestinazione] = useState("");
  const [busy, setBusy] = useState(false);
  const [esito, setEsito] = useState("");
  const [errore, setErrore] = useState("");
  useLayoutEffect(() => {
    const nodo = dialogo.current;
    if (nodo && !nodo.open) nodo.showModal();
  }, []);
  useEffect(() => {
    let attivo = true;
    void api<Collection[]>("/api/office/collections/destinations").then(lista => {
      if (attivo) setCollezioni(lista);
    }, caught => {
      if (attivo) setErrore(userErrorMessage(caught, "Impossibile caricare le collezioni."));
    });
    return () => { attivo = false; };
  }, []);

  async function salva() {
    const collezione = collezioni?.find(item => item.id === destinazione);
    if (!collezione || busy || !pendenti.length) return;
    setBusy(true);
    setEsito("");
    setErrore("");
    const salvate = new Set<number>();
    let anteprime = 0;
    let primoErrore = "";
    for (const photoId of pendenti) {
      try {
        const result = await api<{ preview: boolean }>(`/api/office/collections/${collezione.id}/indexed-photos`, { photoId });
        salvate.add(photoId);
        if (result.preview) anteprime++;
      } catch (caught) {
        primoErrore ||= userErrorMessage(caught, "Associazione non riuscita.");
      }
    }
    const rimaste = pendenti.filter(id => !salvate.has(id));
    onSalvate(salvate);
    if (!rimaste.length) {
      onChiudi();
      return;
    }
    setPendenti(rimaste);
    if (salvate.size) setEsito(`${salvate.size === 1 ? "1 foto associata" : `${salvate.size} foto associate`} a «${collezione.title}».${anteprime ? ` Anteprime salvate: ${anteprime}.` : ""}`);
    setErrore(`${rimaste.length === 1 ? "1 foto da riprovare" : `${rimaste.length} foto da riprovare`}. ${primoErrore}`);
    setBusy(false);
  }

  return createPortal(
    <dialog ref={dialogo} className="foto-dialogo foto-collezione-dialogo" aria-label="Associa" onCancel={event => { event.preventDefault(); if (!busy) onChiudi(); }}>
      <form onSubmit={event => { event.preventDefault(); void salva(); }}>
        <strong>Associa</strong>
        <select aria-label="Collezione" value={destinazione} disabled={busy || !collezioni?.length} onChange={event => setDestinazione(event.target.value)}>
          <option value="">{collezioni ? "Scegli una collezione" : errore ? "Collezioni non disponibili" : "Caricamento…"}</option>
          {collezioni?.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        {collezioni?.length === 0 && <p>Nessuna collezione disponibile.</p>}
        {esito && <p role="status">{esito}</p>}
        {errore && <p className="cand-error" role="alert">{errore}</p>}
        <div className="foto-dialogo-azioni">
          <button type="button" disabled={busy} onClick={onChiudi}>Annulla</button>
          <button type="submit" className="foto-collezione-salva" disabled={!destinazione || busy}>{busy ? "Salvataggio…" : "Salva"}</button>
        </div>
      </form>
    </dialog>,
    document.querySelector(".app-shell") ?? document.body,
  );
}

function Dialogo({ volto: copertina, titolo, testo, conferma, onOk, onAnnulla }: { volto?: number; titolo: string; testo?: string; conferma: string; onOk: () => void; onAnnulla: () => void }) {
  useEffect(() => {
    const tasti = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopImmediatePropagation(); onAnnulla(); } };
    window.addEventListener("keydown", tasti, true);
    return () => window.removeEventListener("keydown", tasti, true);
  }, [onAnnulla]);
  return createPortal(
    <div className="foto-dialogo-sfondo" onClick={event => { if (event.target === event.currentTarget) onAnnulla(); }}>
      <div className="foto-dialogo" role="alertdialog" aria-modal="true" aria-label={titolo}>
        {copertina !== undefined && <img src={volto(copertina)} alt="" />}
        <strong>{titolo}</strong>
        {testo && <p>{testo}</p>}
        <div className="foto-dialogo-azioni">
          <button type="button" onClick={onAnnulla}>Annulla</button>
          <button type="button" className="pericolo" autoFocus onClick={onOk}>{conferma}</button>
        </div>
      </div>
    </div>,
    document.querySelector(".app-shell") ?? document.body,
  );
}
