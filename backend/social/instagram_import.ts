export type InstagramSource = "saved" | "liked";
export type InstagramSelection = InstagramSource | "entrambi";

export interface InstagramImportPost {
  id: string;
  url: string;
  author: string;
  activityAt?: string;
  sources: InstagramSource[];
}

export const instagramImportLimit = 500;
export const instagramExportFileLimit = 20 * 1024 * 1024;

const exportKeys = { saved: "saved_saved_media", liked: "likes_media_likes" } as const;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function instagramPostLink(value: unknown): Pick<InstagramImportPost, "id" | "url"> | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["instagram.com", "www.instagram.com", "m.instagram.com"].includes(url.hostname) || url.port || url.username || url.password) return;
    const post = /^\/(p|reels?|tv)\/([\w-]{1,64})\/?$/.exec(url.pathname);
    if (!post) return;
    const [, kind, id] = post;
    return { id, url: `https://www.instagram.com/${kind === "reels" ? "reel" : kind}/${id}/` };
  } catch { return; }
}

export function parseInstagramExport(value: unknown): { source: InstagramSource; posts: InstagramImportPost[] } {
  const root = object(value) ?? {};
  const source = (["saved", "liked"] as const).find(key => Array.isArray(root[exportKeys[key]]));
  if (!source) throw new Error("Scegli il JSON ufficiale dei Salvati o dei Mi piace (saved_posts.json o liked_posts.json).");
  const rows = root[exportKeys[source]] as unknown[];
  const posts = new Map<string, InstagramImportPost>();
  for (const raw of rows) {
    const row = object(raw);
    if (!row) continue;
    const details = Array.isArray(row.string_list_data) ? row.string_list_data : Object.values(object(row.string_map_data) ?? {});
    for (const item of details) {
      const detail = object(item);
      const link = instagramPostLink(detail?.href);
      if (!link) continue;
      const timestamp = detail?.timestamp;
      const activityAt = typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0 && timestamp < 32503680000
        ? new Date(timestamp * 1000).toISOString() : undefined;
      const author = typeof row.title === "string" && /^[a-z\d_.]{1,30}$/i.test(row.title) ? row.title : "";
      const previous = posts.get(link.id);
      if (!previous || (activityAt ?? "") > (previous.activityAt ?? "")) posts.set(link.id, { ...link, activityAt, author, sources: [source] });
    }
  }
  return { source, posts: [...posts.values()] };
}

export function selectInstagramPosts(exports: Partial<Record<InstagramSource, InstagramImportPost[]>>, selection: InstagramSelection): InstagramImportPost[] {
  const saved = exports.saved ?? [];
  const liked = exports.liked ?? [];
  if (selection !== "entrambi") return [...(selection === "saved" ? saved : liked)].sort(byActivity);
  const likedById = new Map(liked.map(post => [post.id, post]));
  return saved.flatMap(post => {
    const like = likedById.get(post.id);
    if (!like) return [];
    const activityAt = (like.activityAt ?? "") > (post.activityAt ?? "") ? like.activityAt : post.activityAt;
    return [{ ...post, activityAt, author: post.author || like.author, sources: ["saved", "liked"] as InstagramSource[] }];
  }).sort(byActivity);
}

export function byActivity(a: InstagramImportPost, b: InstagramImportPost) {
  return (b.activityAt ?? "").localeCompare(a.activityAt ?? "");
}
