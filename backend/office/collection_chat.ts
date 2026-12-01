import type { Collection, CollectionItem } from "./office_collections";
import type { createCollectionStore } from "./office_collections";

/**
 * Domande sulle collezioni risolte subito dai dati veri, senza modello:
 * contare, elencare, trovare un elemento, valore totale, aggiungere, caricare foto.
 * Restituisce null quando la frase non riguarda le collezioni.
 */
type Store = ReturnType<typeof createCollectionStore>;
export type ChatImage = { mime: string; bytes: Buffer };

const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("it-IT").replace(/[’']/g, " ");
const words = (value: string) => fold(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const compact = (value: string) => words(value).join("");
/** "carte" e "carta" hanno la stessa radice. */
const stem = (word: string) => word.length > 4 ? word.slice(0, -1) : word;
const link = (collection: Collection) => `/?office=collections&collection=${collection.id}`;
const fieldsOf = (item: CollectionItem) => item.types.map(type => {
  const index = type.indexOf(":");
  return index < 0 ? { name: type.trim(), value: "" } : { name: type.slice(0, index).trim(), value: type.slice(index + 1).trim() };
});
const priceOf = (item: CollectionItem) => {
  const field = fieldsOf(item).find(field => /prezzo|valore/i.test(field.name) && field.value);
  if (!field) return undefined;
  const number = Number(field.value.replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
};
const hasPriceField = (item: CollectionItem) => fieldsOf(item).some(field => /prezzo|valore/i.test(field.name)) || item.types.some(type => fold(type) === "carta");
const euro = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const shortName = (value: string) => {
  const parts = value.trim().split(/\s+/);
  const name = (parts[0].length >= 3 ? parts[0] : parts.slice(0, 2).join(" ")).slice(0, 24);
  return name.charAt(0).toLocaleUpperCase("it-IT") + name.slice(1);
};
/** Frasi che appartengono ad altre sezioni (abbonamenti, appuntamenti, note, film...). */
const otherSection = /\b(abbonament|appuntament|promemoria|ricordami|nota\b|note\b|film\b|scadenz|scade\b|rinnovo|spendo|riassumi|cerca sul web|su internet)/;

export function collectionChat(text: string, images: ChatImage[], store: Store): string | null {
  const plain = fold(text).trim();
  if (!plain && !images.length) return null;
  if (otherSection.test(plain)) return null;
  // "salva la carta One Piece ..." resta all'ufficio (codice, set, prezzo).
  if (/^salva\s+(?:la\s+|le\s+)?cart/.test(plain)) return null;
  const archive = store.archive();
  const itemsOf = (collection: Collection) => archive.items.filter(item => item.collectionId === collection.id);
  const tokens = words(text);
  const stems = new Set(tokens.map(stem));
  const plainCompact = tokens.join("");

  // Nome dopo "collezione": "nella collezione Vinili" → "Vinili".
  const named = /\bcollezion[ei]\s+(?:di\s+|dei\s+|delle\s+)?([\p{L}\p{N}][\p{L}\p{N} .'-]{0,40}?)(?:[?!.,]|$)/u.exec(text.normalize("NFC"))?.[1]?.trim();
  const byTitle = (title: string) => archive.collections.find(collection => compact(collection.title) === compact(title));
  const mentioned = archive.collections.filter(collection => {
    const titleWords = words(collection.title);
    return titleWords.length > 0 && titleWords.every(word => stems.has(stem(word)) || tokens.includes(word));
  }).sort((a, b) => b.title.length - a.title.length);
  const collection = (named && (byTitle(named) ?? archive.collections.find(c => stem(compact(c.title)) === stem(compact(named))))) || mentioned[0];

  // 1. Foto in chat → collezione (creata se manca), un elemento per foto.
  if (images.length) {
    const title = collection?.title ?? (named ? shortName(named) : undefined);
    if (!title) return "Dimmi in quale collezione: «carica queste foto nella collezione Carte».";
    const target = collection ?? store.saveCollection({ title, description: "" });
    const taken = new Set(itemsOf(target).map(item => compact(item.title)));
    let next = itemsOf(target).length + 1;
    for (const image of images) {
      while (taken.has(compact(`Foto ${next}`))) next++;
      const item = store.saveItem(target.id, { title: `Foto ${next}`, notes: "", types: [] });
      taken.add(compact(item.title));
      store.addPhoto(item.id, { name: `foto-${next}.${image.mime.split("/")[1] ?? "jpg"}`, description: "" }, image.bytes);
    }
    return `${images.length === 1 ? "Caricata 1 foto" : `Caricate ${images.length} foto`} in «${target.title}»${collection ? "" : " (collezione nuova)"}.\n\n[Apri la collezione](${link(target)})`;
  }

  // 2. Aggiungere un elemento.
  const add = /^(?:aggiungi|aggiungere|metti|inserisci|salva)\s+(?:l'|lo |la |il |i |gli |le |un |una |uno )?(.+?)(?:\s+(?:alla|nella|in|nelle|alle|a)\s+(?:collezione\s+)?(.+?))?[?!.]*$/iu.exec(text.trim());
  if (add && !/^salva\s+(?:la\s+)?cart/i.test(text.trim())) {
    const element = add[1].replace(/^(?:elemento|oggetto)\s+/i, "").trim();
    const where = add[2]?.trim();
    if (element && !/^(?:quest[oa]|questi|queste)$/i.test(element)) {
      const target = where ? byTitle(where) ?? archive.collections.find(c => stem(compact(c.title)) === stem(compact(where))) : undefined;
      const title = where ? target?.title ?? shortName(where.replace(/^collezione\s+/i, "")) : shortName(element);
      const destination = target ?? byTitle(title) ?? store.saveCollection({ title, description: "" });
      const existing = itemsOf(destination).find(item => compact(item.title) === compact(element));
      if (existing) return `«${existing.title}» c'è già in «${destination.title}».\n\n[Apri la collezione](${link(destination)})`;
      store.saveItem(destination.id, { title: element, notes: "", types: [] });
      const created = !target && !byTitle(title);
      return `Aggiunto «${element}» in «${destination.title}»${created ? " (collezione nuova)" : ""}. Ora ${itemsOf(destination).length + 1 === 1 ? "c'è 1 elemento" : `ci sono ${itemsOf(destination).length + 1} elementi`}.\n\n[Apri la collezione](${link(destination)})`;
    }
  }

  const asksCount = /\b(quant[ieoa]|conta\w*|numero)\b/.test(plain);
  const asksValue = /\b(quanto vale|quanto valgono|valore|vale|valgono)\b/.test(plain);
  const asksCollections = /\bcollezioni\b/.test(plain) && !collection;

  // 3. Valore: una collezione, oppure tutte quelle con un prezzo.
  if (asksValue) {
    const targets = collection ? [collection] : archive.collections.filter(c => itemsOf(c).some(hasPriceField));
    if (!targets.length) return "Nessuna collezione ha il campo Prezzo.";
    const lines = targets.map(c => {
      const items = itemsOf(c);
      const priced = items.map(priceOf).filter((value): value is number => value !== undefined);
      const total = priced.reduce((sum, value) => sum + value, 0);
      if (!priced.length) return `${c.title}: nessun prezzo inserito (0/${items.length} elementi)`;
      return `${c.title}: ${euro.format(total)} · prezzo su ${priced.length}/${items.length} elementi`;
    });
    return `${lines.join("\n")}${targets.length === 1 ? `\n\n[Apri la collezione](${link(targets[0])})` : ""}`;
  }

  // 4. Elenco o numero delle collezioni.
  if (asksCollections) {
    const list = archive.collections.map(c => `${c.title}: ${itemsOf(c).length}`).join("\n");
    return asksCount ? `${archive.collections.length} collezioni\n${list}` : list || "Nessuna collezione.";
  }

  // 5. Un elemento preciso (nella collezione nominata, o in tutte).
  const pool = collection ? itemsOf(collection) : archive.items;
  const found = pool.filter(item => {
    const key = compact(item.title);
    if (key.length < 3) return false;
    const itemWords = words(item.title);
    // Parole consecutive della frase che, unite, danno il titolo: "andrea gpt" = "AndreaGPT".
    const spans = tokens.some((_, start) => { let joined = ""; for (let end = start; end < tokens.length && joined.length < key.length; end++) joined += tokens[end]; return joined === key; });
    return spans || (plainCompact.includes(key) && itemWords.length > 1) || tokens.some(token => stem(token) === stem(itemWords[0]) && itemWords.length === 1);
  }).filter(item => !collection || compact(item.title) !== compact(collection.title));
  const asksHave = /^(?:ce l ?ho|ho|possiedo|c e)\b/.test(plain) || /\b(?:ce l ?ho|ho la|ho il|ho lo|possiedo)\b/.test(plain);
  if (found.length && !asksCount) {
    return found.slice(0, 5).map(item => {
      const home = archive.collections.find(c => c.id === item.collectionId)!;
      const fields = fieldsOf(item).filter(field => field.value).map(field => `${field.name}: ${field.value}`);
      const photos = archive.photos.filter(photo => photo.itemId === item.id).length;
      return `${asksHave ? "Sì: " : ""}«${item.title}» · ${home.title}${fields.length ? `\n${fields.join(" · ")}` : ""}${item.notes ? `\n${item.notes}` : ""}${photos ? `\n${photos} foto` : ""}\n[Apri](${link(home)}&q=${encodeURIComponent(item.title)})`;
    }).join("\n\n");
  }
  if (asksHave && !found.length) {
    const subject = text.replace(/^\s*(?:ce l'?ho|ho|possiedo|c'è)\s+(?:la carta di |la carta |il |lo |la |l'|i |gli |le )?/i, "").replace(/[?!.]+$/, "").trim();
    return `No, «${subject}» non c'è${collection ? ` in «${collection.title}»` : " in nessuna collezione"}.`;
  }

  // 6. Collezione: numero di pezzi oppure contenuto.
  if (collection) {
    const items = itemsOf(collection);
    const sought = /^(?:trovami|trova|cerca|cercami|prendi|prendimi|dammi|mostrami|apri)\s+(?:il |la |lo |l'|i |le |gli )?(?:progetto |elemento |carta |oggetto )?(.+?)\s+(?:nella|in|dalla|della)\s+collezion/iu.exec(text.trim())?.[1]?.trim();
    if (sought && !asksCount) return `«${sought}» non c'è in «${collection.title}».

[Apri la collezione](${link(collection)})`;
    if (asksCount) return `${collection.title}: ${items.length} ${items.length === 1 ? "elemento" : "elementi"}.\n\n[Apri la collezione](${link(collection)})`;
    const what = named && !byTitle(named) && compact(named) !== compact(collection.title) ? `«${named}» non c'è in «${collection.title}». ` : "";
    return `${what}${collection.title} · ${items.length} ${items.length === 1 ? "elemento" : "elementi"}\n${items.map(item => item.title).join(" · ") || "Vuota."}\n\n[Apri la collezione](${link(collection)})`;
  }
  if (named) return `Non hai una collezione «${named}». Collezioni: ${archive.collections.map(c => c.title).join(", ") || "nessuna"}.`;
  return null;
}

type OfficeEntry = { kind: string; title: string; day?: string; time?: string; renewal?: string | null; cadence?: string; amount?: number; currency?: string; deadline?: string; notes?: string };
/** Elenchi e totali dell'archivio personale, subito e senza modello. */
export function officeQuick(text: string, entries: OfficeEntry[], today: string): string | null {
  const plain = fold(text).trim().replace(/[?!.]+$/, "");
  if (/\b(?:aggiung|salv|segna|fiss|prenot|elimin|cancell|rimuov|modific|sposta)/.test(plain)) return null;
  if (/\bquanto\s+spendo\b|\bspesa\s+(?:mensile|annua|annuale)|\btotale\s+(?:mensile|annuo|annuale)\b.*abbonament|\bquanto\s+(?:costano|pago)\b.*abbonament/.test(plain)) {
    const subs = entries.filter(entry => entry.kind === "subscription" && typeof entry.amount === "number");
    const monthly = subs.reduce((sum, entry) => sum + (entry.cadence === "yearly" || entry.cadence === "annual" ? entry.amount! / 12 : entry.cadence === "weekly" ? entry.amount! * 52 / 12 : entry.amount!), 0);
    const year = /\b(?:anno|annu\w*)\b/.test(plain);
    return `Totale ${year ? "annuo" : "mensile"} abbonamenti: ${euro.format(year ? monthly * 12 : monthly)} · ${subs.length} abbonamenti`;
  }
  const kinds: [RegExp, string, string][] = [[/\bappuntament|\bimpegni\b|\bcalendario\b/, "appointment", "Appuntamenti"], [/\bnote\b|\bpromemoria\b/, "note", "Note"], [/\bfilm\b/, "film", "Film"], [/\bdocumenti\b|\bscadenze\b/, "document", "Documenti in archivio"]];
  if (!/^(?:che|quali|quant[ieo]|elenca|mostra\w*|fammi vedere|le mie|i miei|ho)\b/.test(plain)) return null;
  const match = kinds.find(([pattern]) => pattern.test(plain));
  if (!match) return null;
  let list = entries.filter(entry => entry.kind === match[1]);
  if (match[1] === "appointment") {
    if (/\boggi\b/.test(plain)) list = list.filter(entry => entry.day === today);
    else list = list.filter(entry => (entry.day ?? "") >= today);
    list.sort((a, b) => `${a.day}${a.time}`.localeCompare(`${b.day}${b.time}`));
  }
  if (/^quant/.test(plain)) return `${match[2]}: ${list.length}`;
  const line = (entry: OfficeEntry) => [entry.day, entry.time, entry.title, entry.deadline && `scade ${entry.deadline}`, entry.notes].filter(Boolean).join(" · ");
  return `${match[2]}: ${list.length}${list.length ? `\n${list.map(line).join("\n")}` : ""}`;
}
