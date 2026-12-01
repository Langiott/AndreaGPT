import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Camera, Check, ChevronLeft, ChevronRight, X, Folder, FolderPlus, Images, Pencil, RotateCcw, Scissors, Star, Trash2 } from "lucide-react";
import type { Collection, CollectionArchive, CollectionItem, CollectionPhoto } from "../../backend/office/office_collections";
import { collectionSearch, groupCollectionPhotos, isDocumentsCollection, matchesCollectionItem, matchesCollectionText } from "../../backend/office/collection_search";
import type { OfficeConfirmationRequest } from "./OfficeConfirmation";
import { readFileBase64 } from "../utils/files";
import { SearchField } from "./SearchField";

const endpoint = "/api/office/collections";
const photoUrl = (id: string, revision?: number) => `${endpoint}/photos/${id}${revision ? `?v=${revision}` : ""}`;
const photoThumbnailUrl = (id: string, revision?: number) => `${endpoint}/photos/${id}?thumb=1${revision ? `&v=${revision}` : ""}`;
export type CollectionSelection = { collection?: string; item?: string; query?: string; type?: string };
type Form = { kind: "collection"; record?: Collection } | { kind: "item"; record?: CollectionItem } | undefined;

async function request<T>(path = "", method = "GET", body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + path, {
    method, signal, cache: "no-store",
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "Operazione sulle collezioni non riuscita.");
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function OfficeCollections({ selection, confirm, documents = false }: { selection: CollectionSelection; confirm: (request: OfficeConfirmationRequest) => void; documents?: boolean }) {
  const [archive, setArchive] = useState<CollectionArchive>();
  const [collectionId, setCollectionId] = useState(selection.collection ?? "");
  const [itemId, setItemId] = useState(selection.item ?? "");
  const [query, setQuery] = useState(selection.query ?? "");
  const [searchAcrossCollections, setSearchAcrossCollections] = useState(false);
  const [type, setType] = useState(selection.type ?? "");
  const [important, setImportant] = useState(false);
  const [form, setForm] = useState<Form>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [viewer, setViewer] = useState<number>();
  const [photoVersions, setPhotoVersions] = useState<Record<string, number>>({});

  useEffect(() => {
    const controller = new AbortController();
    void request<CollectionArchive>("", "GET", undefined, controller.signal).then(setArchive, caught => {
      if (!controller.signal.aborted) setError(String(caught.message));
    });
    return () => controller.abort();
  }, []);

  async function change(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Operazione non riuscita."); }
    finally { setBusy(false); }
  }

  const collections = archive?.collections ?? [];
  const items = archive?.items ?? [];
  const photos = archive?.photos ?? [];
  const collectionsById = useMemo(() => new Map(collections.map(collection => [collection.id, collection])), [archive]);
  const photosByItem = useMemo(() => groupCollectionPhotos(photos), [archive]);
  const browsableCollections = collections.filter(value => isDocumentsCollection(value) === documents);
  const browsableIds = new Set(browsableCollections.map(value => value.id));
  const globalSearch = !documents && searchAcrossCollections && Boolean(collectionSearch(query));
  const collection = documents ? browsableCollections[0] : globalSearch ? undefined : collectionsById.get(collectionId);
  const collectionOverview = !collection && !important && !itemId;
  const itemsByCollection = new Map<string, CollectionItem[]>();
  for (const item of items) {
    const group = itemsByCollection.get(item.collectionId) ?? [];
    group.push(item);
    itemsByCollection.set(item.collectionId, group);
  }
  const scope = items.filter(item => collection ? item.collectionId === collection.id : browsableIds.has(item.collectionId));
  const visible = scope.filter(item => (!itemId || item.id === itemId)
    && matchesCollectionItem(item, collectionsById.get(item.collectionId), query, type, photosByItem.get(item.id))
    && (!important || photosByItem.get(item.id)?.some(photo => photo.important)));
  const matchingCollections = new Set(visible.map(item => item.collectionId));
  const shownCollections = browsableCollections.filter(value => (!type && matchesCollectionText(`${value.title} ${value.description}`, query)) || matchingCollections.has(value.id));

  function selectCollection(id: string, keepFilters = false) {
    setCollectionId(id);
    setItemId("");
    setSearchAcrossCollections(false);
    if (!keepFilters) {
      setType("");
      setQuery("");
    }
    setImportant(false);
    setForm(undefined);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get("title") ?? "");
    if (!form) return;
    void change(async () => {
      if (form.kind === "collection") {
        const record = await request<Collection>(form.record ? `/${form.record.id}` : "", form.record ? "PUT" : "POST", { title, description: fields.get("description") });
        setArchive(await request<CollectionArchive>());
        selectCollection(record.id);
        setQuery("");
      } else {
        const record = await request<CollectionItem>(form.record ? `/items/${form.record.id}` : "/items/new", form.record ? "PUT" : "POST", {
          collectionId: fields.get("collectionId"), title, notes: form.record?.notes ?? "",
          types: String(fields.get("types") ?? "").split(",").map(value => value.trim()).filter(Boolean),
        });
        setArchive(await request<CollectionArchive>());
        selectCollection(record.collectionId);
        setItemId(record.id);
        setQuery("");
      }
    });
  }

  function upload(files: File[], target: Collection) {
    if (!files.length) return;
    void change(async () => {
      const results = await Promise.all(files.map(async file => {
        try {
          if (file.size > 8 * 1024 * 1024) throw new Error("La foto supera 8 MB.");
          const data = await readFileBase64(file);
          const item = await request<CollectionItem>("/items/new", "POST", {
            collectionId: target.id, title: file.name.replace(/\.[^.]+$/, "") || file.name, notes: "", types: [],
          });
          await request<CollectionPhoto>(`/items/${item.id}/photos`, "POST", { name: file.name, description: "", data });
          return "";
        } catch (caught) {
          return `${file.name}: ${caught instanceof Error ? caught.message : "Caricamento non riuscito."}`;
        }
      }));
      const failures = results.filter(Boolean);
      if (failures.length) setError(failures.join("\n"));
      setArchive(await request<CollectionArchive>());
    });
  }

  function removePhoto(photo: CollectionPhoto, item: CollectionItem) {
    const last = (photosByItem.get(item.id) ?? []).length <= 1;
    confirm({ title: "Elimina foto", description: `Eliminare la foto di «${item.title}»?`, label: "Elimina", action: () => void change(async () => {
      await request(last ? `/items/${item.id}` : `/photos/${photo.id}`, "DELETE");
      setArchive(await request<CollectionArchive>());
    }) });
  }

  function remove(title: string, description: string, path: string) {
    confirm({ title, description, label: "Elimina", action: () => void change(async () => {
      await request(path, "DELETE");
      setArchive(await request<CollectionArchive>());
      if (path === `/${collectionId}`) selectCollection("");
      if (path === `/items/${itemId}`) setItemId("");
    }) });
  }

  if (!archive) return error ? <p className="office-alert" role="alert">{error}</p> : <p className="office-empty">Caricamento collezioni…</p>;
  const gallery: GalleryEntry[] = collectionOverview && !globalSearch ? [] : visible.flatMap(item => (photosByItem.get(item.id) ?? []).filter(photo => !important || photo.important).map(photo => ({ photo, item })));
  const current = viewer === undefined ? undefined : gallery[Math.min(viewer, gallery.length - 1)];
  return <section className="office-collections" aria-label={documents ? "Raccolta Documenti" : "Collezioni"}>
    <div className="collection-toolbar">
      {!documents && !collectionOverview && <button type="button" aria-label="Torna alle collezioni" onClick={() => selectCollection("")}><ChevronLeft size={16} /><span>Collezioni</span></button>}
      {!documents && <select aria-label="Collezioni" value={collection?.id ?? ""} onChange={event => selectCollection(event.target.value)}>
        <option value="">Tutte le collezioni</option>
        {browsableCollections.map(value => <option key={value.id} value={value.id}>{value.title}</option>)}
      </select>}
      <button type="button" aria-label="Foto importanti" aria-pressed={important} onClick={() => { selectCollection(""); setImportant(!important); }}><Star size={16} /><span>Foto</span></button>
      {!documents && <button type="button" className="office-primary" aria-label="Nuova collezione" disabled={busy} onClick={() => setForm({ kind: "collection" })}><FolderPlus size={16} /><span>Nuova</span></button>}
      {!important && <SearchField label={documents ? "Cerca nella raccolta Documenti" : "Cerca nelle collezioni"} placeholder="Collezioni, nomi, categorie, note o foto" value={query} onChange={value => { setItemId(""); setType(""); setSearchAcrossCollections(true); setQuery(value); }} />}
    </div>
    {error && !current && <p className="office-alert collection-error" role="alert">{error}</p>}
    {!important && <div className="collection-heading">
      <div><h3>{documents ? "Raccolta Documenti" : collection?.title ?? "Collezioni"}</h3>{collection?.description && <p>{collection.description}</p>}</div>
      <div className="office-actions">
        {itemId && <button type="button" onClick={() => setItemId("")}>Mostra tutti</button>}
        {collection && <>
          <label className="collection-upload" aria-disabled={busy}><Camera size={16} /> Aggiungi foto
            <input type="file" hidden accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple disabled={busy} onChange={event => { upload(Array.from(event.target.files ?? []), collection); event.target.value = ""; }} />
          </label>
          {!isDocumentsCollection(collection) && <>
            <button type="button" disabled={busy} aria-label="Modifica collezione" onClick={() => setForm({ kind: "collection", record: collection })}><Pencil size={16} /></button>
            <button type="button" disabled={busy} aria-label="Elimina collezione" onClick={() => remove("Elimina collezione", `Eliminare «${collection.title}» con tutti i suoi elementi e le sue foto?`, `/${collection.id}`)}><Trash2 size={16} /></button>
          </>}
        </>}
      </div>
    </div>}
    {form && <form key={form.record?.id ?? form.kind} className="office-form" onSubmit={save}>
      <strong>{form.record ? "Modifica" : "Aggiungi"} {form.kind === "collection" ? "collezione" : "elemento"}</strong>
      <div className={form.kind === "item" ? "collection-form-row" : "collection-form-col"}><label>Titolo<input name="title" defaultValue={form.record?.title} required maxLength={160} /></label>
      {form.kind === "collection" ? <label>Descrizione<textarea name="description" maxLength={4000} rows={3} defaultValue={form.record?.description} /></label> : <>
        <label>Collezione<select name="collectionId" defaultValue={form.record?.collectionId ?? (collectionId || collections[0]?.id)} required>{collections.map(value => <option value={value.id} key={value.id}>{value.title}</option>)}</select></label>
        <label>Tipologie<input name="types" defaultValue={form.record?.types.join(", ")} /></label>
      </>}</div>
      <div className="office-actions"><button className="office-primary" disabled={busy}>Salva</button><button type="button" onClick={() => setForm(undefined)}>Annulla</button></div>
    </form>}
    {important && <h3 className="collection-folder"><Images size={18} /> Foto importanti</h3>}
    {collectionOverview && <div className="collection-grid">{shownCollections.map(value => {
      const group = itemsByCollection.get(value.id) ?? [];
      const cover = group.flatMap(item => photosByItem.get(item.id) ?? [])[0];
      return <button type="button" className="collection-card" key={value.id} onClick={() => selectCollection(value.id, Boolean(collectionSearch(query) || type))}>
        <span className="collection-cover">{cover ? <img src={photoThumbnailUrl(cover.id, photoVersions[cover.id] ?? cover.revision)} alt="" loading="lazy" decoding="async" /> : <Folder size={30} />}</span>
        <strong>{value.title}</strong><small>{group.length} {group.length === 1 ? "elemento" : "elementi"}</small>
      </button>;
    })}</div>}
    {(!collectionOverview && !visible.length || collectionOverview && browsableCollections.length > 0 && !shownCollections.length) && <p className="office-empty">{important ? "Nessuna foto importante." : collectionOverview ? "Nessuna collezione trovata." : "Nessun elemento trovato."}</p>}
    {collectionOverview && !browsableCollections.length && <p className="office-empty">{documents ? "Raccolta Documenti non disponibile." : "Crea la prima collezione per aggiungere elementi."}</p>}
    {(documents || globalSearch || Boolean(query.trim())) && !important && visible.filter(item => !photosByItem.has(item.id)).map(item => <article className="collection-item" key={item.id}>
      <h4>{item.title}</h4>{item.notes && <p className="collection-notes">{item.notes}</p>}
    </article>)}
    {!!gallery.length && <div className="collection-photo-grid">{gallery.map(({ photo, item }, index) =>
      <figure key={photo.id}>
        <button type="button" className="collection-photo-open" title={item.title} onClick={() => setViewer(index)}><img src={photoThumbnailUrl(photo.id, photoVersions[photo.id] ?? photo.revision)} alt={item.title} loading="lazy" decoding="async" /></button>
        <button type="button" className="collection-photo-delete" disabled={busy} aria-label="Elimina foto" onClick={() => removePhoto(photo, item)}><Trash2 size={14} /></button>
      </figure>)}</div>}
    {current && <div className="collection-viewer" role="dialog" aria-modal="true" aria-label={current.item.title}>
      <PhotoViewer key={current.item.id + current.photo.id} entry={current} collections={collections} busy={busy} error={error} photoVersion={photoVersions[current.photo.id] ?? current.photo.revision}
        hasPrev={viewer! > 0} hasNext={viewer! < gallery.length - 1}
        onMove={step => setViewer(value => value === undefined ? value : Math.min(gallery.length - 1, Math.max(0, value + step)))}
        onClose={() => setViewer(undefined)}
        onCrop={async data => {
          await change(async () => {
          const cropped = await request<CollectionPhoto>(`/photos/${current.photo.id}`, "PUT", { data });
          setPhotoVersions(versions => ({ ...versions, [current.photo.id]: cropped.revision }));
          });
        }}
        onSave={changes => void change(async () => {
          const { addedCategories: _addedCategories, ...itemChanges } = changes;
          const sharedItem = (photosByItem.get(current.item.id)?.length ?? 0) > 1;
          if (sharedItem && !itemChanges.newCollection) {
            await request<{ item: CollectionItem; split: boolean }>(`/photos/${current.photo.id}/item`, "PUT", { notes: current.item.notes, ...itemChanges });
            setArchive(await request<CollectionArchive>());
            setViewer(undefined);
            return;
          }
          const updated = await request<CollectionItem>(`/items/${current.item.id}`, "PUT", { notes: current.item.notes, ...itemChanges });
          if (updated.collectionId !== current.item.collectionId) {
            const refreshed = await request<CollectionArchive>();
            setArchive(refreshed);
            setViewer(undefined);
            if (!documents && refreshed.collections.some(value => value.id === updated.collectionId && !isDocumentsCollection(value))) selectCollection(updated.collectionId);
            return;
          }
          setArchive(currentArchive => currentArchive && ({ ...currentArchive, items: currentArchive.items.map(item => item.id === updated.id ? updated : item) }));
        })} />
    </div>}
  </section>;
}

type GalleryEntry = { photo: CollectionPhoto; item: CollectionItem };
const newCollectionOption = "new-collection";

function PhotoViewer({ entry, collections, busy, error, photoVersion, hasPrev, hasNext, onMove, onClose, onCrop, onSave }: {
  entry: GalleryEntry; collections: Collection[]; busy: boolean; error: string; photoVersion?: number; hasPrev: boolean; hasNext: boolean;
  onMove: (step: number) => void; onClose: () => void; onCrop: (data: string) => Promise<void>;
  onSave: (changes: { title: string; collectionId: string; types: string[]; addedCategories: string[]; newCollection?: string }) => void;
}) {
  const { photo, item } = entry;
  const cardCollection = normalizeCategory(collections.find(value => value.id === item.collectionId)?.title ?? "") === "carte"
    || item.types.some(type => normalizeCategory(splitType(type).name) === "carta");
  const [title, setTitle] = useState(item.title);
  const [collectionId, setCollectionId] = useState(item.collectionId);
  const [fields, setFields] = useState(() => cardCollection ? cardFields(item) : item.types.map(splitType));
  const [newCollectionName, setNewCollectionName] = useState("");
  const [cropping, setCropping] = useState(false);
  const [crop, setCrop] = useState({ top: 0, right: 0, bottom: 0, left: 0 });
  const [imageRevision, setImageRevision] = useState(0);
  const [draggingEdge, setDraggingEdge] = useState<keyof typeof crop>();
  const [editingField, setEditingField] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest("input, select, textarea")) return;
      if (event.key === "ArrowLeft") onMove(-1);
      else if (event.key === "ArrowRight") onMove(1);
      else if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onMove, onClose]);
  useEffect(() => {
    if (!draggingEdge) return;
    const move = (event: PointerEvent) => {
      const target = event.currentTarget as HTMLElement;
      const bounds = target.getBoundingClientRect();
      const horizontal = Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100));
      const vertical = Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100));
      setCrop(current => {
        if (draggingEdge === "left") return { ...current, left: Math.min(95 - current.right, horizontal) };
        if (draggingEdge === "right") return { ...current, right: Math.min(95 - current.left, 100 - horizontal) };
        if (draggingEdge === "top") return { ...current, top: Math.min(95 - current.bottom, vertical) };
        if (draggingEdge === "bottom") return { ...current, bottom: Math.min(95 - current.top, 100 - vertical) };
        return current;
      });
    };
    const stop = () => setDraggingEdge(undefined);
    const stage = document.querySelector<HTMLElement>(".collection-crop-image");
    if (!stage) return;
    stage.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    return () => { stage.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); };
  }, [draggingEdge]);
  const types = fields.map(field => field.value.trim() ? `${field.name.trim()}: ${field.value.trim()}` : field.name.trim());
  const originalCategories = new Set(item.types.map(type => normalizeCategory(splitType(type).name)).filter(Boolean));
  const addedCategories = [...new Set(fields.map(field => field.name.trim()).filter(name => name && !originalCategories.has(normalizeCategory(name))))];
  const creatingCollection = collectionId === newCollectionOption;
  const newCollection = creatingCollection ? newCollectionName.trim() : undefined;
  const dirty = title.trim() !== item.title || collectionId !== item.collectionId || types.join("\n") !== item.types.join("\n");
  async function applyCrop() {
    if (busy || crop.top + crop.bottom >= 95 || crop.left + crop.right >= 95) return;
    const image = new Image();
    image.src = photoUrl(photo.id, photoVersion);
    await image.decode();
    const sourceX = image.naturalWidth * crop.left / 100;
    const sourceY = image.naturalHeight * crop.top / 100;
    const sourceWidth = image.naturalWidth * (100 - crop.left - crop.right) / 100;
    const sourceHeight = image.naturalHeight * (100 - crop.top - crop.bottom) / 100;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sourceWidth));
    canvas.height = Math.max(1, Math.round(sourceHeight));
    canvas.getContext("2d")?.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return;
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error ?? new Error("Ritaglio non riuscito."));
      reader.readAsDataURL(blob);
    });
    await onCrop(data);
    setImageRevision(value => value + 1);
    setCropping(false);
    setCrop({ top: 0, right: 0, bottom: 0, left: 0 });
  }
  return <section className={`collection-viewer-stage${editingField ? " collection-viewer-editing" : ""}`}>
    <header className="collection-viewer-header">
      <strong>{item.title}</strong>
      <button type="button" className="collection-viewer-crop" aria-label="Ritaglia immagine" title="Ritaglia immagine" disabled={busy} onClick={() => {
        if (cropping) setCrop({ top: 0, right: 0, bottom: 0, left: 0 });
        setCropping(value => !value);
      }}><Scissors size={17} /></button>
      {cropping && <>
        <button type="button" aria-label="Annulla ritaglio" title="Annulla ritaglio" disabled={busy} onClick={() => { setCropping(false); setCrop({ top: 0, right: 0, bottom: 0, left: 0 }); }}><RotateCcw size={17} /></button>
        <button type="button" className="office-primary" aria-label="Salva ritaglio" title="Salva ritaglio" disabled={busy} onClick={() => void applyCrop()}><Check size={18} /></button>
      </>}
      <button type="button" aria-label="Chiudi visore" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="collection-viewer-image" role="group" aria-label="Anteprima foto">
      <button type="button" aria-label="Foto precedente" disabled={!hasPrev} onClick={() => onMove(-1)}><ChevronLeft size={18} /></button>
      <div className={`collection-crop-canvas${cropping ? " collection-crop-image" : ""}`}>
        <img src={photoUrl(photo.id, (photoVersion ?? 0) + imageRevision)} alt={item.title} />
        {cropping && <div className="collection-crop-box" style={{ top: `${crop.top}%`, right: `${crop.right}%`, bottom: `${crop.bottom}%`, left: `${crop.left}%` }}>
          {(["left", "right", "top", "bottom"] as const).map(edge => <button key={edge} type="button" className={`collection-crop-handle crop-${edge}`} aria-label={`Sposta bordo ${edge}`} onPointerDown={event => { event.preventDefault(); setDraggingEdge(edge); }} />)}
        </div>}
      </div>
      <button type="button" aria-label="Foto successiva" disabled={!hasNext} onClick={() => onMove(1)}><ChevronRight size={18} /></button>
    </div>
    <form className="collection-viewer-form" aria-label="Dettagli dell’elemento" autoComplete="off" data-form-type="other" onSubmit={event => {
      event.preventDefault();
      if (busy || !dirty || (creatingCollection && !newCollection)) return;
      onSave({ title: title.trim() || item.title, collectionId: creatingCollection ? item.collectionId : collectionId, types, addedCategories, newCollection });
    }}>
      <label className="collection-viewer-control"><span>Nome</span>
        <input value={title} onFocus={() => setEditingField(true)} onBlur={() => setEditingField(false)} onChange={event => setTitle(event.target.value)} maxLength={160} required autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} inputMode="text" enterKeyHint="done" data-form-type="other" data-lpignore="true" data-1p-ignore="true" />
      </label>
      <label className="collection-viewer-control"><span>Collezione</span>
        <div className="collection-viewer-collection-row"><select value={collectionId} onChange={event => setCollectionId(event.target.value)}>
            {collections.map(value => <option key={value.id} value={value.id}>{value.title}</option>)}
            <option value={newCollectionOption}>Nuova collezione</option>
          </select>
          <button type="button" className="collection-viewer-add" aria-label="Aggiungi categoria" title="Aggiungi categoria"
            onClick={() => setFields(current => [...current, { name: "Categoria", value: "" }])}>+</button>
        </div>
      </label>
      <button type="submit" className="office-primary" disabled={busy || !dirty || (creatingCollection && !newCollection)}>Salva</button>
      {creatingCollection && <label className="collection-viewer-control collection-viewer-new-name"><span>Nome della nuova collezione</span>
        <input value={newCollectionName} onChange={event => setNewCollectionName(event.target.value)} maxLength={160} required autoFocus />
      </label>}
      {fields.map((field, index) => <div className="collection-viewer-field" key={index}>
        <input className="collection-viewer-field-name" aria-label={`Nome categoria ${index + 1}`} value={field.name}
          onFocus={() => setEditingField(true)} onBlur={() => setEditingField(false)} required pattern=".*\S.*" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} inputMode="text" enterKeyHint="done" data-form-type="other" data-lpignore="true" data-1p-ignore="true" onChange={event => {
            const name = event.target.value;
            setFields(current => current.map((entry, position) => position === index ? { ...entry, name } : entry));
          }} />
        <input aria-label={`Valore ${field.name}`} placeholder="Valore" value={field.value} onFocus={() => setEditingField(true)} onBlur={() => setEditingField(false)} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} inputMode="text" enterKeyHint="done" data-form-type="other" data-lpignore="true" data-1p-ignore="true" onChange={event => {
          const value = event.target.value;
          setFields(current => current.map((entry, position) => position === index ? { ...entry, value } : entry));
        }} />
        <button type="button" className="collection-viewer-delete" aria-label={`Elimina ${field.name}`} title={`Elimina ${field.name}`}
          onClick={() => setFields(current => current.filter((_, position) => position !== index))}><Trash2 size={15} /></button>
      </div>)}
      {error && <p className="office-alert collection-viewer-error" role="alert">{error}</p>}
    </form>
  </section>;
}


function splitType(value: string) {
  const index = value.indexOf(":");
  return index < 0 ? { name: value, value: "" } : { name: value.slice(0, index).trim(), value: value.slice(index + 1).trim() };
}

function normalizeCategory(value: string) {
  return value.normalize("NFKC").trim().toLocaleLowerCase("it-IT");
}

function cardFields(item: CollectionItem) {
  const parsed = item.types.map(splitType);
  const legacyCard = parsed.some(field => normalizeCategory(field.name) === "carta");
  const stored = parsed.filter(field => normalizeCategory(field.name) !== "carta");
  if (legacyCard) {
    const existing = new Set(stored.map(field => normalizeCategory(field.name)));
    const code = /\b(?:P|ST|OP|EB|PRB)\s*-?\d{1,2}(?:-\d{2,3})?\b/i.exec(item.title)?.[0]?.replace(/\s+/g, "") ?? "";
    if (!existing.has("tipologia")) stored.push({ name: "Tipologia", value: code });
    if (!existing.has("prezzo card game")) stored.push({ name: "Prezzo Card Game", value: "" });
  }
  const order = new Map([["tipologia", 0], ["prezzo card game", 1]]);
  return stored.sort((left, right) => (order.get(normalizeCategory(left.name)) ?? 2) - (order.get(normalizeCategory(right.name)) ?? 2));
}
