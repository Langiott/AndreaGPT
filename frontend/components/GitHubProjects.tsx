import { useEffect, useState } from "react";
import { BookOpen, ChevronLeft, ExternalLink, GitBranch, Images } from "lucide-react";
import { MarkdownMessage } from "./MarkdownMessage";
import { SearchField } from "./SearchField";

type Project = { name: string; title: string; description: string; hasReadme: boolean; images: number };
type ProjectDetail = { name: string; title: string; readme: string };

export function GitHubProjects() {
  const [projects, setProjects] = useState<Project[]>();
  const [query, setQuery] = useState("");
  const [listError, setListError] = useState("");
  const [open, setOpen] = useState("");
  const [detail, setDetail] = useState<ProjectDetail>();
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch("/api/brain/projects", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Elenco progetti non disponibile.");
        const data = await response.json() as { projects: Project[] };
        if (!controller.signal.aborted) setProjects(data.projects);
      } catch (error) {
        if (!controller.signal.aborted) setListError(error instanceof Error ? error.message : "Elenco progetti non disponibile.");
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setDetail(undefined);
    setDetailError("");
    setLoading(true);
    (async () => {
      try {
        const response = await fetch(`/api/brain/project?name=${encodeURIComponent(open)}`, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Progetto non disponibile.");
        const data = await response.json() as ProjectDetail;
        if (!controller.signal.aborted) setDetail(data);
      } catch (error) {
        if (!controller.signal.aborted) setDetailError(error instanceof Error ? error.message : "Progetto non disponibile.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open]);

  const search = query.trim().toLocaleLowerCase("it");
  const filtered = projects?.filter(project => [project.title, project.name, project.description].some(value => value.toLocaleLowerCase("it").includes(search)));

  if (open) {
    return <article className="brain-document-reader office-project-reader">
      <header className="brain-document-toolbar">
        <button type="button" className="brain-document-back" aria-label="Torna ai progetti" title="Torna ai progetti" onClick={() => { setOpen(""); setDetail(undefined); }}><ChevronLeft size={17} /></button>
        <div className="brain-document-heading"><strong>{detail?.title || open}</strong></div>
        <a className="office-project-source" href={`https://github.com/Langiott/${encodeURIComponent(open)}`} target="_blank" rel="noreferrer" title="Apri su GitHub"><GitBranch size={15} /> GitHub <ExternalLink size={13} /></a>
      </header>
      <div className="brain-document-body">
        {loading && !detail && <p className="brain-document-loading">Caricamento del progetto…</p>}
        {detailError && <p className="brain-document-error">{detailError}</p>}
        {detail && <div className="brain-document-content">
          {detail.readme ? <MarkdownMessage content={detail.readme} privateMode={false} /> : <p className="office-empty">Questo progetto non ha un README.</p>}
        </div>}
      </div>
    </article>;
  }

  return <section className="office-projects" aria-label="Progetti GitHub nel Brain">
    <div className="office-projects-tools">
      <SearchField label="cerca progetti" value={query} onChange={setQuery} maxLength={120} />
      <a className="office-project-source" href="https://github.com/Langiott" target="_blank" rel="noreferrer"><GitBranch size={15} /> langiott{projects ? ` (${projects.length})` : ""}</a>
    </div>
    {listError && <p className="office-alert" role="alert">{listError}</p>}
    {projects && !projects.length && <p className="office-empty">Nessun progetto trovato in ANDREA-BRAIN/progetti.</p>}
    {projects && !!projects.length && !filtered?.length && <p className="office-empty">Nessun progetto corrisponde alla ricerca.</p>}
    {!!filtered?.length && <div className="office-projects-grid">
      {filtered.map(project => <button type="button" key={project.name} className="office-project-card" onClick={() => setOpen(project.name)}>
        <span className="office-project-card-head"><GitBranch size={15} /><strong>{project.title}</strong></span>
        {project.description && <span className="office-project-card-text">{project.description}</span>}
        <span className="office-project-card-foot">
          <span>{project.hasReadme ? <><BookOpen size={13} /> README</> : "Senza README"}</span>
          <span><Images size={13} /> {project.images}</span>
        </span>
      </button>)}
    </div>}
  </section>;
}
