import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { instagramPostLink, parseInstagramExport, selectInstagramPosts } from "./social/instagram_import";
import { createSocial, type SocialPost } from "./social/social";

const saved = parseInstagramExport({ saved_saved_media: [
  { title: "autore", string_map_data: { "Salvato il": { href: "https://www.instagram.com/reel/comune/?igsh=da-scartare", timestamp: 1712300000 } } },
  { string_map_data: { "Saved on": { href: "https://www.instagram.com/p/soloSalvato/" } } },
] });
const liked = parseInstagramExport({ likes_media_likes: [
  { title: "autore", string_list_data: [{ href: "https://instagram.com/p/comune/", timestamp: 1712400000 }] },
  { string_list_data: [{ href: "https://instagram.com/tv/soloLike/" }, { href: "https://instagram.com.example/p/estraneo/" }] },
] });

test("l’anteprima distingue le liste e seleziona l’intersezione per codice post", () => {
  const files = { saved: saved.posts, liked: liked.posts };
  assert.deepEqual(selectInstagramPosts(files, "saved").map(post => post.id), ["comune", "soloSalvato"]);
  assert.deepEqual(selectInstagramPosts(files, "liked").map(post => post.id), ["comune", "soloLike"]);
  assert.deepEqual(selectInstagramPosts(files, "entrambi"), [{
    id: "comune", url: "https://www.instagram.com/reel/comune/", author: "autore",
    activityAt: new Date(1712400000000).toISOString(), sources: ["saved", "liked"],
  }]);
  assert.equal(instagramPostLink("https://utente:password@www.instagram.com/p/test/"), undefined);
  assert.throws(() => parseInstagramExport({ messages: [] }), /JSON ufficiale/);
});

test("l’importazione è idempotente, preserva l’archivio e usa il formato di riassunto esistente", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "andreagpt-social-test-"));
  const file = path.join(dir, "post.json");
  t.after(async () => { await fs.rm(file, { force: true }); await fs.rm(`${file}.tmp`, { force: true }); await fs.rmdir(dir); });
  const original: SocialPost = {
    id: "comune", url: "https://www.instagram.com/p/comune/", author: "autore",
    caption: "Didascalia originale", transcript: "Testo originale", summary: "**In breve:** riassunto originale",
    images: ["/outputs/Instagram/comune/img_1.jpg"], sources: ["saved"], addedAt: "2026-01-01T00:00:00.000Z",
  };
  const hidden = { ...original, id: "soloSalvato", url: "https://www.instagram.com/p/soloSalvato/", hidden: true };
  await fs.writeFile(file, JSON.stringify([original, hidden]));
  const requests: string[] = [];
  const fakeOllama = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(body);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(request.url === "/api/tags" ? { models: [{ name: "qwen3:8b" }] } : {
      message: { content: "**In breve:** riassunto nuovo\n\n**Punti chiave:**\n- Un punto" },
    }));
  }).listen(0, "127.0.0.1");
  t.after(() => { fakeOllama.closeAllConnections(); fakeOllama.close(); });
  await new Promise<void>(resolve => fakeOllama.once("listening", resolve));
  const social = createSocial({
    dataDir: dir, mediaDir: path.join(dir, "media"), mediaUrl: "/outputs/Instagram",
    python: "", fetchScript: "", ollamaUrl: `http://127.0.0.1:${(fakeOllama.address() as AddressInfo).port}`,
    transcribe: async () => { throw new Error("L’importazione non usa media remoti."); },
  });
  await assert.rejects(async () => social.importa([{ ...liked.posts[0], url: "https://example.test/p/non-valido/" }]), /non valido/);
  const [first, repeated] = await Promise.all([social.importa(liked.posts), social.importa(liked.posts)]);
  assert.deepEqual(first, { added: 1, updated: 1, unchanged: 0 });
  assert.deepEqual(repeated, { added: 0, updated: 0, unchanged: 2 });
  assert.deepEqual(await social.importa([saved.posts[1]]), { added: 0, updated: 0, unchanged: 1 });
  assert.equal(requests.length, 0);
  await assert.rejects(social.rigenera("soloLike"), /Aggiungi una didascalia/);
  assert.equal(requests.length, 0);
  assert.match((await social.rigenera("soloLike", { caption: "Testo del post", transcript: "" })).summary ?? "", /Punti chiave/);
  assert.match(requests.at(-1) ?? "", /Testo del post/);
  const archive = JSON.parse(await fs.readFile(file, "utf8")) as SocialPost[];
  assert.equal(archive.length, 3);
  assert.deepEqual(archive.find(post => post.id === original.id), { ...original, sources: ["saved", "liked"] });
  assert.deepEqual(archive.find(post => post.id === hidden.id), hidden);
});
