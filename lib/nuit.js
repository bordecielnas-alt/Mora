// Mora Nuit — le fil « poubelle » (mèmes, vidéos courtes), cloisonné du fil principal.
// Tout vit à part : fichier data/nuit.json, routes /api/nuit/*, poids d'apprentissage, likes, historique, stats.
// Rien ici ne lit l'état de Mora, et Mora ne lit jamais celui-ci.
// Frein volontaire : PIN, temps quotidien limité (compté côté serveur), coupure dure, procédure d'urgence tracée.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { learn, pickDiverse } from "./learn.js";
import { fetchSub, fetchChannel, resolveChannel, setReddit, linksView } from "./links.js";

export const DEFAULT_SUBS = ["memes", "me_irl", "Unexpected", "funny", "AnimalsBeingDerps", "therewasanattempt", "france", "rance"];
export const DEFAULT_LEMMY = ["memes@lemmy.world", "memes@lemmy.ml", "programmer_humor@programming.dev"];
export const LIMIT_CHOICES = [10, 15, 20, 30, 45, 60, 90];   // minutes par jour
const DAY_START_HOUR = 4;          // la journée Nuit va de 4 h à 4 h (heure de l'utilisateur)
const EMERGENCY_MIN = 10;          // minutes accordées par une urgence
const EMERGENCY_MAX = 2;           // urgences possibles par jour
const EMERGENCY_WAIT = 60;         // secondes d'attente avant de pouvoir confirmer
export const EMERGENCY_PHRASE = "Je prolonge en sachant que je l'ai choisi.";
const IDLE_LOCK_MIN = 10;          // Nuit se reverrouille après 10 min sans activité
const PAGE = 8;
const LOW_WATER = 20;              // recharge Reddit sous ce nombre de contenus pas encore servis
const FETCH_GAP = 10 * 60e3;       // au plus une recharge toutes les 10 minutes
const RESERVE = 80;                // en arrière-plan, on garde au moins ce nombre de contenus prêts
const STALE = 3 * 3600e3;          // et on va chercher les nouveautés si la dernière recharge date de plus de 3 h
const RETRY_GAP = 2 * 60e3;        // réserve basse, fil vide ou recharge ratée : on recharge plus tôt (2 min)
const MAX_AGE = 3 * 86400e3;       // un contenu jamais servi depuis 3 jours est trop vieux, on le retire
const KEEP_ITEMS = 1500;

const DEFAULT_STATE = () => ({
  version: 1,
  pin: null,                       // { salt, hash } (scrypt), null = pas encore configuré
  prefs: { subs: [...DEFAULT_SUBS], yt: [], lemmy: [...DEFAULT_LEMMY], limitMin: 30, nextLimit: null, nsfw: false, tz: "Europe/Paris", sound: false },
  themes: [...DEFAULT_SUBS],       // = subreddits suivis (le moteur d'apprentissage parle de « thèmes »)
  weights: { theme: {}, type: {}, source: {} },
  items: [],
  days: {},                        // "AAAA-MM-JJ" -> { sec, emerg: [{ at, min }] }
  lastFetch: null,
  lastError: null,
  pinFails: { n: 0, until: 0 },
});

class NuitStore {
  constructor(dir) {
    this.file = path.join(dir, "nuit.json");
    fs.mkdirSync(dir, { recursive: true });
    this.state = this.#load();
    this.timer = null;
  }
  #load() {
    try {
      const s = JSON.parse(fs.readFileSync(this.file, "utf8")), d = DEFAULT_STATE();
      return { ...d, ...s, prefs: { ...d.prefs, ...s.prefs }, weights: { ...d.weights, ...s.weights }, pinFails: { ...d.pinFails, ...s.pinFails } };
    } catch (e) {
      if (e.code !== "ENOENT") { try { fs.copyFileSync(this.file, this.file + ".corrompu-" + Date.now()); } catch {} console.error("nuit.json illisible : copie gardée, Nuit repart de zéro."); }
      return DEFAULT_STATE();
    }
  }
  save() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 150); }
  flush() {
    clearTimeout(this.timer);
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

// ---------- jour, temps et limite ----------
/** Clé du jour Nuit (la journée commence à 4 h dans le fuseau de l'utilisateur). */
export function dayKey(ts, tz) {
  const d = new Date(ts - DAY_START_HOUR * 3600e3);
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
  catch { return d.toISOString().slice(0, 10); }
}
const day = (st, key) => (st.days[key] ||= { sec: 0, emerg: [] });
/** Une limite relevée ne compte qu'à partir du lendemain ; on l'applique quand son jour arrive. */
function applyNextLimit(st, today) {
  const n = st.prefs.nextLimit;
  if (n && today >= n.from) { st.prefs.limitMin = n.min; st.prefs.nextLimit = null; }
}
/** Prochaine coupure de journée (4 h), en ISO : sert à afficher « reprise à 4 h ». */
function nextReset(now, tz) {
  const today = dayKey(now, tz);
  for (let h = 1; h <= 26; h++) { const t = now + h * 3600e3; if (dayKey(t, tz) !== today) { let lo = t - 3600e3, hi = t; while (hi - lo > 60e3) { const m = (lo + hi) / 2; dayKey(m, tz) === today ? (lo = m) : (hi = m); } return new Date(hi).toISOString(); } }
  return null;
}
function budget(st, now = Date.now()) {
  const today = dayKey(now, st.prefs.tz);
  applyNextLimit(st, today);
  const d = day(st, today);
  const extra = d.emerg.reduce((s, e) => s + e.min, 0);
  const allowed = st.prefs.limitMin * 60 + extra * 60;
  const remaining = Math.max(0, allowed - d.sec);
  return { today, used: d.sec, allowed, remaining, locked: remaining <= 0, limitMin: st.prefs.limitMin, nextLimit: st.prefs.nextLimit,
    emergencies: d.emerg.length, emergenciesLeft: Math.max(0, EMERGENCY_MAX - d.emerg.length), prolonged: d.emerg.length > 0 && d.sec >= st.prefs.limitMin * 60,
    resetAt: nextReset(now, st.prefs.tz) };
}

// ---------- PIN ----------
const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString("hex");
const pinOk = (st, pin) => {
  if (!st.pin) return false;
  const a = Buffer.from(hashPin(pin, st.pin.salt), "hex"), b = Buffer.from(st.pin.hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const validPin = (p) => /^\d{4,8}$/.test(String(p || ""));

// ---------- Reddit ----------
/** Short YouTube → contenu Nuit (thème « yt:<chaîne> » pour l'apprentissage). */
const fromShort = (ch, v) => ({ rid: "yt_" + v.id, sub: ch.name, theme: "yt:" + ch.id, channel: ch.id, title: v.title, author: ch.name, ups: v.views, comments: 0,
  created: v.published, url: `https://www.youtube.com/shorts/${v.id}`, type: "youtube", media: { id: v.id, poster: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, w: 9, h: 16, short: true } });
/** Thèmes d'apprentissage de Nuit : subreddits, chaînes YouTube (« yt:<id> ») et communautés Lemmy (« lm:<nom@instance> »). */
const feedThemes = (st) => [...st.prefs.subs, ...st.prefs.yt.map((c) => "yt:" + c.id), ...st.prefs.lemmy.map((c) => "lm:" + c)];

// ---------- Lemmy (réseau ouvert, API publique, sans clé) ----------
const lemmyParts = (key) => { const m = String(key || "").trim().replace(/^!/, "").match(/^([\w]{2,40})@([a-z0-9.-]+\.[a-z]{2,})$/i); return m ? { name: m[1], host: m[2].toLowerCase() } : null; };
async function fetchLemmy(key) {
  const c = lemmyParts(key); if (!c) throw new Error(`${key} : adresse invalide (ex. memes@lemmy.world)`);
  const r = await fetch(`https://${c.host}/api/v3/post/list?community_name=${encodeURIComponent(c.name)}&sort=Hot&limit=40&type_=All`, { headers: { "user-agent": "Mora (lecteur perso)", accept: "application/json" }, signal: AbortSignal.timeout(15e3) });
  if (!r.ok) throw new Error(`${key} : réponse ${r.status}${r.status === 404 ? " (communauté introuvable)" : ""}`);
  return ((await r.json())?.posts || []);
}
/** Post Lemmy → contenu Nuit (image, gif/vidéo mp4, youtube), ou null. */
function fromLemmy(pv, key, { nsfw = false } = {}) {
  const p = pv?.post; if (!p || p.deleted || p.removed || (p.nsfw && !nsfw) || !p.url) return null;
  const u = p.url; let type = null, media = null;
  if (/\.(mp4|webm)(\?|$)/i.test(u)) { type = "video"; media = { mp4: u, poster: p.thumbnail_url || null, w: 0, h: 0 }; }
  else if (/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(u) || /\/pictrs\/image\//.test(u)) { type = "image"; media = { src: u, w: 0, h: 0 }; }
  else if (ytId(u)) { type = "youtube"; media = { id: ytId(u), poster: p.thumbnail_url || null, w: 16, h: 9 }; }
  if (!type) return null;
  const name = lemmyParts(key).name;
  return { rid: "lm_" + (p.ap_id || p.id), sub: name, theme: "lm:" + key, lemmy: key, title: p.name || "", author: pv.creator?.name || "", ups: pv.counts?.score || 0,
    comments: pv.counts?.comments || 0, created: p.published || null, url: p.ap_id || u, type, media };
}
const ytId = (u) => { try { const x = new URL(u), h = x.hostname.replace(/^(www|m)\./, ""); if (h === "youtu.be") return x.pathname.slice(1, 12); if (h === "youtube.com") return x.searchParams.get("v") || (x.pathname.match(/^\/(shorts|embed)\/([\w-]{11})/) || [])[2] || null; } catch {} return null; };
/** Transforme un post Reddit en contenu Nuit (image, gif, vidéo, galerie, youtube), ou null s'il ne se lit pas dans l'app. */
export function fromReddit(p, { nsfw = false } = {}) {
  if (!p || p.stickied || p.is_self || p.removed_by_category) return null;
  if (p.over_18 && !nsfw) return null;
  const prev = p.preview?.images?.[0], src = prev?.source;
  const poster = src?.url || null, w = src?.width || 0, h = src?.height || 0;
  let type = null, media = null;
  const rv = p.secure_media?.reddit_video || p.media?.reddit_video || p.preview?.reddit_video_preview;
  if (p.is_gallery && p.media_metadata) {
    const order = (p.gallery_data?.items || []).map((g) => g.media_id);
    const imgs = order.map((id) => p.media_metadata[id]).filter((m) => m?.s && (m.s.u || m.s.mp4 || m.s.gif)).slice(0, 20)
      .map((m) => ({ src: m.s.mp4 || m.s.u || m.s.gif, w: m.s.x, h: m.s.y, video: !!m.s.mp4 }));
    if (imgs.length) { type = "galerie"; media = { images: imgs }; }
  } else if (rv?.hls_url || rv?.fallback_url) {
    type = p.is_video ? "video" : "gif";
    media = { hls: rv.hls_url || null, mp4: rv.fallback_url || null, w: rv.width || w, h: rv.height || h, duration: rv.duration || 0, poster, gif: !p.is_video || !!rv.is_gif };
  } else if (prev?.variants?.mp4?.source?.url) {
    type = "gif"; media = { mp4: prev.variants.mp4.source.url, w, h, poster, gif: true };
  } else if (/\.gifv$/i.test(p.url || "")) {
    type = "gif"; media = { mp4: p.url.replace(/\.gifv$/i, ".mp4"), w, h, poster, gif: true };
  } else if (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(p.url || "") || p.post_hint === "image") {
    type = "image"; media = { src: p.url, w, h };
  } else if (ytId(p.url)) {
    type = "youtube"; media = { id: ytId(p.url), poster, w, h };
  }
  if (!type) return null;
  return { rid: p.name || p.id, sub: p.subreddit, title: p.title || "", author: p.author || "", ups: p.ups || 0, comments: p.num_comments || 0,
    created: p.created_utc ? new Date(p.created_utc * 1000).toISOString() : null, url: `https://www.reddit.com${p.permalink || ""}`, type, media };
}

// ---------- démo (sans accès à Reddit) ----------
const DEMO_COLORS = ["#F19490", "#8FD3C8", "#F4C95D", "#B39DDB", "#7EC8E3", "#F28DB2"];
const DEMO_JOKES = ["Moi à 2 h du matin : « encore une vidéo »", "Quand le code marche du premier coup", "Le chat qui juge tes choix de vie", "Lundi matin, version réaliste",
  "Personne : … Absolument personne : … Moi :", "Quand tu ouvres le frigo pour la 6e fois", "POV : tu as dit « juste 5 minutes »", "Le Wi-Fi quand tu en as vraiment besoin"];
function demoSvg(n, title) {
  const c = DEMO_COLORS[n % DEMO_COLORS.length];
  const lines = title.match(/.{1,22}(\s|$)/g) || [title];
  const txt = lines.map((l, k) => `<text x="50%" y="${46 + k * 9}%" text-anchor="middle" font-family="Impact,Arial Black,sans-serif" font-size="34" fill="#fff" stroke="#000" stroke-width="2">${l.trim().replace(/[<&>]/g, "")}</text>`).join("");
  return "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="540" height="${n % 2 ? 540 : 720}"><rect width="100%" height="100%" fill="${c}"/><circle cx="50%" cy="22%" r="60" fill="#0B0A0F" opacity=".18"/>${txt}</svg>`);
}
function demoPosts() {
  return DEMO_JOKES.map((t, n) => ({ rid: "demo_" + crypto.randomUUID().slice(0, 8), sub: DEFAULT_SUBS[n % 4], title: t, author: "exemple", ups: 1000 + n * 137, comments: 12 + n,
    created: new Date().toISOString(), url: "https://www.reddit.com/", type: "image", media: { src: demoSvg(n, t), w: 540, h: n % 2 ? 540 : 720 }, demo: true }));
}

// ---------- contexte Nuit d'un compte ----------
/** Crée le module Nuit d'un compte : son stockage et ses routes. `ctxOf()` rend le contexte du compte en cours. */
export function nuitRoutes({ ctxOf, httpErr, log = console.log }) {
  const N = () => { const c = ctxOf(); return (c.nuit ||= { store: new NuitStore(c.dir), keys: new Map(), fetching: null, emergency: null, lastTick: 0 }); };
  const S = () => N().store.state;
  const save = () => N().store.save();

  // Clé de déverrouillage (en mémoire seulement) : expire après 10 minutes sans activité.
  const unlocked = (body, headers) => {
    const n = N(), k = headers?.["x-nuit-key"], exp = k && n.keys.get(k);
    if (!exp || exp < Date.now()) { if (k) n.keys.delete(k); return false; }
    n.keys.set(k, Date.now() + IDLE_LOCK_MIN * 60e3);
    return true;
  };
  const need = (h) => { if (!S().pin) throw httpErr(409, "Choisis d’abord un code."); if (!unlocked(null, h)) throw httpErr(401, "Nuit est verrouillé."); };
  const needTime = (h) => { need(h); if (budget(S()).locked) throw Object.assign(httpErr(423, "Temps du jour écoulé."), { extra: { budget: budget(S()) } }); };

  async function refill(force = false, gap = FETCH_GAP) {
    const n = N(), st = S();
    if (n.fetching) return n.fetching;
    if (!force && st.lastFetch && Date.now() - Date.parse(st.lastFetch) < gap) return;
    return (n.fetching = (async () => {
      const known = new Set(st.items.map((i) => i.rid));
      let added = 0, errors = [];
      for (const sub of st.prefs.subs) {
        try {
          for (const p of await fetchSub(ctxOf(), sub)) {
            const it = fromReddit(p, st.prefs);
            if (it && !known.has(it.rid)) { addItem(st, it); known.add(it.rid); added++; }
          }
        } catch (e) { errors.push(String(e.message || e)); }
      }
      for (const key of st.prefs.lemmy) {
        try {
          for (const pv of await fetchLemmy(key)) {
            const it = fromLemmy(pv, key, st.prefs);
            if (it && !known.has(it.rid)) { addItem(st, it); known.add(it.rid); added++; }
          }
        } catch (e) { errors.push(String(e.message || e)); }
      }
      for (const ch of st.prefs.yt) {
        try {
          for (const v of (await fetchChannel(ch.id, "shorts")).items.slice(0, 15)) {
            const it = fromShort(ch, v);
            if (!known.has(it.rid)) { addItem(st, it); known.add(it.rid); added++; }
          }
        } catch (e) { errors.push(`${ch.name} : ${e.message || e}`); }
      }
      st.lastFetch = new Date().toISOString();
      st.lastError = errors.length ? { at: st.lastFetch, message: [...new Set(errors)].slice(0, 3).join(" · ") } : null;
      // Reddit injoignable et rien à montrer : contenus d'exemple pour que l'interface reste testable.
      if (!added && errors.length === st.prefs.subs.length + st.prefs.yt.length + st.prefs.lemmy.length && !st.items.some((i) => i.status === "new")) demoPosts().forEach((p) => addItem(st, p));
      // Du vrai contenu est arrivé : les exemples pas encore servis s'en vont.
      if (added) st.items = st.items.filter((i) => !(i.demo && i.status === "new"));
      prune(st);
      log(`Nuit : ${added} contenus ajoutés${errors.length ? ` (${errors.length} source(s) en échec)` : ""}.`);
      save();
    })().finally(() => { n.fetching = null; }));
  }
  const addItem = (st, it) => st.items.push({ id: crypto.randomUUID(), ...it, theme: it.theme || it.sub, source: "u/" + it.author, foundAt: new Date().toISOString(),
    status: "new", shownAt: null, seenAt: null, liked: false, likedAt: null, tossed: false, tossedAt: null });
  function prune(st) {
    const old = Date.now() - 14 * 86400e3, stale = Date.now() - MAX_AGE;
    st.items = st.items.filter((i) => i.liked || (i.status === "new" ? i.demo || Date.parse(i.foundAt) > stale : Date.parse(i.shownAt || i.foundAt) > old));
    if (st.items.length > KEEP_ITEMS) { const keep = st.items.filter((i) => i.liked), rest = st.items.filter((i) => !i.liked); st.items = [...keep, ...rest.slice(-(KEEP_ITEMS - keep.length))]; }
    const since = dayKey(Date.now() - 120 * 86400e3, st.prefs.tz); // 4 mois d'historique de temps
    for (const k of Object.keys(st.days)) if (k < since) delete st.days[k];
  }
  function nextPage() {
    const st = S();
    const feeds = (st.themes = feedThemes(st));
    for (const s of feeds) st.weights.theme[s] ??= 1; // un subreddit ou une chaîne ajoutés partent à égalité
    const pool = st.items.filter((i) => i.status === "new" && feeds.includes(i.theme));
    const recent = st.items.filter((i) => i.shownAt).sort((a, b) => b.shownAt.localeCompare(a.shownAt)).slice(0, 10);
    const page = pickDiverse(st, pool, PAGE, recent);
    const now = new Date().toISOString();
    page.forEach((i) => { i.status = "shown"; i.shownAt = now; });
    // Réserve basse ou fil vide : on recharge sans attendre les 10 min (le client revient voir tout seul).
    if (pool.length - page.length < LOW_WATER) refill(false, RETRY_GAP);
    save();
    return page;
  }
  const ready = () => { const st = S(); return st.items.filter((i) => i.status === "new" && !i.demo && feedThemes(st).includes(i.theme)).length; };
  /** Préchargement en arrière-plan (appelé par le serveur au démarrage puis toutes les 10 min) :
   *  la réserve est prête avant même que Nuit soit ouvert. Rien tant que Nuit n'a pas été configuré. */
  function warm() {
    const st = S();
    if (!st.pin) return;
    const age = st.lastFetch ? Date.now() - Date.parse(st.lastFetch) : Infinity;
    if (ready() < RESERVE || age > STALE) refill(false, st.lastError || !ready() ? RETRY_GAP : FETCH_GAP);
    else { const before = st.items.length; prune(st); if (st.items.length !== before) save(); }
  }
  const view = (i) => ({ id: i.id, sub: i.sub, from: i.channel ? "▶ " + i.sub : i.lemmy ? "c/" + i.sub : "r/" + i.sub, title: i.title, author: i.author, ups: i.ups, comments: i.comments, created: i.created, url: i.url, type: i.type, media: i.media, liked: i.liked, demo: !!i.demo });
  const state = () => {
    const st = S();
    return { configured: !!st.pin, budget: budget(st), prefs: { ...st.prefs, subs: [...st.prefs.subs], yt: [...st.prefs.yt], lemmy: [...st.prefs.lemmy] }, links: linksView(ctxOf()), limits: LIMIT_CHOICES, phrase: EMERGENCY_PHRASE, wait: EMERGENCY_WAIT,
      emergencyMin: EMERGENCY_MIN, idleMin: IDLE_LOCK_MIN, lastError: st.lastError, fetching: !!N().fetching, pending: st.items.filter((i) => i.status === "new").length };
  };
  const like = (it, on) => {
    if (it.liked === on) return;
    if (on && it.tossed) { it.tossed = false; it.tossedAt = null; learn(S(), it, +1, 1, ["theme", "type"]); }
    it.liked = on; it.likedAt = on ? new Date().toISOString() : null;
    learn(S(), it, on ? +1 : -1, 1, ["theme", "type"]);
  };
  const toss = (it, on) => {
    if (it.tossed === on) return;
    if (on && it.liked) like(it, false);
    it.tossed = on; it.tossedAt = on ? new Date().toISOString() : null;
    learn(S(), it, on ? -1 : +1, 1, ["theme", "type"]);
  };
  const mustGet = (id) => { const it = S().items.find((i) => i.id === id); if (!it) throw httpErr(404, "Contenu introuvable."); return it; };
  const cleanSubs = (list) => [...new Set((Array.isArray(list) ? list : []).map((s) => String(s).trim().replace(/^\/?r\//i, "")).filter((s) => /^\w{2,21}$/.test(s)))].slice(0, 40);

  function stats() {
    const st = S(), b = budget(st), out = [];
    for (let k = 13; k >= 0; k--) { const key = dayKey(Date.now() - k * 86400e3, st.prefs.tz), d = st.days[key]; out.push({ day: key, min: Math.round((d?.sec || 0) / 60), emerg: d?.emerg.length || 0 }); }
    const emerg = Object.entries(st.days).flatMap(([k, d]) => d.emerg.map((e) => ({ day: k, at: e.at, min: e.min }))).sort((a, b) => b.at.localeCompare(a.at));
    const month = Object.entries(st.days).filter(([k]) => k >= dayKey(Date.now() - 29 * 86400e3, st.prefs.tz));
    const subs = st.prefs.subs.map((s) => { const its = st.items.filter((i) => i.sub === s && i.shownAt); return { sub: s, weight: st.weights.theme[s] ?? 1, seen: its.length, liked: its.filter((i) => i.liked).length, tossed: its.filter((i) => i.tossed).length }; });
    for (const ch of st.prefs.yt) { const its = st.items.filter((i) => i.channel === ch.id && i.shownAt); subs.push({ sub: "▶ " + ch.name, weight: st.weights.theme["yt:" + ch.id] ?? 1, seen: its.length, liked: its.filter((i) => i.liked).length, tossed: its.filter((i) => i.tossed).length, yt: true }); }
    for (const key of st.prefs.lemmy) { const its = st.items.filter((i) => i.lemmy === key && i.shownAt); subs.push({ sub: "c/" + key, weight: st.weights.theme["lm:" + key] ?? 1, seen: its.length, liked: its.filter((i) => i.liked).length, tossed: its.filter((i) => i.tossed).length, yt: true }); }
    return { budget: b, days: out, emergencies: emerg.slice(0, 30), month: { min: Math.round(month.reduce((s, [, d]) => s + d.sec, 0) / 60), emerg: month.reduce((s, [, d]) => s + d.emerg.length, 0), overLimit: month.filter(([, d]) => d.emerg.length).length },
      subs, types: st.weights.type, totals: { seen: st.items.filter((i) => i.shownAt).length, liked: st.items.filter((i) => i.liked).length } };
  }

  const routes = [
    ["GET", /^\/api\/nuit\/state$/, () => state()],
    // Relais d'images (Reddit, Imgur) : si le navigateur n'arrive pas à les charger en direct, le serveur les récupère.
    // Seulement ces hôtes et seulement des images, pour ne pas servir de relais ouvert.
    ["GET", /^\/api\/nuit\/img$/, async (m, body, h, url) => {
      let u; try { u = new URL(url.searchParams.get("u") || ""); } catch { throw httpErr(400, "Adresse invalide."); }
      if (u.protocol !== "https:" || !/(^|\.)(redd\.it|redditmedia\.com|imgur\.com|ytimg\.com)$/.test(u.hostname)) throw httpErr(403, "Hôte non autorisé.");
      const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (Mora)", accept: "image/avif,image/webp,image/*;q=0.8" }, signal: AbortSignal.timeout(15e3) });
      const type = r.headers.get("content-type") || "";
      if (!r.ok || !/^image\//.test(type)) throw httpErr(502, `Image indisponible (${r.status}).`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 15e6) throw httpErr(413, "Image trop lourde.");
      return { [Symbol.for("mora.raw")]: true, type, body: buf, cache: "private, max-age=86400" };
    }],
    ["POST", /^\/api\/nuit\/setup$/, (m, body) => {
      const st = S();
      if (st.pin) throw httpErr(409, "Un code existe déjà.");
      if (!validPin(body.pin)) throw httpErr(400, "Le code doit faire 4 à 8 chiffres.");
      const salt = crypto.randomBytes(16).toString("hex");
      st.pin = { salt, hash: hashPin(body.pin, salt) };
      if (LIMIT_CHOICES.includes(+body.limitMin)) st.prefs.limitMin = +body.limitMin;
      if (body.tz) st.prefs.tz = String(body.tz).slice(0, 60);
      save(); refill(true);
      const key = crypto.randomBytes(18).toString("hex"); N().keys.set(key, Date.now() + IDLE_LOCK_MIN * 60e3);
      return { key, ...state() };
    }],
    ["POST", /^\/api\/nuit\/unlock$/, (m, body) => {
      const st = S(), f = st.pinFails;
      if (f.until > Date.now()) throw httpErr(429, `Trop d’essais. Réessaie dans ${Math.ceil((f.until - Date.now()) / 60e3)} min.`);
      if (!pinOk(st, body.pin)) {
        f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60e3; f.n = 0; } save();
        throw httpErr(403, "Code incorrect.");
      }
      f.n = 0; f.until = 0;
      if (body.tz) st.prefs.tz = String(body.tz).slice(0, 60);
      save(); refill();
      const key = crypto.randomBytes(18).toString("hex"); N().keys.set(key, Date.now() + IDLE_LOCK_MIN * 60e3);
      return { key, ...state() };
    }],
    ["POST", /^\/api\/nuit\/lock$/, (m, body, h) => { N().keys.delete(h?.["x-nuit-key"]); return { ok: true }; }],
    ["GET", /^\/api\/nuit\/feed$/, (m, body, h) => { needTime(h); return { items: nextPage().map(view), ...state() }; }],
    // Temps passé : le client envoie un battement toutes les ~15 s quand Nuit est à l'écran.
    // Le serveur ne compte jamais plus que le temps réellement écoulé depuis le battement précédent (deux onglets ne comptent pas double).
    ["POST", /^\/api\/nuit\/tick$/, (m, body, h) => {
      need(h);
      const n = N(), st = S(), now = Date.now();
      const since = n.lastTick ? (now - n.lastTick) / 1000 : 30;
      const add = Math.max(0, Math.min(Number(body.sec) || 0, 30, since + 2));
      n.lastTick = now;
      const b0 = budget(st, now);
      day(st, b0.today).sec += Math.round(add);
      save();
      return { budget: budget(st, now) };
    }],
    ["POST", /^\/api\/nuit\/seen$/, (m, body, h) => {
      need(h);
      const now = new Date().toISOString();
      for (const id of (Array.isArray(body.ids) ? body.ids : []).slice(0, 50)) { const it = S().items.find((i) => i.id === id); if (it && !it.seenAt) it.seenAt = now; }
      save(); return { ok: true };
    }],
    ["POST", /^\/api\/nuit\/items\/([\w-]+)\/like$/, (m, body, h) => { needTime(h); const it = mustGet(m[1]); like(it, body.on !== false); save(); return view(it); }],
    ["POST", /^\/api\/nuit\/items\/([\w-]+)\/toss$/, (m, body, h) => { need(h); const it = mustGet(m[1]); toss(it, body.on !== false); save(); return { ok: true }; }],
    ["GET", /^\/api\/nuit\/liked$/, (m, body, h) => { needTime(h); return S().items.filter((i) => i.liked).sort((a, b) => (b.likedAt || "").localeCompare(a.likedAt || "")).map(view); }],
    ["GET", /^\/api\/nuit\/stats$/, (m, body, h) => { need(h); return stats(); }],
    ["POST", /^\/api\/nuit\/refresh$/, (m, body, h) => { needTime(h); refill(true); return state(); }],
    ["PATCH", /^\/api\/nuit\/prefs$/, async (m, body, h) => {
      need(h);
      const st = S(), p = st.prefs, b = budget(st);
      if (body.subs !== undefined) {
        const subs = cleanSubs(body.subs);
        if (!subs.length && !p.yt.length && !p.lemmy.length) throw httpErr(400, "Garde au moins une source.");
        const added = subs.filter((s) => !p.subs.includes(s));
        p.subs = subs; st.themes = feedThemes(st);
        if (added.length) refill(true);
      }
      // Baisser la limite : tout de suite. La relever : seulement à partir de demain.
      if (body.limitMin !== undefined) {
        const v = +body.limitMin;
        if (!LIMIT_CHOICES.includes(v)) throw httpErr(400, "Limite inconnue.");
        if (v <= p.limitMin) { p.limitMin = v; p.nextLimit = null; }
        else p.nextLimit = { min: v, from: dayKey(Date.now() + 86400e3, p.tz) };
      }
      if (body.lemmy !== undefined) {
        const list = [...new Set((Array.isArray(body.lemmy) ? body.lemmy : []).map((k) => { const c = lemmyParts(k); return c && `${c.name}@${c.host}`; }).filter(Boolean))].slice(0, 30);
        const added = list.filter((k) => !p.lemmy.includes(k));
        for (const k of added) { try { await fetchLemmy(k); } catch (e) { throw httpErr(400, e.message); } }
        p.lemmy = list; st.themes = feedThemes(st);
        if (added.length) refill(true);
      }
      if (body.nsfw !== undefined) p.nsfw = !!body.nsfw;
      if (body.sound !== undefined) p.sound = !!body.sound;
      if (body.tz) p.tz = String(body.tz).slice(0, 60);
      save(); return state();
    }],
    ["POST", /^\/api\/nuit\/pin$/, (m, body, h) => {
      need(h);
      const st = S();
      if (!pinOk(st, body.old)) throw httpErr(403, "Ancien code incorrect.");
      if (!validPin(body.pin)) throw httpErr(400, "Le code doit faire 4 à 8 chiffres.");
      const salt = crypto.randomBytes(16).toString("hex");
      st.pin = { salt, hash: hashPin(body.pin, salt) }; save();
      return { ok: true };
    }],
    // Connexion Reddit (partagée avec Mora, voir lib/links.js) : testée avant d'être gardée. { reddit: null } la retire.
    ["PATCH", /^\/api\/nuit\/links$/, async (m, body, h) => {
      need(h);
      try { await setReddit(ctxOf(), body.reddit === null ? null : body.reddit); } catch (e) { throw httpErr(400, e.message); }
      if (body.reddit) { S().lastError = null; save(); refill(true); }
      return state();
    }],
    ["POST", /^\/api\/nuit\/channels$/, async (m, body, h) => {
      need(h);
      const st = S();
      if (st.prefs.yt.length >= 30) throw httpErr(400, "30 chaînes au plus.");
      let ch; try { ch = await resolveChannel(body.input, "shorts"); } catch (e) { throw httpErr(400, e.message); }
      if (st.prefs.yt.some((c) => c.id === ch.id)) throw httpErr(409, `${ch.name} est déjà dans ta liste.`);
      st.prefs.yt.push(ch); st.themes = feedThemes(st);
      save(); refill(true);
      return { ...state(), added: ch };
    }],
    ["DELETE", /^\/api\/nuit\/channels\/(UC[\w-]{22})$/, (m, body, h) => {
      need(h);
      const st = S(); st.prefs.yt = st.prefs.yt.filter((c) => c.id !== m[1]); st.themes = feedThemes(st); save();
      return state();
    }],
    // Procédure d'urgence : on la démarre, on attend 60 s, on recopie la phrase. 10 min de plus, 2 fois par jour au plus, tout est noté.
    ["POST", /^\/api\/nuit\/emergency\/start$/, (m, body, h) => {
      need(h);
      const b = budget(S());
      if (!b.locked) throw httpErr(400, "Il te reste du temps aujourd’hui.");
      if (!b.emergenciesLeft) throw httpErr(403, "Plus d’urgence possible aujourd’hui. Reprise à 4 h.");
      N().emergency = { started: Date.now() };
      return { wait: EMERGENCY_WAIT, phrase: EMERGENCY_PHRASE };
    }],
    ["POST", /^\/api\/nuit\/emergency\/confirm$/, (m, body, h) => {
      need(h);
      const n = N(), st = S(), b = budget(st);
      if (!n.emergency) throw httpErr(400, "Démarre d’abord la procédure.");
      if (Date.now() - n.emergency.started < EMERGENCY_WAIT * 1000 - 500) throw httpErr(425, "Attends la fin du compte à rebours.");
      const norm = (s) => String(s || "").normalize("NFC").replace(/[’`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
      if (norm(body.phrase) !== norm(EMERGENCY_PHRASE)) throw httpErr(400, "La phrase ne correspond pas.");
      if (!b.emergenciesLeft) throw httpErr(403, "Plus d’urgence possible aujourd’hui.");
      n.emergency = null;
      day(st, b.today).emerg.push({ at: new Date().toISOString(), min: EMERGENCY_MIN });
      save(); log(`Nuit : procédure d'urgence utilisée (+${EMERGENCY_MIN} min).`);
      return state();
    }],
  ];
  routes.warm = warm;
  return routes;
}

export const flushNuit = (ctx) => ctx?.nuit?.store.flush();
