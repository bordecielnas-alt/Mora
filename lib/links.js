// Connexions aux réseaux (Reddit, YouTube), partagées par Mora et Mora Nuit.
// Seuls les identifiants sont partagés (fichier links.json du compte) : chaque mode garde ses propres
// sources, contenus et apprentissage. Saisis dans Réglages › Connexions, sinon variables MORA_REDDIT_*.
import fs from "node:fs";
import path from "node:path";

const UA = "server:mora-perso:0.18 (lecteur personnel, peu de requêtes)"; // format demandé par Reddit

class LinksStore {
  constructor(dir) {
    this.file = path.join(dir, "links.json");
    try { this.state = { reddit: null, ...JSON.parse(fs.readFileSync(this.file, "utf8")) }; } catch { this.state = { reddit: null }; }
    this.reddit = null; // jeton en mémoire
  }
  save() {
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
/** Connexions du compte (ctx = contexte du compte, voir server.js). */
export const linksOf = (ctx) => (ctx.links ||= new LinksStore(ctx.dir));

// ---------- Reddit ----------
const redditCreds = (L) => L.state.reddit?.id ? { ...L.state.reddit, from: "app" }
  : process.env.MORA_REDDIT_ID && process.env.MORA_REDDIT_SECRET ? { id: process.env.MORA_REDDIT_ID, secret: process.env.MORA_REDDIT_SECRET, from: "env" } : null;
async function redditToken(creds) {
  const r = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST", headers: { authorization: "Basic " + Buffer.from(`${creds.id}:${creds.secret}`).toString("base64"), "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials", signal: AbortSignal.timeout(15e3),
  });
  if (!r.ok) throw new Error(r.status === 401 ? "identifiant ou secret refusé" : `réponse ${r.status}`);
  const j = await r.json();
  if (!j.access_token) throw new Error("pas de jeton reçu (l’appli doit être de type « script »)");
  return { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, id: creds.id };
}
async function redditAuth(L) {
  const c = redditCreds(L);
  if (!c) return null;
  if (L.reddit?.id === c.id && L.reddit.exp > Date.now() + 60e3) return L.reddit.value;
  L.reddit = await redditToken(c);
  return L.reddit.value;
}
// Reddit limite fort les appels sans clé (environ 10 par minute et par adresse IP, moins pour une IP de serveur).
// Tous les appels à Reddit passent donc par une file : un appel toutes les 7 s (1 s avec une clé), et quand Reddit
// répond 429, plus aucun appel jusqu'à la fin de la pause qu'il demande (10 min par défaut).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RD = { next: 0, pausedUntil: 0, jsonRefusedUntil: 0 };
export const redditPause = () => (RD.pausedUntil > Date.now() ? new Date(RD.pausedUntil).toISOString() : null);
async function redditCall(url, headers, token) {
  const wait = () => Math.max(0, RD.pausedUntil - Date.now());
  if (wait()) throw new Error(`Reddit a demandé une pause (reprise dans ${Math.ceil(wait() / 60e3)} min)`);
  const now = Date.now(), slot = Math.max(now, RD.next);
  RD.next = slot + (token ? 1000 : 7000);
  if (slot > now) await sleep(slot - now);
  const r = await fetch(url, { headers: { "user-agent": UA, ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(15e3) });
  if (r.status === 429) {
    const ra = Number(r.headers.get("retry-after")) || Number(r.headers.get("x-ratelimit-reset")) || 600;
    RD.pausedUntil = Date.now() + Math.min(3600, Math.max(120, ra)) * 1000;
    throw new Error(`Reddit a demandé une pause (reprise dans ${Math.ceil(wait() / 60e3)} min)`);
  }
  return r;
}

/** Posts d'un subreddit. sort = hot | top (t = day | week | month).
 *  Sans clé, si Reddit refuse le JSON (fréquent depuis un serveur), on lit son flux RSS public à la place,
 *  et on reste sur le RSS pendant une heure pour ne pas doubler les appels. */
export async function fetchSub(ctx, sub, { sort = "hot", t = "week", limit = 40 } = {}) {
  const L = linksOf(ctx), token = await redditAuth(L);
  if (!token && RD.jsonRefusedUntil > Date.now()) return fetchSubRss(sub, sort, t);
  const q = `${sort}${token ? "" : ".json"}?limit=${limit}&raw_json=1${sort === "top" ? `&t=${t}` : ""}`;
  const url = `https://${token ? "oauth" : "www"}.reddit.com/r/${encodeURIComponent(sub)}/${q}`;
  let r;
  try { r = await redditCall(url, { accept: "application/json" }, token); }
  catch (e) { if (token || RD.pausedUntil > Date.now()) throw e; RD.jsonRefusedUntil = Date.now() + 3600e3; return fetchSubRss(sub, sort, t); }
  if (!r.ok && !token && [403, 404].includes(r.status)) { RD.jsonRefusedUntil = Date.now() + 3600e3; return fetchSubRss(sub, sort, t); }
  if (!r.ok) throw new Error(`r/${sub} : réponse ${r.status}`);
  const j = await r.json().catch(() => null);
  if (!j?.data) { if (token) throw new Error(`r/${sub} : réponse illisible`); RD.jsonRefusedUntil = Date.now() + 3600e3; return fetchSubRss(sub, sort, t); }
  return j.data.children.map((c) => c.data).filter(Boolean);
}

// Flux RSS (Atom) d'un subreddit, converti en « posts » de la même forme que le JSON, avec moins d'informations :
// pas de score ni de marquage NSFW, galeries et vidéos sans aperçu détaillé.
async function fetchSubRss(sub, sort, t) {
  const url = `https://www.reddit.com/r/${encodeURIComponent(sub)}/${sort === "top" ? "top/" : ""}.rss${sort === "top" ? `?t=${t}` : ""}`;
  const r = await redditCall(url, { accept: "application/atom+xml" });
  if (!r.ok) throw new Error(`r/${sub} : réponse ${r.status}${r.status === 404 ? " (subreddit introuvable, ou bloqué depuis ce serveur)" : r.status === 403 ? " (Reddit bloque ce serveur)" : ""}`);
  return parseRss(await r.text(), sub);
}
export function parseRss(xml, sub) {
  const get = (e, re) => (e.match(re) || [])[1] || "";
  return xml.split("<entry>").slice(1).map((e) => {
    const html = unxml(get(e, /<content[^>]*>([\s\S]*?)<\/content>/));
    const permalink = get(e, /<link href="(https:\/\/www\.reddit\.com\/r\/[^"]+)"/);
    const link = unxml((html.match(/<a href="([^"]+)">\[link\]<\/a>/) || [])[1] || permalink);
    const thumb = unxml(get(e, /<media:thumbnail url="([^"]+)"/) || (html.match(/<img src="([^"]+)"/) || [])[1] || "");
    const is_self = !link || link === permalink;
    const vid = (link.match(/^https:\/\/v\.redd\.it\/([\w]+)/) || [])[1];
    const text = is_self ? html.replace(/<!-- SC_OFF -->|<!-- SC_ON -->/g, "").replace(/<[^>]+>/g, " ").replace(/submitted by[\s\S]*$/, "").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, " ").trim() : "";
    const created = Date.parse(get(e, /<published>([^<]+)<\/published>/) || get(e, /<updated>([^<]+)<\/updated>/));
    return {
      name: get(e, /<id>(t3_\w+)<\/id>/) || permalink, subreddit: sub, title: unxml(get(e, /<title>([\s\S]*?)<\/title>/)),
      author: get(e, /<name>\/u\/([^<]+)<\/name>/), permalink: permalink.replace("https://www.reddit.com", ""), url: link, is_self,
      selftext: text, created_utc: created ? created / 1000 : null, ups: null, num_comments: null,
      is_gallery: /reddit\.com\/gallery\//.test(link) || undefined,
      is_video: !!vid, secure_media: vid ? { reddit_video: { hls_url: `https://v.redd.it/${vid}/HLSPlaylist.m3u8`, width: 0, height: 0 } } : undefined,
      preview: thumb && !/^(self|default|nsfw|spoiler)$/.test(thumb) ? { images: [{ source: { url: thumb, width: 0, height: 0 } }] } : undefined,
      rss: true,
    };
  }).filter((p) => p.title && p.permalink);
}
/** Enregistre (après l'avoir testée) ou retire (null) la connexion Reddit. Lève une erreur lisible si Reddit refuse. */
export async function setReddit(ctx, creds) {
  const L = linksOf(ctx);
  if (creds === null) { L.state.reddit = null; L.reddit = null; L.save(); return; }
  const id = String(creds?.id || "").trim(), secret = String(creds?.secret || "").trim();
  if (!/^[\w-]{10,40}$/.test(id) || !/^[\w-]{20,60}$/.test(secret)) throw new Error("Identifiant ou secret mal copié (l’identifiant est sous le nom de l’appli, le secret à côté de « secret »).");
  try { L.reddit = await redditToken({ id, secret }); } catch (e) { throw new Error("Reddit refuse : " + e.message + "."); }
  L.state.reddit = { id, secret }; L.save();
}
/** État des connexions, sans jamais renvoyer le secret. */
export function linksView(ctx) {
  const L = linksOf(ctx), c = redditCreds(L);
  return { reddit: c ? { from: c.from, id: c.id.slice(0, 4) + "…", ok: L.reddit?.id === c.id ? true : null } : null, youtube: { ok: true } };
}

// ---------- YouTube (flux RSS publics, sans clé) ----------
// Playlists automatiques d'une chaîne : « UUSH » + id = seulement les Shorts, « UULF » + id = seulement les vidéos longues.
const YT_HEADERS = { "user-agent": "Mozilla/5.0 (Mora)", "accept-language": "fr-FR,fr;q=0.9", cookie: "CONSENT=YES+1; SOCS=CAI" };
export const unxml = (s) => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
/** Vidéos récentes d'une chaîne. kind = shorts | videos. */
export async function fetchChannel(channelId, kind = "shorts") {
  const r = await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=${kind === "shorts" ? "UUSH" : "UULF"}${channelId.slice(2)}`, { headers: YT_HEADERS, signal: AbortSignal.timeout(15e3) });
  if (!r.ok) throw new Error(`YouTube : réponse ${r.status}${r.status === 404 ? ` (pas de ${kind === "shorts" ? "Shorts" : "vidéos"} sur cette chaîne ?)` : ""}`);
  const xml = await r.text();
  const name = unxml((xml.match(/<author>\s*<name>([\s\S]*?)<\/name>/) || [])[1]);
  const items = xml.split("<entry>").slice(1).map((e) => ({
    id: (e.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/) || [])[1],
    title: unxml((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1]),
    published: (e.match(/<published>([^<]+)<\/published>/) || [])[1] || null,
    views: +((e.match(/<media:statistics views="(\d+)"/) || [])[1] || 0),
    description: unxml((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1]).slice(0, 400),
  })).filter((x) => x.id);
  return { name, items };
}
/** Trouve une chaîne à partir de « @pseudo », d'un lien de chaîne ou d'un identifiant UC… */
export async function resolveChannel(input, kind = "shorts") {
  const raw = String(input || "").trim();
  let id = (raw.match(/(UC[\w-]{22})/) || [])[1], page = null;
  if (!id) {
    const handle = (raw.match(/@([\w.-]{2,100})/) || [])[1] || (/^[\w.-]{2,100}$/.test(raw) ? raw : null);
    const url = handle ? `https://www.youtube.com/@${encodeURIComponent(handle)}` : /^https?:\/\/(www\.|m\.)?youtube\.com\//.test(raw) ? raw : null;
    if (!url) throw new Error("Donne un @pseudo ou le lien de la chaîne.");
    const r = await fetch(url, { headers: YT_HEADERS, signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw new Error(`Chaîne introuvable (${r.status}).`);
    page = await r.text();
    id = (page.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || page.match(/"channelId":"(UC[\w-]{22})"/) || [])[1];
    if (!id) throw new Error("Impossible de lire cette chaîne.");
  }
  const feed = await fetchChannel(id, kind).catch(() => null);
  const name = feed?.name || unxml((page?.match(/<meta property="og:title" content="([^"]*)"/) || [])[1]) || id;
  return { id, name: name.slice(0, 60) };
}
