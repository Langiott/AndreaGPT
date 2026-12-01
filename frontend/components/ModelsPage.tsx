import { useMemo, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import type { ModelInfo } from "../types/types";
import "./models-page.css";

type Props = { models: ModelInfo[]; selectedId: string | null; onSelect: (id: string | null) => void };
type RankRow = { rank:number; model:string; creator:string; sourceType:string; overallScore:number; evidenceStatus:string; interval90Lower?:number; interval90Upper?:number; coding?:number; agentic?:number; reasoning?:number; knowledge?:number; math?:number; multimodalGrounded?:number; multilingual?:number; instructionFollowing?:number; inputPrice?:number; outputPrice?:number };
import leaderboard from "../data/benchlm-leaderboard.csv?raw";
const rows: RankRow[] = leaderboard.trim().split(/\r?\n/).slice(1).map(line => { const cells = line.match(/(?:"([^"]*(?:""[^"]*)*)"|([^,]*))(?:,|$)/g)?.map(cell => cell.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')) ?? []; const n=(i:number)=>cells[i] ? Number(cells[i]) : undefined; return {rank:n(0)!,model:cells[1],creator:cells[2],sourceType:cells[3],overallScore:n(4)!,evidenceStatus:cells[5],interval90Lower:n(6),interval90Upper:n(7),coding:n(8),agentic:n(9),reasoning:n(10),knowledge:n(11),math:n(12),multimodalGrounded:n(13),multilingual:n(14),instructionFollowing:n(15),inputPrice:n(16),outputPrice:n(17)}; });
function normalized(value: string) { return value.toLowerCase().replace(/\(locale\)/g, "").replace(/[^a-z0-9]/g, ""); }
function findLeaderboard(model: ModelInfo) {
  const id = normalized(model.id.split(/[/:]/).at(-1) ?? model.id);
  const name = normalized(model.name);
  return rows.find(row => { const rowName = normalized(row.model); return rowName === id || rowName === name || id.includes(rowName) || rowName.includes(id) || name.includes(rowName) || rowName.includes(name); });
}
const publicEstimates: Record<string, { params: string; context: string; weights: string; estimate?: boolean }> = {
  "claudefable52": { params: "3.5T / 150B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt62astra": { params: "2.8T / 120B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "gemini4neon": { params: "2.5T / 100B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gemini4carbon": { params: "2.0T / 80B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt6astra": { params: "2.5T / 100B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "gpt62sol": { params: "1.2T / 60B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "claudeopus55": { params: "2.0T / 80B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt61sol": { params: "1.0T / 50B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "gpt61terra": { params: "800B / 40B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "gemini4argon": { params: "1.5T / 60B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gemini4hydrogen": { params: "1.2T / 50B attivi*", context: "1M", weights: "Closed", estimate: true },
  "claudefable51": { params: "2.5T / 100B attivi*", context: "1M", weights: "Closed", estimate: true },
  "claudesonnet55": { params: "1.0T / 40B attivi*", context: "1M", weights: "Closed", estimate: true },
  "musewonderfull": { params: "1.5T / 80B attivi*", context: "128K*", weights: "Closed", estimate: true },
  "claudeopus5": { params: "2.0T / 80B attivi*", context: "1M", weights: "Closed", estimate: true },
  "claudefable5": { params: "2.0T / 80B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt6sol": { params: "1.0T / 50B attivi*", context: "1.05M", weights: "Closed", estimate: true },
  "gpt56sol": { params: "800B / 40B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "musewonder": { params: "800B / 40B attivi*", context: "128K*", weights: "Closed", estimate: true },
  "gpt55pro": { params: "1.8T / 80B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "deepseekv41flash1017": { params: "671B / 37B attivi*", context: "128K*", weights: "Open", estimate: true },
  "qwen4max": { params: "1.5T / 80B attivi*", context: "128K*", weights: "Closed", estimate: true },
  "kimik31pro": { params: "1T / 32B attivi*", context: "256K*", weights: "Open", estimate: true },
  "gpt55": { params: "1.5T / 70B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "hy4": { params: "1T / 50B attivi*", context: "128K*", weights: "Pending", estimate: true },
  "gpt54pro": { params: "1.8T / 80B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "hy4preview": { params: "1T / 50B attivi*", context: "128K*", weights: "Open", estimate: true },
  "gemini38flash": { params: "400B / 30B attivi*", context: "1M", weights: "Closed", estimate: true },
  "minimaxm31flash": { params: "500B / 40B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "gemini37flash": { params: "400B / 30B attivi*", context: "1M", weights: "Closed", estimate: true },
  "ling31flash": { params: "400B / 30B attivi*", context: "128K*", weights: "Open", estimate: true },
  "claudeopus48": { params: "1.5T / 60B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt56terra": { params: "600B / 30B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "inkling2small": { params: "200B / 20B attivi*", context: "128K*", weights: "Closed", estimate: true },
  "kimik3": { params: "1T / 32B attivi*", context: "256K*", weights: "Open", estimate: true },
  "qwen38max": { params: "1T / 50B attivi*", context: "128K*", weights: "Open", estimate: true },
  "grok46": { params: "2T / 100B attivi*", context: "2M*", weights: "Closed", estimate: true },
  "claudehaiku55": { params: "200B / 20B attivi*", context: "200K*", weights: "Closed", estimate: true },
  "glm53": { params: "744B / 40B attivi*", context: "200K*", weights: "Open", estimate: true },
  "gpt52pro": { params: "1.8T / 80B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "claudeopus47": { params: "1.5T / 60B attivi*", context: "1M", weights: "Closed", estimate: true },
  "ornith15397b": { params: "397B*", context: "128K*", weights: "Open", estimate: true },
  "gpt54": { params: "1.2T / 60B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "mimov26pro": { params: "400B / 30B attivi*", context: "128K*", weights: "Open", estimate: true },
  "mimov26flash": { params: "300B / 20B attivi*", context: "128K*", weights: "Open", estimate: true },
  "step5preview": { params: "600B / 40B attivi*", context: "128K*", weights: "Open", estimate: true },
  "deepseekv4pro": { params: "671B / 37B attivi*", context: "128K*", weights: "Open", estimate: true },
  "gemini36flash": { params: "400B / 30B attivi*", context: "1M", weights: "Closed", estimate: true },
  "gpt6luna": { params: "300B / 20B attivi*", context: "1M*", weights: "Closed", estimate: true },
  "claudesonnet5": { params: "800B / 40B attivi*", context: "1M", weights: "Closed", estimate: true },
};
function leaderboardSpecs(row: RankRow, installed?: ModelInfo) {
  if (installed) { const spec = blueprint(installed); return { params: spec.size, context: spec.context, weights: spec.weights, estimate: spec.estimate }; }
  const estimate = publicEstimates[normalized(row.model)];
  return estimate ?? { params: "—", context: "—", weights: row.sourceType.toLowerCase().includes("open") ? "Open" : "Closed", estimate: false };
}
const installedRankings = (models: ModelInfo[]) => models.map(model => ({ model, match: findLeaderboard(model) }));
function blueprint(model: ModelInfo) {
  const local = model.providerId === "ollama";
  const profile = model.id.toLowerCase();
  const known = /qwen3:14b/.test(profile) ? { size:"14B", ctx:"8,192", quant:"Q4_K_M", open:true } : /qwen3-coder:30b-a3b/.test(profile) ? { size:"30B totali · 3B attivi", ctx:"8,192", quant:"Q4_K_M", open:true } : /minicpm5-2b/.test(profile) ? { size:"2B", ctx:"4,096", quant:"Modello Ollama", open:true } : /gemma-4-31b/.test(profile) ? { size:"31B*", ctx:"256K", quant:"Non dichiarata", open:true } : /glm-5\.2/.test(profile) ? { size:"~500B*", ctx:"1M", quant:"Non dichiarata", open:false } : /minimax-m3/.test(profile) ? { size:"~230B*", ctx:"1M*", quant:"Non dichiarata", open:false } : null;
  const size = known?.size ?? model.tags.find(tag => /\d+(?:\.\d+)?\s?B/i.test(tag)) ?? "Non dichiarato";
  const quant = model.tags.find(tag => /^(?:Q|IQ)\d+_/i.test(tag)) ?? model.id.match(/(?:^|[-.:])((?:Q|IQ)\d+_[A-Z0-9_]+)(?:$|[-.:])/i)?.[1] ?? "—";
  const context = known?.ctx ?? (model.context ? `${model.context.replace(/k$/i,"K")} token` : "—");
  const architecture = /qwen/i.test(model.id) ? "Qwen" : /gemma/i.test(model.id) ? "Gemma" : /glm/i.test(model.id) ? "GLM" : /minimax/i.test(model.id) ? "MiniMax" : model.name.replace(/\s*\(locale\)$/i, "");
  const weights = known?.open ?? (local || /gemma/i.test(profile) || /qwen/i.test(profile));
  const free = /:free/.test(profile) || local;
  const price = free ? "Gratuito" : local ? "Locale · nessun costo API" : "A pagamento / costo provider";
  return { local, size: known?.size ?? size, quant: known?.quant ?? quant, context, architecture, weights: weights ? "Open weights" : "Closed weights", price, estimate: Boolean(known?.size?.includes("*")) || Boolean(known?.ctx?.includes("*")) };
}

export function ModelsPage({ models, selectedId, onSelect }: Props) {
  const [query, setQuery] = useState("");
  const [leaderboardQuery, setLeaderboardQuery] = useState("");
  const ordered = useMemo(() => [...models].sort((a, b) => a.name.localeCompare(b.name, "it")), [models]);
  const selected = ordered.find(model => model.id === selectedId);
  const filtered = rows.filter(model => `${model.model} ${model.creator}`.toLowerCase().includes(leaderboardQuery.toLowerCase()));
  if (selected) {
    const spec = blueprint(selected);
    return <div className="models-page">
      <div className="model-blueprint"><div className="model-blueprint-title"><div><h2>{selected.name}</h2></div></div>
        <dl><div><dt>Architettura</dt><dd>{spec.architecture}</dd><dt>Provider</dt><dd>{selected.provider}</dd></div><div><dt>Parametri</dt><dd>{spec.size}</dd><dt>Contesto</dt><dd>{spec.context}</dd></div><div><dt>Pesi</dt><dd>{spec.weights}</dd><dt>Accesso</dt><dd>{spec.price}</dd></div><div><dt>Quantizzazione</dt><dd>{spec.quant}</dd><dt>Token/s medi</dt><dd>—</dd></div><div><dt>KiloBench · task risolti</dt><dd>—</dd><dt>Stime</dt><dd>{spec.estimate ? "* Stima da modelli Open Weights comparabili" : "Dati dichiarati dove disponibili"}</dd></div><div><dt>Competenze</dt><dd>{selected.tags.join(" · ") || "—"}</dd></div></dl>
        <p>{selected.description}</p>
      </div>
    </div>;
  }
  return <div className="models-page"><section className="models-leaderboard">
      <div className="models-list-heading leaderboard-heading"><strong>Classifica generale <span>({rows.length})</span></strong><label><Search size={15}/><input value={leaderboardQuery} onChange={event => setLeaderboardQuery(event.target.value)} placeholder="Cerca classificazione" aria-label="Cerca nella classifica generale"/></label></div>
      <div className="models-table-scroll"><table className="models-rank-table"><thead><tr><th>#</th><th>Modello</th><th>Punteggio</th><th>Parametri</th><th>Contesto</th><th>Pesi</th><th>Creator</th><th>AG</th><th>CO</th><th>RE</th><th>KN</th><th>MA</th><th>MM</th><th>ML</th><th>IF</th></tr></thead><tbody>{filtered.map(row => { const candidate = ordered.find(model => normalized(model.name) === normalized(row.model) || normalized(model.id.split(/[/:]/).at(-1) ?? model.id) === normalized(row.model)); const spec = leaderboardSpecs(row, candidate); return <tr key={`${row.rank}-${row.model}`} className="is-clickable" tabIndex={0} title={candidate ? "Apri blueprint" : "Apri benchmark BenchLM"} onClick={() => candidate && onSelect(candidate.id)} onKeyDown={event => { if(candidate && (event.key==="Enter" || event.key===" ")) { event.preventDefault(); onSelect(candidate.id); } }}><td>{row.rank}</td><td><strong>{row.model}</strong><small>{row.evidenceStatus}</small></td><td className="rank-score">{row.overallScore.toFixed(1)}</td><td>{spec.params}</td><td>{spec.context}</td><td>{spec.weights}</td><td>{row.creator}</td><td>{row.agentic ?? "—"}</td><td>{row.coding ?? "—"}</td><td>{row.reasoning ?? "—"}</td><td>{row.knowledge ?? "—"}</td><td>{row.math ?? "—"}</td><td>{row.multimodalGrounded ?? "—"}</td><td>{row.multilingual ?? "—"}</td><td>{row.instructionFollowing ?? "—"}</td></tr>; })}</tbody></table></div>
      <div className="models-list-heading installed-heading"><strong>I miei modelli <span>({ordered.length})</span></strong><label><Search size={15}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Cerca modello" aria-label="Cerca modelli installati"/></label></div>
      <div className="models-installed-scroll"><div className="models-installed-list">{installedRankings(ordered).filter(({model}) => `${model.name} ${model.id} ${model.provider}`.toLowerCase().includes(query.toLowerCase())).map(({model,match}) => <button type="button" key={model.id} onClick={() => onSelect(model.id)}><span className="models-rank">{match ? `#${match.rank}` : "·"}</span><span className="models-name"><strong>{model.name}</strong><small>{model.provider} · {model.tags.join(" · ")}</small></span><span className="models-score">{match?.overallScore.toFixed(1) ?? "—"}</span><span className="models-open">›</span></button>)}{!ordered.length && <p>Nessun modello installato.</p>}</div></div>
    </section>
  </div>;
}
