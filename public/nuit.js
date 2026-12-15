// Mora Nuit — interface. Ne parle qu'aux routes /api/nuit (rien de partagé avec le fil Mora).
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "Europe/Paris"; } })();
const KEY = "mora-nuit-key";
const getKey = () => { try { return sessionStorage.getItem(KEY) || ""; } catch { return ""; } };
const setKey = (k) => { try { k ? sessionStorage.setItem(KEY, k) : sessionStorage.removeItem(KEY); } catch {} };

const HEART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7.5-4.6-9.3-9.2C1.4 8.4 3.6 5 7 5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 3.4 0 5.6 3.4 4.3 6.8C19.5 16.4 12 21 12 21z"/></svg>';
const NOPE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 15.5c1-1 2.1-1.5 3.5-1.5s2.5.5 3.5 1.5M9 9.5h.01M15 9.5h.01"/></svg>';
const OUT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
const SOUND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
const SOUND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';

const st = { info: null, items: [], loading: false, end: false, sound: false, active: null, lastTick: Date.now(), remaining: 0, ticking: null };

class Locked extends Error {}
class OutOfTime extends Error {}
async function api(path, opts = {}) {
  const res = await fetch("/api/nuit" + path, {
    method: opts.method || "GET",
    headers: { ...(opts.body ? { "content-type": "application/json" } : {}), "x-nuit-key": getKey() },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.auth) { location.replace("/login"); throw new Error("Connecte-toi."); }
  if (res.status === 401) { setKey(""); showGate(); throw new Locked(data.error); }
  if (res.status === 423) { showLock(); throw new OutOfTime(data.error); }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 2000); }
const quiet = (e) => { if (!(e instanceof Locked || e instanceof OutOfTime)) toast(e.message); };

// ---------- écrans ----------
function only(id) {
  for (const s of ["gate", "lock"]) $("#" + s).hidden = s !== id;
  const inFeed = id === "feed";
  $("#feed").hidden = !inFeed; $("#bar").hidden = !inFeed;
  if (!inFeed) { $("#sheet").hidden = true; pauseAll(); $("#prolong").hidden = true; }
}
function showGate() {
  only("gate");
  const setup = !st.info?.configured;
  $("#gateSub").textContent = setup ? "Le fil à part, pour les mèmes et les vidéos courtes. Choisis un code et ton temps par jour : c’est ton frein à toi." : "Entre ton code.";
  $("#pin2").hidden = !setup; $("#limitRow").hidden = !setup;
  $("#gateBtn").textContent = setup ? "Créer et entrer" : "Entrer";
  if (setup) $("#limitSel").innerHTML = st.info.limits.map((m) => `<option value="${m}" ${m === 30 ? "selected" : ""}>${m} min</option>`).join("");
  $("#gateErr").textContent = ""; $("#pin").value = ""; $("#pin2").value = "";
  setTimeout(() => $("#pin").focus(), 50);
}
$("#gateForm").onsubmit = async (e) => {
  e.preventDefault();
  const pin = $("#pin").value.trim();
  const setup = !st.info?.configured;
  if (setup && pin !== $("#pin2").value.trim()) return ($("#gateErr").textContent = "Les deux codes ne sont pas identiques.");
  try {
    const out = await api(setup ? "/setup" : "/unlock", { method: "POST", body: { pin, tz: TZ, limitMin: setup ? +$("#limitSel").value : undefined } });
    setKey(out.key); st.info = out;
    enter();
  } catch (err) { $("#gateErr").textContent = err.message; $("#pin").value = ""; }
};

function fmtLeft(sec) { const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${m}:${String(s).padStart(2, "0")}`; }
const hourOf = (iso) => { if (!iso) return "4 h"; const d = new Date(Math.round(Date.parse(iso) / 60e3) * 60e3), m = d.getMinutes(); return `${d.getHours()} h${m ? " " + String(m).padStart(2, "0") : ""}`; };
function paintClock() {
  const b = st.info?.budget; if (!b) return;
  const el = $("#clock");
  el.textContent = fmtLeft(st.remaining);
  el.classList.toggle("low", st.remaining < 180 && !b.prolonged);
  el.classList.toggle("over", b.prolonged);
  $("#prolong").hidden = !b.prolonged || $("#feed").hidden;
}

function showLock() {
  only("lock");
  const b = st.info?.budget || {};
  $("#lockSub").textContent = `Tes ${b.limitMin ?? ""} minutes du jour sont écoulées. Nuit rouvre à ${hourOf(b.resetAt)}.`;
  const box = $("#emerg");
  if (!b.emergenciesLeft) { box.innerHTML = `<p class="small">Plus de procédure d’urgence possible aujourd’hui (${b.emergencies || 0} utilisée${b.emergencies > 1 ? "s" : ""}).</p>`; return; }
  box.innerHTML = `<button class="btn ghost" id="emStart">Procédure d’urgence (+${st.info.emergencyMin} min)</button>
    <p class="small">Encore ${b.emergenciesLeft} possible${b.emergenciesLeft > 1 ? "s" : ""} aujourd’hui. Chaque urgence est notée dans tes stats.</p>`;
  $("#emStart").onclick = startEmergency;
}
async function startEmergency() {
  let out; try { out = await api("/emergency/start", { method: "POST" }); } catch (e) { return quiet(e); }
  const box = $("#emerg");
  box.innerHTML = `<p class="small">Recopie cette phrase, puis attends la fin du compte à rebours.</p>
    <div class="phrase">${esc(out.phrase)}</div>
    <textarea id="emPhrase" rows="2" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Recopie la phrase"></textarea>
    <div class="count" id="emCount">${out.wait}</div>
    <button class="btn" id="emOk" disabled>Prolonger</button>`;
  $("#emPhrase").addEventListener("paste", (e) => e.preventDefault()); // la recopier, pas la coller
  let left = out.wait;
  const t = setInterval(() => { left--; $("#emCount").textContent = Math.max(0, left); if (left <= 0) { clearInterval(t); $("#emOk").disabled = false; $("#emCount").textContent = "0"; } }, 1000);
  $("#emOk").onclick = async () => {
    try { st.info = await api("/emergency/confirm", { method: "POST", body: { phrase: $("#emPhrase").value } }); clearInterval(t); toast(`+${st.info.emergencyMin} min, noté dans tes stats.`); enter(); }
    catch (e) { quiet(e); }
  };
}

// ---------- fil ----------
async function enter() {
  st.remaining = st.info.budget.remaining; st.sound = !!st.info.prefs.sound;
  if (st.info.budget.locked) return showLock();
  only("feed"); paintClock();
  if (!st.items.length) await loadMore();
  startTicking();
}
async function loadMore() {
  if (st.loading) return; st.loading = true;
  try {
    const out = await api("/feed");
    st.info = { ...st.info, ...out };
    const fresh = out.items.filter((i) => !st.items.some((x) => x.id === i.id));
    st.items.push(...fresh);
    appendSlides($("#feed"), fresh);
    if (!fresh.length) endCard(out);
  } catch (e) { quiet(e); }
  finally { st.loading = false; }
}
function endCard(out) {
  const feed = $("#feed");
  feed.querySelector(".endcard")?.remove();
  const d = document.createElement("div"); d.className = "endcard";
  d.innerHTML = `<div><p>${out.fetching ? "Je vais chercher des nouveautés sur Reddit…" : "Plus rien de neuf pour l’instant. Je réessaie tout seul."}</p>
    ${out.lastError ? `<p class="small">${esc(out.lastError.message)}</p>` : ""}<p><button class="btn ghost" id="again">Réessayer maintenant</button></p></div>`;
  feed.append(d);
  // Recherche en cours : on revient voir dans 4 s. Sinon, le serveur relance de lui-même : on repasse toutes les 30 s, sans clic.
  const later = (ms) => setTimeout(() => { if (!d.isConnected) return; if ($("#feed").hidden || document.hidden) return later(10e3); d.remove(); loadMore(); }, ms);
  later(out.fetching ? 4000 : 30e3);
  $("#again", d).onclick = async () => { d.remove(); try { await api("/refresh", { method: "POST" }); } catch (e) { return quiet(e); } setTimeout(loadMore, 4000); };
}

const posterOf = (i) => i.media.poster || i.media.src || (i.media.images?.find((x) => !x.video)?.src) || (i.type === "youtube" ? `https://i.ytimg.com/vi/${i.media.id}/hqdefault.jpg` : "");
const typeLabel = { image: "image", gif: "gif", video: "vidéo", galerie: "galerie", youtube: "youtube" };
const fmtN = (n) => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(".", ",") + " k" : String(n);
function slideHtml(i) {
  const m = i.media, poster = posterOf(i);
  let inner = "";
  if (i.type === "image") inner = `<img src="${esc(m.src)}" alt="${esc(i.title)}" referrerpolicy="no-referrer" loading="lazy" decoding="async">`;
  else if (i.type === "gif" || i.type === "video") inner = `<video playsinline loop ${i.type === "gif" ? "muted" : ""} preload="none" poster="${esc(poster)}" referrerpolicy="no-referrer"></video>`;
  else if (i.type === "galerie") inner = `<div class="gal">${m.images.map((g) => `<div>${g.video ? `<video playsinline loop muted preload="none" src="${esc(g.src)}"></video>` : `<img src="${esc(g.src)}" alt="" referrerpolicy="no-referrer" loading="lazy">`}</div>`).join("")}</div>
    ${m.images.length > 1 ? `<div class="galdots">${m.images.map((_, k) => `<i class="${k ? "" : "on"}"></i>`).join("")}</div>` : ""}`;
  else if (i.type === "youtube") inner = `<img src="${esc(poster)}" alt="${esc(i.title)}" referrerpolicy="no-referrer" loading="lazy"><button class="play" aria-label="Lire">${PLAY}</button>`;
  const vid = i.type === "video" || i.type === "youtube";
  return `<div class="bgblur" style="background-image:url('${esc(poster).replace(/'/g, "%27")}')"></div>
    <div class="media ${i.type === "youtube" && m.w > m.h ? "yt-wide" : ""}">${inner}</div>
    <span class="tossnote">masqué · le fil en tiendra compte</span>
    <div class="info"><div class="meta">${esc(i.from || "r/" + i.sub)} <span>· ${typeLabel[i.type]}${i.ups ? ` · ↑ ${fmtN(i.ups)}` : ""}${i.demo ? " · exemple" : ""}</span></div><h3>${esc(i.title)}</h3></div>
    <div class="acts">
      <button class="act like ${i.liked ? "on" : ""}" aria-label="J’aime" aria-pressed="${i.liked}">${HEART}</button>
      ${vid ? `<button class="act snd" aria-label="Son">${st.sound ? SOUND_ON : SOUND_OFF}</button>` : ""}
      <button class="act nope" aria-label="Pas pour moi" title="Pas pour moi">${NOPE}</button>
      <a class="act" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer" aria-label="Ouvrir sur Reddit" title="Ouvrir sur Reddit">${OUT}</a>
    </div>`;
}
const io = new IntersectionObserver((ents) => {
  for (const e of ents) {
    const el = e.target;
    if (e.isIntersecting && e.intersectionRatio >= 0.6) activate(el);
    else if (el === st.active && e.intersectionRatio < 0.4) deactivate(el);
  }
}, { threshold: [0, 0.4, 0.6, 1] });
function appendSlides(feed, items) {
  for (const i of items) {
    const el = document.createElement("section");
    el.className = "slide"; el.dataset.id = i.id; el._item = i;
    el.innerHTML = slideHtml(i);
    wire(el, i);
    feed.append(el); io.observe(el);
  }
}
function wire(el, i) {
  const likeBtn = $(".like", el);
  const setLike = async (on) => {
    i.liked = on; likeBtn.classList.toggle("on", on); likeBtn.setAttribute("aria-pressed", on);
    if (on && el.classList.contains("tossed")) el.classList.remove("tossed");
    try { await api(`/items/${i.id}/like`, { method: "POST", body: { on } }); } catch (e) { quiet(e); }
  };
  likeBtn.onclick = () => setLike(!i.liked);
  $(".nope", el).onclick = async () => {
    const on = !el.classList.contains("tossed");
    el.classList.toggle("tossed", on);
    if (on && i.liked) { i.liked = false; likeBtn.classList.remove("on"); }
    try { await api(`/items/${i.id}/toss`, { method: "POST", body: { on } }); } catch (e) { return quiet(e); }
    if (on) { pause(el); setTimeout(() => el.nextElementSibling?.scrollIntoView({ behavior: "smooth" }), 450); }
  };
  const snd = $(".snd", el);
  if (snd) snd.onclick = () => setSound(!st.sound);
  // double-tape : j'aime ; simple tape sur une vidéo : pause / lecture
  let last = 0;
  $(".media", el).addEventListener("click", (ev) => {
    const now = Date.now();
    if (now - last < 300) { last = 0; if (!i.liked) setLike(true); popHeart(el, ev); return; }
    last = now;
    setTimeout(() => {
      if (last !== now) return;
      if (i.type === "youtube") return startYoutube(el, i);
      const v = $(".media > video", el); if (!v) return;
      if (i.type === "video" && !st.sound && v.muted) { setSound(true); return; }
      v.paused ? v.play().catch(() => {}) : v.pause();
    }, 280);
  });
  const gal = $(".gal", el);
  if (gal) gal.addEventListener("scroll", () => { const k = Math.round(gal.scrollLeft / gal.clientWidth); el.querySelectorAll(".galdots i").forEach((d, n) => d.classList.toggle("on", n === k)); }, { passive: true });
}
function popHeart(el, ev) {
  const r = el.getBoundingClientRect(), h = document.createElement("div");
  h.className = "heartpop"; h.innerHTML = HEART.replace('fill="none"', 'fill="currentColor"');
  h.style.left = ev.clientX - r.left - 55 + "px"; h.style.top = ev.clientY - r.top - 55 + "px";
  el.append(h); setTimeout(() => h.remove(), 800);
}
function setSound(on) {
  st.sound = on;
  document.querySelectorAll(".snd").forEach((b) => (b.innerHTML = on ? SOUND_ON : SOUND_OFF));
  if (st.active) { const v = $(".media > video", st.active); if (v && st.active._item.type === "video") v.muted = !on; }
  api("/prefs", { method: "PATCH", body: { sound: on } }).catch(() => {});
}

// Lecture : seule la diapo à l'écran joue ; on prépare la suivante ; on libère celles qui sont loin.
function attachVideo(el, i) {
  const v = $(".media > video", el); if (!v || v._ready) return v;
  v._ready = true;
  const m = i.media;
  if (i.type === "video" && m.hls) {
    if (v.canPlayType("application/vnd.apple.mpegurl")) v.src = m.hls;
    else if (window.Hls?.isSupported()) {
      const h = new Hls({ maxBufferLength: 15, capLevelToPlayerSize: true });
      h.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) { h.destroy(); v._hls = null; if (m.mp4) { v.src = m.mp4; v.play().catch(() => {}); } } });
      h.loadSource(m.hls); h.attachMedia(v); v._hls = h;
    } else v.src = m.mp4;
  } else v.src = m.mp4 || "";
  return v;
}
function activate(el) {
  if (st.active === el) return;
  if (st.active) deactivate(st.active);
  st.active = el; el._since = Date.now();
  const i = el._item;
  if (i.type === "video" || i.type === "gif") {
    const v = attachVideo(el, i);
    if (v) { v.muted = i.type === "gif" || !st.sound; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); }
  }
  el.querySelectorAll(".gal video").forEach((v) => v.play().catch(() => {}));
  if (i.type === "youtube" && i.media.short) startYoutube(el, i); // Shorts : lecture directe, comme les vidéos Reddit
  const next = el.nextElementSibling; if (next?._item && ["video", "gif"].includes(next._item.type)) { const v = attachVideo(next, next._item); if (v) v.preload = "auto"; }
  // Recharge quand il ne reste que 3 contenus devant.
  const idx = st.items.findIndex((x) => x.id === i.id);
  if (el.parentElement?.id === "feed" && idx >= st.items.length - 3) loadMore();
  release(el);
}
function deactivate(el) {
  pause(el);
  if (el._since && Date.now() - el._since > 1000) markSeen(el._item.id);
  if (st.active === el) st.active = null;
}
function pause(el) {
  el.querySelectorAll("video").forEach((v) => v.pause());
  const f = $("iframe", el); if (f) { const i = el._item; f.remove(); $(".media", el).innerHTML = `<img src="${esc(posterOf(i))}" alt="" referrerpolicy="no-referrer"><button class="play" aria-label="Lire">${PLAY}</button>`; }
}
const pauseAll = () => document.querySelectorAll(".slide").forEach(pause);
function release(cur) {
  const all = [...document.querySelectorAll("#feed .slide")], k = all.indexOf(cur);
  all.forEach((el, n) => {
    if (Math.abs(n - k) <= 3) return;
    const v = $(".media > video", el);
    if (v?._ready) { v._hls?.destroy(); v._hls = null; v.removeAttribute("src"); v.load(); v._ready = false; }
  });
}
function startYoutube(el, i) {
  const id = encodeURIComponent(i.media.id);
  $(".media", el).innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&loop=1&playlist=${id}&mute=${st.sound ? 0 : 1}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen title="${esc(i.title)}"></iframe>`;
}
let seenBuf = [], seenT;
function markSeen(id) {
  seenBuf.push(id); clearTimeout(seenT);
  seenT = setTimeout(() => { const ids = seenBuf; seenBuf = []; api("/seen", { method: "POST", body: { ids } }).catch(() => {}); }, 1500);
}

// Image qui ne se charge pas : on essaie par le serveur (relais), puis l'aperçu, puis une carte avec le titre.
const RELAY = /^https:\/\/([\w-]+\.)*(redd\.it|redditmedia\.com|imgur\.com|ytimg\.com)\//;
document.addEventListener("error", (e) => {
  const img = e.target; if (img.tagName !== "IMG" || !img.closest(".slide, .grid")) return;
  const slide = img.closest(".slide"), i = slide?._item, src = img.getAttribute("src") || "";
  const tried = (img._tried ||= new Set([src]));
  const next = [RELAY.test(src) && "/api/nuit/img?u=" + encodeURIComponent(src), i && posterOf(i)].find((x) => x && !tried.has(x));
  if (next) { tried.add(next); img.src = next; return; }
  if (slide) { img.replaceWith(Object.assign(document.createElement("div"), { className: "noimg", textContent: i?.title || "Image indisponible" })); }
}, true);

// ---------- temps ----------
// Un battement toutes les 15 s quand Nuit est à l'écran : c'est le serveur qui compte et qui coupe.
function startTicking() {
  if (st.ticking) return;
  st.lastTick = Date.now();
  st.ticking = setInterval(async () => {
    const vis = document.visibilityState === "visible" && $("#lock").hidden && $("#gate").hidden;
    const now = Date.now(), sec = (now - st.lastTick) / 1000;
    st.lastTick = now;
    if (!vis) return;
    st.remaining = Math.max(0, st.remaining - sec); paintClock();
    st.acc = (st.acc || 0) + sec;
    if (st.acc < 15 && st.remaining > 0) return;
    const add = st.acc; st.acc = 0;
    try {
      const out = await api("/tick", { method: "POST", body: { sec: add } });
      st.info.budget = out.budget; st.remaining = out.budget.remaining; paintClock();
      if (out.budget.locked) showLock();
    } catch (e) { quiet(e); }
  }, 1000);
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { st.lastTick = Date.now(); pauseAll(); if (st.active) deactivate(st.active); } else { st.lastTick = Date.now(); } });

// ---------- panneaux ----------
const SHEETS = { liked: "Mes j’aime", stats: "Stats Nuit", settings: "Réglages Nuit" };
document.querySelectorAll("[data-sheet]").forEach((b) => (b.onclick = () => openSheet(b.dataset.sheet)));
$("#sheetClose").onclick = () => { pauseAll(); if (st.active && !st.active.closest("#feed")) st.active = null; $("#sheet").hidden = true; $("#sheetBody").innerHTML = ""; };
$("#lockBtn").onclick = async () => { pauseAll(); try { await api("/lock", { method: "POST" }); } catch {} setKey(""); location.href = "/"; };
async function openSheet(name) {
  pauseAll(); if (st.active) deactivate(st.active);
  $("#sheetTitle").textContent = SHEETS[name];
  $("#sheet").hidden = false;
  const body = $("#sheetBody"); body.innerHTML = `<p class="small">Chargement…</p>`;
  try { await ({ liked: renderLiked, stats: renderStats, settings: renderSettings })[name](body); } catch (e) { quiet(e); body.innerHTML = `<p class="small">${esc(e.message)}</p>`; }
}
async function renderLiked(body) {
  const list = await api("/liked");
  if (!list.length) return (body.innerHTML = `<p class="small">Rien pour l’instant. Double-tape un contenu pour l’aimer.</p>`);
  body.innerHTML = `<p class="small">${list.length} contenu${list.length > 1 ? "s" : ""}. Touche-en un pour le revoir.</p><div class="grid">${list.map((i, k) => `<button data-k="${k}" style="background-image:url('${esc(posterOf(i)).replace(/'/g, "%27")}')"><span>${esc(i.from || "r/" + i.sub)}</span></button>`).join("")}</div>`;
  body.querySelectorAll(".grid button").forEach((b) => (b.onclick = () => {
    // Revoir : les j'aime deviennent un petit fil plein écran, à partir de celui touché.
    const items = list.slice(+b.dataset.k);
    body.innerHTML = ""; const f = document.createElement("div"); f.className = "feed"; f.style.height = "calc(100dvh - 70px)";
    body.append(f); appendSlides(f, items);
  }));
}
async function renderStats(body) {
  const s = await api("/stats"), b = s.budget;
  const max = Math.max(b.limitMin, ...s.days.map((d) => d.min), 1);
  const dayName = (k) => new Date(k + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "narrow" });
  body.innerHTML = `
    <div class="block"><h3>Aujourd’hui</h3><div class="big">${Math.round(b.used / 60)} <small>min sur ${b.limitMin}${b.emergencies ? ` + ${b.emergencies} urgence${b.emergencies > 1 ? "s" : ""}` : ""}</small></div>
      ${b.nextLimit ? `<p class="small">Nouvelle limite de ${b.nextLimit.min} min à partir du ${new Date(b.nextLimit.from + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}.</p>` : ""}</div>
    <div class="block"><h3>14 derniers jours</h3>
      <div class="bars">${s.days.map((d) => `<div title="${d.day} : ${d.min} min${d.emerg ? `, ${d.emerg} urgence(s)` : ""}">${d.emerg ? `<em>!${d.emerg > 1 ? d.emerg : ""}</em>` : ""}<b class="${d.min > b.limitMin ? "over" : ""}" style="height:${(d.min / max) * 100}%"></b><span>${dayName(d.day)}</span></div>`).join("")}</div>
      <p class="small">Barre corail : au-delà de ta limite. « ! » : procédure d’urgence ce jour-là.</p></div>
    <div class="block"><h3>30 derniers jours</h3><ul class="list">
      <li><span>Temps total</span><span>${s.month.min} min</span></li>
      <li><span>Procédures d’urgence</span><span>${s.month.emerg}</span></li>
      <li><span>Jours avec urgence</span><span>${s.month.overLimit}</span></li></ul></div>
    <div class="block"><h3>Historique des urgences</h3>${s.emergencies.length ? `<ul class="list">${s.emergencies.map((e) => `<li><span>${new Date(e.at).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span><span>+${e.min} min</span></li>`).join("")}</ul>` : `<p class="small">Aucune. Bien joué.</p>`}</div>
    <div class="block"><h3>Ce que Nuit a compris</h3><ul class="list">${s.subs.sort((a, b) => b.weight - a.weight).map((x) => `<li><span>${x.yt ? "" : "r/"}${esc(x.sub)}</span><span>${x.weight.toFixed(2)} · ♥ ${x.liked} · vus ${x.seen}</span></li>`).join("")}</ul>
      <p class="small">${s.totals.seen} vus, ${s.totals.liked} aimés. Ces goûts restent ici : ils ne touchent pas ton fil Mora.</p></div>`;
}
async function renderSettings(body) {
  const info = (st.info = { ...st.info, ...(await api("/state")) }), p = info.prefs;
  body.innerHTML = `
    <div class="block"><h3>Temps par jour</h3>
      <label>Limite <select id="sLimit">${info.limits.map((m) => `<option value="${m}" ${m === (p.nextLimit?.min ?? p.limitMin) ? "selected" : ""}>${m} min</option>`).join("")}</select></label>
      <p class="small">Baisser compte tout de suite. Relever ne compte qu’à partir de demain. La journée repart à 4 h.${p.nextLimit ? ` En attente : ${p.nextLimit.min} min dès demain.` : ""}</p></div>
    <div class="block"><h3>Subreddits</h3><div class="chips" id="sSubs">${p.subs.map((s) => `<span class="chip">r/${esc(s)}<button data-s="${esc(s)}" aria-label="Retirer r/${esc(s)}">✕</button></span>`).join("")}</div>
      <form class="row" id="sAdd"><input id="sSub" placeholder="ajouter, ex. ProgrammerHumor" autocomplete="off"><button class="btn" type="submit">Ajouter</button></form>
      ${info.lastError ? `<p class="small">Dernier souci : ${esc(info.lastError.message)}</p>` : ""}</div>
    <div class="block"><h3>Lemmy (sans clé)</h3><div class="chips" id="sLm">${p.lemmy.map((k) => `<span class="chip">c/${esc(k)}<button data-k="${esc(k)}" aria-label="Retirer ${esc(k)}">✕</button></span>`).join("") || `<span class="small">Aucune communauté.</span>`}</div>
      <form class="row" id="sLmAdd"><input id="sLmIn" placeholder="communauté@instance, ex. memes@lemmy.world" autocomplete="off"><button class="btn" type="submit">Ajouter</button></form>
      <p class="small">Lemmy est un réseau ouvert qui ressemble à Reddit, sans blocage ni clé.</p></div>
    <div class="block"><h3>Chaînes YouTube (Shorts)</h3><div class="chips" id="sYt">${p.yt.map((c) => `<span class="chip">▶ ${esc(c.name)}<button data-c="${esc(c.id)}" aria-label="Retirer ${esc(c.name)}">✕</button></span>`).join("") || `<span class="small">Aucune pour l’instant.</span>`}</div>
      <form class="row" id="sYtAdd"><input id="sYtIn" placeholder="@pseudo ou lien de la chaîne" autocomplete="off"><button class="btn" type="submit">Ajouter</button></form>
      <p class="small">Les Shorts récents de ces chaînes, sans clé ni compte.</p></div>
    <div class="block"><h3>Connexion Reddit</h3>${linkHtml(info.links)}</div>
    <div class="block"><h3>Contenu</h3><label class="toggle">Montrer le contenu NSFW <input type="checkbox" id="sNsfw" ${p.nsfw ? "checked" : ""}></label></div>
    <div class="block"><h3>Code</h3>
      <form id="sPin"><input type="password" inputmode="numeric" id="sOld" placeholder="code actuel" maxlength="8"><input type="password" inputmode="numeric" id="sNew" placeholder="nouveau code (4 à 8 chiffres)" maxlength="8"><button class="btn ghost" type="submit">Changer le code</button></form>
      <p class="small">Nuit se reverrouille après ${info.idleMin} min sans activité, ou avec le cadenas en haut.</p></div>`;
  const save = async (patch) => { try { st.info = { ...st.info, ...(await api("/prefs", { method: "PATCH", body: patch })) }; renderSettings(body); } catch (e) { quiet(e); } };
  $("#sLimit", body).onchange = (e) => { const v = +e.target.value; save({ limitMin: v }).then(() => toast(v > p.limitMin ? "Nouvelle limite dès demain." : "Limite baissée.")); };
  body.querySelectorAll("#sSubs button").forEach((b) => (b.onclick = () => save({ subs: p.subs.filter((s) => s !== b.dataset.s) })));
  $("#sAdd", body).onsubmit = (e) => { e.preventDefault(); const v = $("#sSub", body).value.trim(); if (v) save({ subs: [...p.subs, v] }); };
  body.querySelectorAll("#sYt button").forEach((b) => (b.onclick = async () => { try { st.info = { ...st.info, ...(await api(`/channels/${b.dataset.c}`, { method: "DELETE" })) }; renderSettings(body); } catch (e) { quiet(e); } }));
  $("#sYtAdd", body).onsubmit = async (e) => {
    e.preventDefault(); const v = $("#sYtIn", body).value.trim(); if (!v) return;
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "…";
    try { const out = await api("/channels", { method: "POST", body: { input: v } }); st.info = { ...st.info, ...out }; toast(`${out.added.name} ajoutée.`); renderSettings(body); } catch (err) { quiet(err); btn.disabled = false; btn.textContent = "Ajouter"; }
  };
  wireLink(body, async (patch) => { st.info = { ...st.info, ...(await api("/links", { method: "PATCH", body: patch })) }; renderSettings(body); });
  body.querySelectorAll("#sLm button").forEach((b) => (b.onclick = () => save({ lemmy: p.lemmy.filter((k) => k !== b.dataset.k) })));
  $("#sLmAdd", body).onsubmit = (e) => { e.preventDefault(); const v = $("#sLmIn", body).value.trim(); if (v) save({ lemmy: [...p.lemmy, v] }); };
  $("#sNsfw", body).onchange = (e) => save({ nsfw: e.target.checked });
  $("#sPin", body).onsubmit = async (e) => { e.preventDefault(); try { await api("/pin", { method: "POST", body: { old: $("#sOld", body).value, pin: $("#sNew", body).value } }); toast("Code changé."); e.target.reset(); } catch (err) { quiet(err); } };
}

// Connexion Reddit : même formulaire que dans Mora (la connexion est partagée, les sources non).
function linkHtml(links) {
  const r = links?.reddit;
  const status = r ? (r.from === "env" ? `Connecté par la configuration du serveur (${esc(r.id)}).` : `Connecté (${esc(r.id)}).`) : "Pas connecté : Reddit peut bloquer l’accès sans clé.";
  return `<p class="small">${status} La connexion sert aussi à Mora ; chaque mode garde ses propres sources.</p>
    ${r?.from === "app" ? `<button class="btn ghost" id="lkOff" type="button">Déconnecter Reddit</button>` : ""}
    <details ${r ? "" : "open"}><summary class="small">${r ? "Changer les identifiants" : "Connecter Reddit (5 minutes, gratuit)"}</summary>
      <ol class="small"><li>Ouvre <a href="https://www.reddit.com/prefs/apps" target="_blank" rel="noopener">reddit.com/prefs/apps</a> et clique « create another app ».</li>
      <li>Nom : Mora. Type : <b>script</b>. Adresse de redirection : <code>http://localhost</code>.</li>
      <li>Copie l’identifiant (sous le nom de l’appli) et le secret ici.</li></ol>
      <form id="lkForm"><input id="lkId" placeholder="identifiant" autocomplete="off"><input id="lkSecret" type="password" placeholder="secret" autocomplete="off"><button class="btn" type="submit">Connecter</button></form></details>`;
}
function wireLink(root, save) {
  const off = $("#lkOff", root); if (off) off.onclick = () => save({ reddit: null }).then(() => toast("Reddit déconnecté.")).catch(quiet);
  $("#lkForm", root).onsubmit = async (e) => {
    e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Vérification…";
    try { await save({ reddit: { id: $("#lkId", root).value, secret: $("#lkSecret", root).value } }); toast("Reddit connecté."); }
    catch (err) { quiet(err); btn.disabled = false; btn.textContent = "Connecter"; }
  };
}

// ---------- démarrage ----------
(async () => {
  try { st.info = await api("/state"); } catch (e) { return toast(e.message); }
  if (!st.info.configured || !getKey()) return showGate();
  try { await api("/stats"); } catch { return; } // clé expirée : l'écran du code est déjà affiché
  enter();
})();
