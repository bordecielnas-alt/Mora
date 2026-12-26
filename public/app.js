// Mora — interface. Parle au serveur local via /api.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const ICON = {
  article: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
  short: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 9.5v5l4-2.5z" fill="currentColor"/></svg>',
  podcast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  lien: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
};
const HEART = '<path d="M12 21s-7.5-4.6-9.3-9.2C1.4 8.4 3.6 5 7 5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 3.4 0 5.6 3.4 4.3 6.8C19.5 16.4 12 21 12 21z"/>';
const BOOKMARK = '<path d="M6 4h12v17l-6-4.5L6 21z"/>';
const TYPE_LABEL = { article: "Article", video: "Vidéo", short: "Short", podcast: "Podcast", lien: "Lien" };
const hueOf = (t) => { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const grad = (t) => { const a = hueOf(t); return `linear-gradient(135deg,hsl(${a} 55% 36%),hsl(${(a + 35) % 360} 60% 50%))`; };
const initials = (s) => String(s).replace(/^(YouTube|Radio France|France Culture|Le Monde)\s*·\s*/, "").split(/[\s.·]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const ago = (iso) => {
  if (!iso) return "";
  const h = (Date.now() - Date.parse(iso)) / 3600e3;
  if (h < 1) return "trouvé à l’instant";
  if (h < 24) return `trouvé il y a ${Math.round(h)} h`;
  return `trouvé il y a ${Math.round(h / 24)} j`;
};

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || "GET",
    headers: opts.body ? { "content-type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.auth) { location.replace("/login"); throw new Error("Connecte-toi."); } // session expirée
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
function toast(m, action) {
  const t = $("#toast");
  t.innerHTML = esc(m) + (action ? `<button type="button">${esc(action.label)}</button>` : "");
  t.classList.toggle("act", !!action);
  if (action) t.querySelector("button").onclick = () => { t.classList.remove("on", "act"); action.run(); };
  t.classList.add("on"); clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("on", "act"), action ? 4500 : 1800);
}

const state = { stream: [], status: {}, kept: [], themes: [], weights: { theme: {}, type: {} }, decisions: 0, loading: false, prefs: null, langs: {}, hidden: [],
  suggestions: [], quests: [], objects: [], questSeg: "content", justTossed: null, maxMin: 0, exhausted: false, seen: [], liked: [], seg: "new", keptSeg: "kept" };
const SHARE = '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>';
const REASONS = [["seen", "Déjà vu"], ["repetitive", "Répétitif"], ["old", "Trop ancien"], ["long", "Trop long"], ["source", "Source bof"], ["topic", "Sujet hors cible"], ["basic", "Trop basique"]];
// Durée en minutes (« 8 min », « 12:30 », « 1:02:00 », « 1 h 20 ») ; null si inconnue. Même règle que le serveur.
function durationMin(d) {
  const s = String(d || "").toLowerCase().trim(); let m;
  if ((m = s.match(/^(\d+):(\d{1,2}):(\d{2})$/))) return +m[1] * 60 + +m[2] + +m[3] / 60;
  if ((m = s.match(/^(\d+):(\d{2})$/))) return +m[1] + +m[2] / 60;
  if ((m = s.match(/(\d+)\s*h(?:eures?)?\s*(\d+)?/))) return +m[1] * 60 + (+m[2] || 0);
  if ((m = s.match(/(\d+)\s*(?:min|mn|minutes?)/))) return +m[1];
  if ((m = s.match(/^(\d+)$/))) return +m[1];
  return null;
}
const fits = (p) => !state.maxMin || (durationMin(p.duration) ?? Infinity) <= state.maxMin;
const findItem = (id) => state.stream.find((x) => x.id === id) || state.seen.find((x) => x.id === id) || state.liked.find((x) => x.id === id) || state.quests.flatMap((q) => q.items).find((x) => x.id === id);

/* ---------------- Pour toi ---------------- */
function postHTML(p) {
  if (p.status === "toss") return tossedHTML(p);
  const kept = p.status === "keep", liked = !!p.liked;
  const orig = p.titleOriginal ? ` title="Titre original : ${esc(p.titleOriginal)}"` : "";
  const v = videoOf(p.url), pic = p.image || v?.thumb;
  const img = pic ? `<img src="${esc(pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.remove('has-img');this.remove()">` : "";
  return `<article class="post" data-id="${p.id}">
    <div class="ph"><span class="avatar" style="background:${grad(p.source)}">${esc(initials(p.source))}</span>
      <span class="who"><b>${esc(p.source)}</b><span>${TYPE_LABEL[p.type] || "Lien"} · ${ago(p.foundAt)}</span></span>${themeChip(p)}</div>
    <div class="media${img ? " has-img" : ""}${p.type === "short" || v?.vertical ? " vertical" : ""}" style="background:${grad(p.theme)}" data-dbl="${p.id}" data-open="${esc(p.url)}"${v ? ` data-embed="${esc(v.embed)}"` : ""} title="${v ? "Touche pour lire ici" : "Touche pour ouvrir"}, double-tape pour aimer">
      ${img}<span class="big">${ICON[p.type] || ICON.lien}</span>
      <span class="type">${ICON[p.type] || ICON.lien}${TYPE_LABEL[p.type] || "Lien"}</span>${p.duration ? `<span class="dur">${esc(p.duration)}</span>` : ""}
      <span class="pop"><svg viewBox="0 0 24 24"><g fill="currentColor">${HEART}</g></svg></span></div>
    <div class="pb"><h3 class="title"${orig}><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a></h3>${p.excerpt ? `<p class="excerpt">${esc(p.excerpt)}</p>` : ""}
      <span class="why pubinfo">${pubLine(p)}</span></div>
    <div class="acts">
      <button class="act like" data-like="${p.id}" aria-pressed="${liked}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">${HEART}</svg>J’aime</button>
      <button class="act" data-toss="${p.id}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>Pas pour moi</button>
      <button class="act keep" data-keep="${p.id}" aria-pressed="${kept}" aria-label="${kept ? "Retirer des gardés" : "Garder"}" title="${kept ? "Gardé" : "Garder pour plus tard"}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">${BOOKMARK}</svg></button>
      <button class="act icon" data-share="${p.id}" aria-label="Partager" title="Partager"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SHARE}</svg></button>
      <a class="act open" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" aria-label="Ouvrir la source"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>
    </div></article>`;
}

// Sous le résumé : date de publication et source (nom et site).
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
function pubDate(d) {
  const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return "";
  const y = Number(m[1]), mo = Number(m[2]) - 1, day = Number(m[3]);
  return `${day === 1 ? "1er" : day} ${MONTHS[mo]}${y !== new Date().getFullYear() ? " " + y : ""}`;
}
// Étiquette du thème : « Hors bulle », « ≈ sujet connexe » (thème d'origine au survol) ou le thème.
const themeChip = (p) => p.theme === "Hors bulle" ? `<span class="chip out">${esc(p.theme)}</span>`
  : p.adjacent ? `<span class="chip adj" title="Sujet connexe à ${esc(p.theme)}">≈ ${esc(p.adjacent)}</span>`
  : `<span class="chip">${esc(p.theme)}</span>`;
function pubLine(p) {
  let host = ""; try { host = new URL(p.url).hostname.replace(/^(www|m)\./, ""); } catch {}
  const src = p.source || host, showHost = host && !norm(src).replace(/\s/g, "").includes(norm(host.split(".").slice(-2, -1)[0] || host));
  const d = pubDate(p.published);
  return `${d ? `Publié le <b>${d}</b>` : "Date de publication inconnue"} · <b>${esc(src)}</b>${showHost ? ` <span class="host">(${esc(host)})</span>` : ""}`;
}

function tossedHTML(p) {
  const done = p.reason && REASONS.find(([k]) => k === p.reason);
  return `<div class="hiddenpost" data-id="${p.id}">
    <div class="hrow"><span>${done ? `Merci, noté : « ${done[1].toLowerCase()} ».` : "Masqué. Pourquoi ? (facultatif)"}</span><button data-undo="${p.id}">Annuler</button></div>
    ${done ? "" : `<div class="reasons">${REASONS.map(([k, l]) => `<button data-reason="${k}" data-rid="${p.id}">${l}</button>`).join("")}</div>`}</div>`;
}

function renderBanner() {
  const s = state.status;
  let html = "";
  if (s.needsLogin)
    html = `<div class="banner">Ce sont des contenus d’exemple. Connecte ton compte Claude pour recevoir de vraies propositions trouvées sur le web.<br><button class="btn" id="bannerLogin">Connecter mon compte Claude</button></div>`;
  else if (s.mode === "demo")
    html = `<div class="banner">Mode démo : ce sont des contenus d’exemple. Claude Code est introuvable : lance <code>npm install</code> dans le dossier de l’app, puis relance-la.</div>`;
  else if (s.lastError && (!s.lastRefresh || s.lastError.at > s.lastRefresh))
    html = `<div class="banner err">La dernière recherche a échoué : ${esc(s.lastError.message)}. Réessaie avec le bouton ↻.</div>`;
  const sg = state.suggestions[0];
  if (sg) html += `<div class="banner sugg"><span>Mora te propose un nouveau thème : <b>${esc(sg.name)}</b>${sg.why ? `<br><span class="small">${esc(sg.why)}</span>` : ""}</span>
    <span class="row2"><button class="btn" data-sugg="${esc(sg.name)}" data-act="accept">Suivre ce thème</button><button class="btn ghost" data-sugg="${esc(sg.name)}" data-act="dismiss">Non merci</button></span></div>`;
  $("#banner").innerHTML = html;
  $("#banner").querySelectorAll("[data-sugg]").forEach((b) => (b.onclick = () => answerSuggestion(b.dataset.sugg, b.dataset.act)));
  const bl = $("#bannerLogin"); if (bl) bl.onclick = () => { showTab("themes"); connectAccount(); };
  $("#refreshBtn").classList.toggle("spin", !!s.refreshing);
  $("#refreshBtn").hidden = s.mode === "demo";
}

/* ---------------- Vidéos : miniature et lecture auto ---------------- */
// YouTube, TikTok et Vimeo : miniature déduite du lien et lecteur intégré, directement dans l'app.
// La lecture automatique démarre en muet (les navigateurs l'exigent) ; un toucher lance la vidéo avec le son.
function videoOf(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const h = u.hostname.replace(/^(www|m|music)\./, "");
  let id = null;
  if (h === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (h === "youtube.com" || h === "youtube-nocookie.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/) || [])[1];
  if (id && /^[\w-]{6,}$/.test(id)) {
    const t = Number(String(u.searchParams.get("t") || u.searchParams.get("start") || "0").replace(/s$/, "")) || 0;
    return { thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, vertical: u.pathname.startsWith("/shorts/"),
      embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1${t ? `&start=${t}` : ""}` };
  }
  // TikTok : lecteur officiel, vertical
  const tt = (h === "tiktok.com" || h.endsWith(".tiktok.com")) && u.pathname.match(/\/video\/(\d{6,})/);
  if (tt) return { thumb: null, vertical: true, embed: `https://www.tiktok.com/player/v1/${tt[1]}?autoplay=1&muted=1&loop=1&rel=0` };
  const vm = h === "vimeo.com" && u.pathname.match(/^\/(\d+)/);
  if (vm) return { thumb: null, embed: `https://player.vimeo.com/video/${vm[1]}?autoplay=1&muted=1&playsinline=1&dnt=1` };
  return null;
}
const autoplayOn = () => state.prefs?.autoplay !== false;
let playing = null; // .media qui joue
const ratios = new Map();
// Visibilité d'une vidéo : la part visible de la vidéo, ou la part de l'écran qu'elle occupe (un short plus haut que l'écran compte comme bien visible).
const videoObs = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
  entries.forEach((e) => ratios.set(e.target, !e.isIntersecting ? 0
    : Math.max(e.intersectionRatio, e.rootBounds ? e.intersectionRect.height / e.rootBounds.height : 0)));
  schedulePick();
}, { root: $("main"), threshold: [0, 0.05, 0.1, 0.2, 0.35, 0.5, 0.6, 0.7, 0.8, 0.9, 1] }) : null;
// On laisse le défilement se poser avant de lancer ou changer de vidéo : pas de lecteur créé puis détruit au passage.
let pickTimer = null, stopTimer = null;
function schedulePick() { clearTimeout(pickTimer); pickTimer = setTimeout(pickVideo, 350); }
function pickVideo() {
  clearTimeout(pickTimer);
  let best = null, r = 0.6;
  for (const [el, v] of ratios) { if (!el.isConnected) { ratios.delete(el); continue; } if (v >= r && el.closest(state.seg === "seen" ? "#seenList" : "#stream") && !el.dataset.closed) { best = el; r = v; } }
  const off = !autoplayOn() || $("#v-tri").hidden;
  const cur = playing?.isConnected ? ratios.get(playing) || 0 : 0;
  // la vidéo en cours continue tant qu'il en reste un bout à l'écran ; elle ne s'arrête qu'une fois vraiment sortie (avec un délai)
  const gone = !playing?.isConnected || cur < 0.08 || (off && !playing.classList.contains("sound") && !playing.closest("#seenList, #questList, #likedList"));
  if (playing && gone) {
    if (!stopTimer) { const m = playing; stopTimer = setTimeout(() => { stopTimer = null; if (playing === m && (ratios.get(m) || 0) < 0.08 || (playing === m && off && !m.classList.contains("sound"))) stopVideo(m); pickVideo(); }, cur === 0 ? 400 : 900); }
  } else { clearTimeout(stopTimer); stopTimer = null; }
  // une autre vidéo ne prend le relais que si elle est bien à l'écran et que l'actuelle est surtout sortie
  if (!off && best && best !== playing && (!playing || (cur < 0.35 && r >= 0.7))) playVideo(best, soundOn);
}
// Une fois le son activé (par un toucher), les vidéos suivantes du fil démarrent avec le son, comme sur TikTok.
// Les navigateurs refusent le son avant une interaction, d'où le démarrage en muet tant qu'il n'a pas été activé.
let soundOn = false;
// Même lien, avec le son : YouTube « mute », TikTok et Vimeo « muted ».
const withSound = (url) => url.replace(/([?&])(mute|muted)=1/, "$1$2=0");
function playVideo(m, sound = false) {
  if (playing && playing !== m) stopVideo(playing);
  m.querySelector("iframe.embed")?.remove(); m.querySelector(".vctl")?.remove();
  markSeen(m.closest(".post")?.dataset.id); // une vidéo lancée compte comme vue
  const f = document.createElement("iframe");
  f.src = sound ? withSound(m.dataset.embed) : m.dataset.embed; f.className = "embed"; f.title = "Lecture de la vidéo";
  f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen; web-share"; f.allowFullscreen = true;
  f.referrerPolicy = "strict-origin-when-cross-origin"; // YouTube refuse de lire sans l'origine de la page
  // la miniature reste visible tant que le lecteur charge : pas d'écran noir
  f.addEventListener("load", () => setTimeout(() => f.classList.add("ready"), 250), { once: true });
  setTimeout(() => f.classList.add("ready"), 4000);
  const ctl = document.createElement("div"); ctl.className = "vctl";
  ctl.innerHTML = (sound ? `<button type="button" data-vmute aria-label="Couper le son" title="Couper le son">${ICON_MUTE}</button>` : `<button type="button" data-vsound>${ICON_SOUND}Activer le son</button>`)
    + (fsOK() ? `<button type="button" data-vfull aria-label="Plein écran" title="Plein écran">${ICON_FULL}</button>` : "")
    + `<button type="button" data-vstop aria-label="Fermer la vidéo" title="Fermer la vidéo">${ICON_CLOSE}</button>`;
  m.append(f, ctl); m.classList.add("playing"); m.classList.toggle("sound", sound); playing = m;
  if (videoObs) { ratios.set(m, 1); videoObs.observe(m); }
}
function stopVideo(m) {
  if (playing === m) { clearTimeout(stopTimer); stopTimer = null; }
  if (document.fullscreenElement === m) document.exitFullscreen?.().catch(() => {});
  m.querySelector("iframe.embed")?.remove(); m.querySelector(".vctl")?.remove();
  m.classList.remove("playing", "sound"); if (playing === m) playing = null;
}
const fsOK = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
function fullVideo(m) {
  if (document.fullscreenElement || document.webkitFullscreenElement) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  const go = m.requestFullscreen || m.webkitRequestFullscreen;
  if (go) Promise.resolve(go.call(m)).then(() => screen.orientation?.lock?.(m.classList.contains("vertical") ? "portrait" : "landscape").catch(() => {})).catch(() => {});
}
const ICON_SOUND = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>`;
const ICON_MUTE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>`;
const ICON_FULL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;
function observeVideos() { if (videoObs) document.querySelectorAll("#stream .media[data-embed], #seenList .media[data-embed], #questList .media[data-embed], #likedList .media[data-embed]").forEach((m) => videoObs.observe(m)); }

// Met à jour le fil sans tout reconstruire : un post inchangé garde son nœud (et sa vidéo en cours),
// un post modifié garde sa zone vidéo si elle n'a pas changé.
function patchList(box, items) {
  const tpl = document.createElement("template");
  const old = new Map([...box.children].map((el) => [el.dataset.id, el]));
  let cursor = box.firstElementChild;
  for (const p of items) {
    const html = postHTML(p);
    let el = old.get(p.id);
    if (el && el._html !== html) {
      tpl.innerHTML = html.trim();
      const fresh = tpl.content.firstElementChild;
      const om = el.querySelector(".media"), nm = fresh.querySelector(".media");
      if (el.tagName === fresh.tagName && om && nm && om.dataset.embed && om.dataset.embed === nm.dataset.embed && om.dataset.open === nm.dataset.open) {
        // garde la zone vidéo (un iframe déplacé se recharge) : on remplace seulement ce qu'il y a autour
        [...el.children].forEach((c) => c !== om && c.remove());
        let before = true;
        for (const c of [...fresh.children]) {
          if (c === nm) { before = false; continue; }
          before ? el.insertBefore(c, om) : el.appendChild(c);
        }
      } else { el.replaceWith(fresh); if (el === cursor) cursor = fresh; el = fresh; }
      el._html = html;
    }
    if (!el) { tpl.innerHTML = html.trim(); el = tpl.content.firstElementChild; el._html = html; }
    old.delete(p.id);
    if (el !== cursor) box.insertBefore(el, cursor); else cursor = cursor.nextElementSibling;
  }
  for (const el of old.values()) { if (el.querySelector(".playing")) stopVideo(el.querySelector(".playing")); el.remove(); }
}

function renderStream() {
  // Les masqués quittent le fil (sauf celui qu'on vient de masquer, le temps de donner une raison).
  state.stream = state.stream.filter((p) => (p.status !== "toss" || p.id === state.justTossed) && p.status !== "removed");
  const shown = state.stream.filter((p) => p.status === "toss" || fits(p));
  patchList($("#stream"), shown);
  observeVideos(); observeSeen();
  const s = state.status;
  const more = $("#more");
  if (s.pending > 0) more.innerHTML = `<span>Chargement des propositions suivantes…</span>`;
  else if (s.refreshing) more.innerHTML = `<strong>Recherche en cours</strong><span>L’IA cherche de nouveaux contenus sur le web. Ça prend une à deux minutes.</span>`;
  else if (s.mode === "ia") more.innerHTML = `${END_MARK}<strong>Fin du fil</strong><span>Tu as tout vu. Ce qui t’a plu t’attend dans Gardés, le reste est dans « Déjà vu ».</span><span>${s.nextRefresh ? `Prochaine recherche automatique ${atTime(s.nextRefresh)}.` : "Recherche automatique coupée (Réglages › Recherche automatique)."}</span><button class="btn" id="refill">Chercher maintenant</button>`;
  else more.innerHTML = `${END_MARK}<strong>Fin du fil</strong><span>Tu as vu tous les contenus d’exemple.</span>`;
  more.classList.toggle("end", !(s.pending > 0) && !s.refreshing);
  const rf = $("#refill"); if (rf) rf.onclick = startRefresh;
  const kept = state.stream.filter((p) => p.status === "keep").length;
  const liked = state.stream.filter((p) => p.liked).length;
  $("#count").textContent = `${liked} j’aime · ${kept} gardés · ${s.pending ?? 0} à venir`;
  renderBanner();
}

async function loadMore() {
  if (state.loading || !(state.status.pending > 0) || (state.maxMin && state.exhausted)) return;
  state.loading = true;
  try {
    const r = await api("/stream/next", { method: "POST", body: { maxMin: state.maxMin } });
    addToStream(r.items);
    if (r.items.length) endReached = false;
    if (state.maxMin && !r.items.length) state.exhausted = true;
    state.status = r;
    renderStream();
  } catch (e) { toast(e.message); }
  finally { state.loading = false; checkSentinel(); }
}
function addToStream(items) { state.stream.push(...items); }

// Après une recherche, on va chercher tout de suite la première page de nouveautés, même sans faire défiler.
async function loadNewest() {
  if (state.loading) return;
  state.exhausted = false;
  await loadMore();
}
// « Déjà vu » : une carte est vue dès qu'elle est restée au moins 1 s à moitié visible, puis qu'elle
// quitte l'écran (dans un sens ou dans l'autre) ou que tu fermes l'app. Une vidéo lancée compte aussi.
// Une carte juste entrevue (survol rapide) est signalée à part : elle descend dans le fil au prochain
// chargement, et après deux visites comme ça elle compte comme vue. La carte reste affichée pendant cette
// visite et quitte le fil au prochain chargement (gardée ou aimée, on la retrouve dans Gardés).
const SEEN_DWELL = 1000, GLIMPSE_MS = 300;
const seenSent = new Set(), seenQueue = new Set(), seenTimers = new Map(), dwelt = new Set();
const glimpseSent = new Set(), glimpseQueue = new Set(), glimpseTimers = new Map();
function markSeen(id) { if (id && !seenSent.has(id)) { seenSent.add(id); seenQueue.add(id); glimpseQueue.delete(id); } }
function flushSeen(beacon = false) {
  if (beacon) dwelt.forEach(markSeen); // on ferme l'app : ce que tu as regardé compte comme vu
  if (!seenQueue.size && !glimpseQueue.size) return;
  const ids = [...seenQueue], glimpsed = [...glimpseQueue]; seenQueue.clear(); glimpseQueue.clear();
  const body = JSON.stringify({ ids, glimpsed });
  if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/items/seen", new Blob([body], { type: "application/json" }));
  else api("/items/seen", { method: "POST", body: { ids, glimpsed } }).catch(() => { ids.forEach((i) => seenQueue.add(i)); glimpsed.forEach((i) => glimpseQueue.add(i)); });
}
const seenObs = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    const id = e.target.dataset.id; if (!id || seenSent.has(id)) continue;
    if (e.isIntersecting && e.intersectionRatio >= 0.5) {
      // au moins 1 s à moitié visible : la carte a vraiment été regardée
      if (!dwelt.has(id) && !seenTimers.has(id)) seenTimers.set(id, setTimeout(() => { seenTimers.delete(id); dwelt.add(id); }, SEEN_DWELL));
      // 0,3 s : juste entrevue
      if (!glimpseSent.has(id) && !glimpseTimers.has(id)) glimpseTimers.set(id, setTimeout(() => { glimpseTimers.delete(id); glimpseSent.add(id); if (!seenSent.has(id)) glimpseQueue.add(id); }, GLIMPSE_MS));
    } else {
      clearTimeout(seenTimers.get(id)); seenTimers.delete(id);
      clearTimeout(glimpseTimers.get(id)); glimpseTimers.delete(id);
      // regardée puis sortie de l'écran : vue
      if (!e.isIntersecting && dwelt.has(id)) markSeen(id);
    }
  }
}, { root: $("main"), threshold: [0, 0.5] }) : null;
function observeSeen() { if (seenObs) $("#stream").querySelectorAll(".post[data-id]").forEach((el) => { if (!seenSent.has(el.dataset.id)) seenObs.observe(el); }); }
setInterval(() => flushSeen(), 4000);
addEventListener("pagehide", () => flushSeen(true));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSeen(true); });

try { localStorage.removeItem("mora-maxmin"); } catch {} // ancien filtre « J'ai X min », retiré

function checkSentinel() {
  const m = $("main"), r = $("#more").getBoundingClientRect(), mr = m.getBoundingClientRect();
  if (!$("#v-tri").hidden && state.seg === "new" && r.top < mr.bottom + 300) loadMore();
  if (atEnd() && !$("#v-tri").hidden && state.seg === "new" && r.top < mr.bottom) endReached = true;
  sweepEnd();
}

// Bout du fil : plus rien à charger et tu es descendu jusqu'au message de fin. À partir de là, les cartes
// hors de l'écran quittent la liste tout de suite, et dès que tu remontes, toutes les autres aussi.
// Tu ne retombes donc pas sur du déjà-vu : il ne reste que le message de fin, sans devoir changer
// d'onglet pour « rafraîchir ».
const END_MARK = `<svg class="end-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.6 2.6L16 9.5"/></svg>`;
let endReached = false, sweepQueued = false, lastTop = 0;
const atEnd = () => !(state.status.pending > 0) && !state.status.refreshing && !state.loading;
function sweepEnd() {
  const m = $("main"), up = m.scrollTop < lastTop - 2; lastTop = m.scrollTop;
  if (!endReached || !atEnd() || $("#v-tri").hidden || state.seg !== "new") return;
  const mr = m.getBoundingClientRect();
  const gone = new Set();
  for (const el of $("#stream").querySelectorAll(".post[data-id]")) {
    const id = el.dataset.id, r = el.getBoundingClientRect();
    if (id === state.justTossed || (!up && r.bottom > mr.top && r.top < mr.bottom)) continue; // encore sous tes yeux
    gone.add(id);
  }
  if (!gone.size) return;
  gone.forEach((id) => { if (dwelt.has(id)) markSeen(id); }); // regardée : vue, même si elle part avant d'avoir quitté l'écran
  // on garde à sa place ce que tu as sous les yeux (la dernière carte visible, sinon le message de fin)
  const anchor = [...$("#stream").querySelectorAll(".post[data-id]")].find((el) => !gone.has(el.dataset.id)) || $("#more");
  const before = anchor.getBoundingClientRect().top;
  state.stream = state.stream.filter((p) => !gone.has(p.id));
  renderStream();
  const shift = anchor.getBoundingClientRect().top - before;
  if (shift) m.scrollTop += shift;
  lastTop = m.scrollTop;
  flushSeen();
}

function renderAllPosts() { renderStream(); renderQuests(); renderSeen(); renderLiked(); }

// Onglet « Déjà vu » (7 derniers jours), à côté des nouveautés.
async function loadSeen() {
  try { state.seen = (await api("/seen")).map((i) => state.stream.find((s) => s.id === i.id) || i); } // même objet que dans le fil : un ♥ ici se voit là-bas
  catch (e) { toast(e.message); }
  renderSeen();
}
function renderSeen() {
  const box = $("#seenList"); if (!box) return;
  const items = state.seen.filter((p) => p.status !== "removed" && (p.status !== "toss" || p.id === state.justTossed));
  if (!items.length) { box.innerHTML = `<div class="empty-stream">Rien de vu ces 7 derniers jours. Une carte compte comme vue quand tu la fais défiler vers le haut après l’avoir regardée au moins une seconde.</div>`; return; }
  patchList(box, items);
  observeVideos(); if (state.seg === "seen") schedulePick();
}
function setSeg(seg) {
  state.seg = seg;
  $("#feedSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.dataset.seg === seg));
  $("#feedNew").hidden = seg !== "new"; $("#feedSeen").hidden = seg !== "seen";
  if (playing) stopVideo(playing);
  if (seg === "seen") { flushSeen(); setTimeout(loadSeen, 150); }
  else { pickVideo(); checkSentinel(); }
}
$("#feedSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-seg]"); if (b) setSeg(b.dataset.seg); });

let tossTimer = null;
async function decide(id, decision) {
  const p = findItem(id); if (!p) return;
  const cur = p.status === "keep" ? "keep" : p.status === "toss" ? "toss" : "none";
  if (cur === decision) decision = "none";
  try {
    const it = await api(`/items/${id}/decision`, { method: "POST", body: { decision } });
    Object.assign(p, it);
    if (decision === "toss") {
      state.justTossed = id; clearTimeout(tossTimer);
      tossTimer = setTimeout(() => { if (state.justTossed === id) { state.justTossed = null; renderAllPosts(); } }, 12000);
    }
    renderAllPosts();
    if (decision === "keep") toast("Ajouté à tes gardés");
    loadKept(); loadThemes(); loadHidden();
  } catch (e) { toast(e.message); }
}
async function setReason(id, reason) {
  const p = findItem(id); if (!p) return;
  try {
    Object.assign(p, await api(`/items/${id}/reason`, { method: "POST", body: { reason } }));
    renderAllPosts(); loadThemes();
    clearTimeout(tossTimer);
    tossTimer = setTimeout(() => { if (state.justTossed === id) { state.justTossed = null; renderAllPosts(); } }, 1800);
  } catch (e) { toast(e.message); }
}

async function like(id, liked) {
  const p = findItem(id); if (!p) return;
  if (liked === undefined) liked = !p.liked;
  if (!!p.liked === liked) return;
  try {
    const it = await api(`/items/${id}/like`, { method: "POST", body: { liked } });
    Object.assign(p, it);
    renderAllPosts();
    loadThemes();
  } catch (e) { toast(e.message); }
}

// Partage : menu de partage du téléphone, sinon copie du lien.
async function share(p) {
  if (!p) return;
  const data = { title: p.title, text: p.title + (p.source ? ` (${p.source})` : ""), url: p.url };
  if (navigator.share) { try { await navigator.share(data); } catch {} return; }
  try { await navigator.clipboard.writeText(`${p.title}\n${p.url}`); toast("Lien copié"); }
  catch { prompt("Copie ce lien :", p.url); }
}

// Un toucher sur l'image lit la vidéo ici (avec le son) ou ouvre l'article dans un nouvel onglet ; un double-toucher l'aime.
// On attend un court instant avant d'ouvrir, pour laisser passer un éventuel deuxième toucher.
let openTimer = null;
function onPostsClick(e) {
  const c = (sel) => e.target.closest(sel);
  let x;
  if ((x = c("[data-like]"))) like(x.dataset.like);
  else if ((x = c("[data-keep]"))) decide(x.dataset.keep, "keep");
  else if ((x = c("[data-toss]"))) decide(x.dataset.toss, "toss");
  else if ((x = c("[data-undo]"))) { state.justTossed = null; decide(x.dataset.undo, "none"); }
  else if ((x = c("[data-reason]"))) setReason(x.dataset.rid, x.dataset.reason);
  else if ((x = c("[data-share]"))) share(findItem(x.dataset.share));
  else if ((x = c("[data-vsound]"))) { soundOn = true; playVideo(x.closest(".media"), true); }
  else if ((x = c("[data-vmute]"))) { soundOn = false; playVideo(x.closest(".media"), false); }
  else if ((x = c("[data-vfull]"))) fullVideo(x.closest(".media"));
  else if ((x = c("[data-vstop]"))) { const m = x.closest(".media"); m.dataset.closed = "1"; stopVideo(m); } // fermée : plus de relance auto
  else if ((x = c("[data-open]"))) {
    clearTimeout(openTimer);
    if (e.detail > 1) return; // deuxième toucher : c'est un double-tap
    const m = x;
    openTimer = setTimeout(() => m.dataset.embed ? (soundOn = true, playVideo(m, true)) : window.open(m.dataset.open, "_blank", "noopener,noreferrer"), 280);
  }
}
function onPostsDbl(e) {
  const m = e.target.closest("[data-dbl]"); if (!m) return;
  clearTimeout(openTimer);
  const pop = m.querySelector(".pop"); pop.classList.add("on"); setTimeout(() => pop.classList.remove("on"), 600);
  const p = findItem(m.dataset.dbl);
  if (p && !p.liked) setTimeout(() => like(p.id, true), 300);
}
for (const el of [$("#stream"), $("#questList"), $("#seenList"), $("#likedList")]) { el.addEventListener("click", onPostsClick); el.addEventListener("dblclick", onPostsDbl); }
$("main").addEventListener("scroll", () => { if (!sweepQueued) { sweepQueued = true; requestAnimationFrame(() => { sweepQueued = false; checkSentinel(); }); } }, { passive: true });

async function startRefresh() {
  try { state.status = await api("/refresh", { method: "POST" }); renderStream(); toast("Recherche lancée"); pollStatus(); }
  catch (e) { toast(e.message); }
}
$("#refreshBtn").onclick = startRefresh;

let pollTimer = null, wasTranslating = false, wasQuesting = false, wasHunting = false;
async function reloadTitles() {
  try {
    const r = await api("/stream");
    const byId = new Map(r.items.map((i) => [i.id, i]));
    state.stream.forEach((p) => { const n = byId.get(p.id); if (n) { p.title = n.title; p.titleOriginal = n.titleOriginal; } });
    renderStream(); loadKept();
  } catch {}
}
function pollStatus() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    try {
      const was = state.status.pending, wasRefreshing = state.status.refreshing;
      state.status = await api("/status");
      renderStream(); renderQuests();
      if (wasRefreshing && !state.status.refreshing && state.status.pending > (was || 0)) loadNewest();
      else if (state.status.pending > (was || 0) && !state.loading) checkSentinel();
    } catch {}
    if (state.status.translating) wasTranslating = true;
    else if (wasTranslating) { wasTranslating = false; reloadTitles(); }
    if (wasQuesting && !state.status.questing) loadQuests();
    wasQuesting = !!state.status.questing;
    if (wasHunting && !state.status.hunting) loadObjects();
    wasHunting = !!state.status.hunting;
    if (state.status.refreshing || state.status.translating || state.status.questing || state.status.hunting) pollStatus();
  }, 4000);
}

/* ---------------- Gardés ---------------- */
let filter = "tout", themeFilter = "tout", query = "";
const norm = (x) => String(x ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
// Aimés : à part des gardés. Un j'aime ne retient plus la carte dans le fil, on la retrouve ici.
async function loadLiked() {
  try { state.liked = (await api("/liked")).map((i) => state.stream.find((s) => s.id === i.id) || state.seen.find((s) => s.id === i.id) || i); }
  catch (e) { toast(e.message); }
  renderLiked();
}
function renderLiked() {
  const box = $("#likedList"); if (!box) return;
  const items = state.liked.filter((p) => p.liked && p.status !== "removed" && p.status !== "toss");
  if (state.keptSeg === "liked") $("#feedcount").textContent = `${items.length} aimé${items.length > 1 ? "s" : ""}`;
  if (!items.length) { box.innerHTML = `<div class="empty-stream">Rien d’aimé pour l’instant. Touche ♥ J’aime (ou double-tape une image) dans le fil.</div>`; return; }
  patchList(box, items);
}
function setKeptSeg(k) {
  state.keptSeg = k;
  $("#keptSeg").querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", b.dataset.k === k));
  $("#keptPane").hidden = k !== "kept"; $("#likedPane").hidden = k !== "liked";
  if (playing && !playing.closest("#stream")) stopVideo(playing);
  if (k === "liked") loadLiked(); else renderKept();
}
$("#keptSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (b) setKeptSeg(b.dataset.k); });
async function loadKept() { try { state.kept = await api("/kept"); renderKept(); } catch (e) { toast(e.message); } }
function renderKept() {
  // Filtres par centre d'intérêt : seulement les thèmes qui ont des gardés.
  const counts = {};
  state.kept.forEach((f) => (counts[f.theme] = (counts[f.theme] || 0) + 1));
  const themes = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (themeFilter !== "tout" && !counts[themeFilter]) themeFilter = "tout";
  $("#themeFilters").innerHTML = [`<button aria-pressed="${themeFilter === "tout"}" data-tf="tout">Tous les thèmes</button>`,
    ...themes.map((t) => `<button aria-pressed="${t === themeFilter}" data-tf="${esc(t)}">${esc(t)} <span class="n">${counts[t]}</span></button>`)].join("");
  $("#themeFilters").querySelectorAll("button").forEach((b) => (b.onclick = () => { themeFilter = b.dataset.tf; renderKept(); }));
  const types = ["tout", "star", "article", "video", "short", "podcast", "lien"];
  const lbl = { tout: "Tous formats", star: "★ Favoris", ...TYPE_LABEL };
  $("#filters").innerHTML = types.map((t) => `<button aria-pressed="${t === filter}" data-f="${t}">${lbl[t]}</button>`).join("");
  $("#filters").querySelectorAll("button").forEach((b) => (b.onclick = () => { filter = b.dataset.f; renderKept(); }));
  const words = norm(query).split(/\s+/).filter(Boolean);
  const list = state.kept.filter((f) =>
    (filter === "tout" || (filter === "star" ? f.star : f.type === filter)) &&
    (themeFilter === "tout" || f.theme === themeFilter) &&
    (!words.length || words.every((w) => norm([f.title, f.titleOriginal, f.excerpt, f.note, f.source, f.theme].join(" ")).includes(w))));
  if (state.keptSeg === "kept") $("#feedcount").textContent = list.length === state.kept.length ? `${state.kept.length} gardés` : `${list.length} sur ${state.kept.length}`;
  $("#feed").innerHTML = list.length
    ? list.map((f) => `<button class="item" data-id="${f.id}">
        <span class="mini" style="background:${grad(f.theme)}">${ICON[f.type] || ICON.lien}</span>
        <span class="meta"><span class="src">${themeChip(f)}${TYPE_LABEL[f.type] || "Lien"}${f.duration ? " · " + esc(f.duration) : ""}${f.published ? " · " + pubDate(f.published) : ""}${f.star ? ' <span class="star">★</span>' : ""}</span>
          <span class="t">${esc(f.title)}</span><span class="src">${esc(f.source)}</span>
          ${f.note ? `<span class="note">${esc(f.note)}</span>` : ""}</span></button>`).join("")
    : state.kept.length
      ? `<div class="feedempty">Aucun gardé ne correspond${query ? ` à « ${esc(query)} »` : ""}.</div>`
      : `<div class="feedempty">Rien ici pour l’instant. Touche le signet sur un post dans l’onglet Pour toi pour le garder ici.</div>`;
  $("#feed").querySelectorAll(".item").forEach((b) => (b.onclick = () => openSheet(b.dataset.id)));
}
$("#keptSearch").addEventListener("input", (e) => { query = e.target.value.trim(); renderKept(); });

function openSheet(id) {
  const f = state.kept.find((x) => x.id === id); if (!f) return;
  const sc = document.createElement("div"); sc.className = "scrim";
  sc.innerHTML = `<div class="sheet" role="dialog" aria-label="Affiner ce contenu"><div class="grab"></div>
    <div class="src">${themeChip(f)}${TYPE_LABEL[f.type] || "Lien"} · ${esc(f.source)}</div>
    <h2>${esc(f.title)}</h2>${f.titleOriginal ? `<p class="small orig">Titre original : ${esc(f.titleOriginal)}</p>` : ""}
    <a class="btn ghost" style="text-align:center;text-decoration:none" href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">Ouvrir la source</a>
    <label for="noteIn">Ma note</label>
    <textarea id="noteIn" placeholder="Pourquoi je l’ai gardé, ce que j’en retiens…">${esc(f.note || "")}</textarea>
    <label>Thème</label>
    <div class="taglist">${state.themes.map((t) => `<button aria-pressed="${t === f.theme}" data-t="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <div class="actions">
      <button class="btn" id="saveS">Enregistrer</button>
      <button class="btn ghost" id="shareS">Partager</button>
      <button class="btn ghost" id="starS">${f.star ? "Retirer des favoris" : "★ Favori"}</button>
      <button class="btn danger" id="delS">Retirer des gardés</button>
    </div></div>`;
  document.body.appendChild(sc);
  let theme = f.theme;
  sc.querySelectorAll(".taglist button").forEach((b) => (b.onclick = () => { theme = b.dataset.t; sc.querySelectorAll(".taglist button").forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  const close = () => sc.remove();
  sc.onclick = (e) => { if (e.target === sc) close(); };
  sc.querySelector("#saveS").onclick = async () => { await api(`/items/${id}`, { method: "PATCH", body: { note: sc.querySelector("#noteIn").value.trim(), theme } }); close(); loadKept(); toast("Contenu affiné"); };
  sc.querySelector("#shareS").onclick = () => share(f);
  sc.querySelector("#starS").onclick = async () => { await api(`/items/${id}`, { method: "PATCH", body: { star: !f.star } }); close(); loadKept(); };
  sc.querySelector("#delS").onclick = async () => {
    await api(`/kept/${id}`, { method: "DELETE" });
    const s = state.stream.find((x) => x.id === id); if (s) { s.status = "removed"; state.stream = state.stream.filter((x) => x !== s); renderStream(); }
    close(); loadKept(); loadThemes(); toast("Retiré, le feed en tient compte");
  };
}

/* ---------------- Thèmes ---------------- */
async function loadThemes() {
  try { const r = await api("/themes"); state.themes = r.themes; state.weights = r.weights; state.decisions = r.decisions; state.suggestions = r.suggestions || []; renderThemes(); renderBanner(); } catch {}
}
async function answerSuggestion(name, act) {
  try {
    const r = await api(`/suggestions/${encodeURIComponent(name)}/${act}`, { method: "POST" });
    state.themes = r.themes; state.weights = r.weights; state.suggestions = r.suggestions;
    renderThemes(); renderBanner();
    toast(act === "accept" ? `Nouveau thème : ${name}` : "Suggestion écartée");
    if (act === "accept") { refreshStatus(); pollStatus(); }
  } catch (e) { toast(e.message); }
}
function renderThemes() {
  $("#themes").innerHTML = state.themes.map((t) => `<span>${esc(t)}<button aria-label="Retirer ${esc(t)}" data-t="${esc(t)}">×</button></span>`).join("");
  $("#suggList").innerHTML = state.suggestions.length
    ? `<p class="small">Suggérés d’après tes gardés :</p><div class="themes">${state.suggestions.map((x) => `<span class="sugg" title="${esc(x.why)}">${esc(x.name)}<button aria-label="Suivre ${esc(x.name)}" data-sugg="${esc(x.name)}" data-act="accept">+</button><button aria-label="Écarter ${esc(x.name)}" data-sugg="${esc(x.name)}" data-act="dismiss">×</button></span>`).join("")}</div>`
    : "";
  $("#suggList").querySelectorAll("[data-sugg]").forEach((b) => (b.onclick = () => answerSuggestion(b.dataset.sugg, b.dataset.act)));
  $("#themes").querySelectorAll("button").forEach((b) => (b.onclick = async () => {
    const r = await api(`/themes/${encodeURIComponent(b.dataset.t)}`, { method: "DELETE" });
    state.themes = r.themes; state.weights = r.weights; renderThemes(); refreshStatus(); toast("Thème retiré");
  }));
  const s = state.status;
  checkVersion(s.version);
  $("#statusLine").textContent = (s.version ? `Mora ${s.version}. ` : "") + (s.mode === "ia"
    ? `Recherche via ${s.model}. Dernière recherche : ${s.lastRefresh ? new Date(s.lastRefresh).toLocaleString("fr-FR") : "jamais"}. ${s.pending} propositions en réserve.`
    : s.needsLogin ? "Contenus d’exemple tant que ton compte Claude n’est pas connecté (en haut de cette page)."
    : "Mode démo : Claude Code est introuvable. Lance npm install dans le dossier de l’app.");
}
$("#addForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = $("#newTheme").value.trim(); if (!v) return;
  try {
    const r = await api("/themes", { method: "POST", body: { name: v } });
    state.themes = r.themes; state.weights = r.weights; $("#newTheme").value = ""; renderThemes();
    toast(`L’IA cherchera aussi : ${v}`); refreshStatus(); pollStatus();
  } catch (err) { toast(err.message); }
});

/* ---------------- Réglages : recherche ---------------- */
const LANG_FR = { fr: "Français", en: "Anglais", es: "Espagnol", de: "Allemand", it: "Italien", pt: "Portugais" };
const MIX = [["article", "Articles"], ["video", "Vidéos"], ["short", "Shorts"], ["podcast", "Podcasts"]];
async function loadPrefs() {
  try { const r = await api("/prefs"); state.prefs = r.prefs; state.langs = r.langs; state.search = r.search; applyLook(); renderPrefs(); } catch {}
}
let prefTimer = null, prefPatch = {};
function savePrefs(patch) {
  Object.assign(state.prefs, patch);
  Object.assign(prefPatch, patch); // regroupe les changements rapprochés
  clearTimeout(prefTimer);
  prefTimer = setTimeout(async () => {
    const body = prefPatch; prefPatch = {};
    try { const r = await api("/prefs", { method: "PATCH", body }); state.prefs = r.prefs; if (r.search) { state.search = r.search; renderAuto(); } toast("Réglage enregistré"); }
    catch (e) { toast(e.message); }
  }, 250);
}
const DEPTHS = [
  ["eco", "Économe", "6 recherches web : environ 2 fois moins de jetons qu’Équilibrée, contenus un peu plus génériques."],
  ["normal", "Équilibrée", "12 recherches web : le bon compromis."],
  ["deep", "Approfondie", "25 recherches web : la plus fouillée, la plus gourmande."],
];
function renderPrefs() {
  const p = state.prefs; if (!p) return;
  const langs = Object.keys(state.langs || LANG_FR);
  const mixTotal = () => MIX.reduce((n, [k]) => n + (p.mix[k] || 0), 0) || 1;
  const mixPct = (k) => Math.round(((p.mix[k] || 0) / mixTotal()) * 100);
  const nativeLbl = () => `${LANG_FR[p.lang]} ${p.nativeShare} % · Anglais ${100 - p.nativeShare} %`;
  const recentLbl = () => p.recent >= 100 ? "Seulement du récent (moins d’un mois)" : p.recent <= 0 ? "Peu importe l’âge" : `${p.recent} % de moins d’un mois · ${100 - p.recent} % plus ancien`;
  const adjLbl = () => p.adjacent ? `${p.adjacent} % de sujets voisins de tes thèmes` : "Pas de sujets connexes";
  const bubbleLbl = () => p.bubble ? `${p.bubble} % de contenus hors de tes centres d’intérêt` : "Seulement tes thèmes";
  $("#searchPrefs").innerHTML = `
    <div class="pref"><label for="pLang">Langue des contenus</label>
      <p class="small">L’IA privilégie les contenus écrits à l’origine dans cette langue (pas des traductions).</p>
      <select id="pLang">${langs.map((l) => `<option value="${l}"${l === p.lang ? " selected" : ""}>${LANG_FR[l] || l}</option>`).join("")}</select></div>
    <div class="pref" id="nativeRow"${p.lang === "en" ? " hidden" : ""}><label for="pNative">Mélange avec l’anglais</label>
      <input type="range" id="pNative" min="0" max="100" step="5" value="${p.nativeShare}">
      <div class="ends"><span id="nativeLbl" class="mono">${nativeLbl()}</span></div></div>
    <div class="pref"><label>Formats recherchés</label>
      <p class="small">Le poids de chaque format dans les recherches. Mets un format à 0 pour ne plus en recevoir.</p>
      ${MIX.map(([k, l]) => `<div class="mixrow"><span>${l}</span><input type="range" min="0" max="100" step="5" data-mix="${k}" value="${p.mix[k] || 0}" aria-label="${l}"><span class="mono" data-mixv="${k}">${mixPct(k)} %</span></div>`).join("")}</div>
    <div class="pref"><label for="pRecent">Part de récent</label>
      <p class="small">Combien de contenus publiés il y a moins d’un mois. Le reste peut être plus ancien : des classiques, des dossiers de fond qui valent toujours le coup.</p>
      <input type="range" id="pRecent" min="0" max="100" step="10" value="${p.recent ?? 70}">
      <div class="ends"><span id="recentLbl" class="mono">${recentLbl()}</span></div></div>
    <div class="pref"><label for="pAdj">Sujets connexes</label>
      <p class="small">Entre tes thèmes et le hors bulle : des sujets voisins qui ouvrent ton fil sans le perdre (impression 3D → CNC, découpe laser, électronique…). Ils portent l’étiquette «&nbsp;≈&nbsp;sujet&nbsp;».</p>
      <input type="range" id="pAdj" min="0" max="50" step="5" value="${p.adjacent ?? 25}">
      <div class="ends"><span id="adjLbl" class="mono">${adjLbl()}</span></div></div>
    <div class="pref"><label for="pBubble">Sortir de ma bulle</label>
      <p class="small">Une part de contenus choisis hors de tes thèmes, pour découvrir autre chose. Ils apparaissent avec le thème «&nbsp;Hors bulle&nbsp;».</p>
      <input type="range" id="pBubble" min="0" max="50" step="5" value="${p.bubble}">
      <div class="ends"><span id="bubbleLbl" class="mono">${bubbleLbl()}</span></div></div>
    <div class="pref"><label>Profondeur de recherche</label>
      <p class="small">Le nombre de recherches web à chaque fois. C’est ce qui consomme le plus : plus profond trouve des pépites plus précises, mais use plus vite ton quota Claude. La consommation réelle est dans l’onglet Stats.</p>
      <div class="seg" id="pDepth">${DEPTHS.map(([k, l, d]) => `<button type="button" data-depth="${k}" aria-checked="${(p.depth || "normal") === k}" role="radio" title="${d}">${l}</button>`).join("")}</div>
      <p class="small" id="depthLbl">${(DEPTHS.find(([k]) => k === (p.depth || "normal")) || DEPTHS[1])[2]}</p></div>
    <div class="pref" id="autoPref"></div>`;
  renderAuto();
  const box = $("#searchPrefs");
  box.querySelector("#pLang").onchange = (e) => { savePrefs({ lang: e.target.value }); renderPrefs(); };
  const nat = box.querySelector("#pNative");
  nat.oninput = () => { p.nativeShare = Number(nat.value); box.querySelector("#nativeLbl").textContent = nativeLbl(); };
  nat.onchange = () => savePrefs({ nativeShare: Number(nat.value) });
  box.querySelectorAll("[data-mix]").forEach((r) => {
    r.oninput = () => {
      p.mix = { ...p.mix, [r.dataset.mix]: Number(r.value) };
      if (!MIX.some(([k]) => p.mix[k] > 0)) { r.value = 5; p.mix[r.dataset.mix] = 5; } // au moins un format
      MIX.forEach(([k]) => (box.querySelector(`[data-mixv="${k}"]`).textContent = `${mixPct(k)} %`));
    };
    r.onchange = () => savePrefs({ mix: { ...p.mix } });
  });
  box.querySelectorAll("[data-depth]").forEach((b) => (b.onclick = () => { savePrefs({ depth: b.dataset.depth }); p.depth = b.dataset.depth; renderPrefs(); }));
  const rec = box.querySelector("#pRecent");
  rec.oninput = () => { p.recent = Number(rec.value); box.querySelector("#recentLbl").textContent = recentLbl(); };
  rec.onchange = () => savePrefs({ recent: Number(rec.value) });
  const adjR = box.querySelector("#pAdj");
  adjR.oninput = () => { p.adjacent = Number(adjR.value); box.querySelector("#adjLbl").textContent = adjLbl(); };
  adjR.onchange = () => savePrefs({ adjacent: Number(adjR.value) });
  const bub = box.querySelector("#pBubble");
  bub.oninput = () => { p.bubble = Number(bub.value); box.querySelector("#bubbleLbl").textContent = bubbleLbl(); };
  bub.onchange = () => savePrefs({ bubble: Number(bub.value) });
  renderRules();
  renderLook();
}

/* ---------------- Réglages : recherche automatique (faite par le serveur, même app fermée) ---------------- */
const hoursLbl = (h) => !h ? "Jamais" : h === 1 ? "1 h" : h === 24 ? "1 jour" : `${h} h`;
function renderAuto() {
  const box = $("#autoPref"), q = state.search; if (!box || !q) return;
  const when = !q.refreshHours ? "Recherche automatique coupée : seulement quand tu touches ↻."
    : `Le serveur cherche ${q.batch} contenus toutes les ${hoursLbl(q.refreshHours)}, et plus tôt si ta réserve passe sous 8, même si l’app est fermée.`;
  box.innerHTML = `<label>Recherche automatique</label>
    <p class="small">Chaque recherche consomme ton quota Claude : plus souvent et plus de contenus, c’est un fil plus frais mais un quota qui part plus vite.</p>
    <div class="seg" id="pHours" role="radiogroup" aria-label="Fréquence">${q.choices.map((h) => `<button type="button" role="radio" data-h="${h}" aria-checked="${h === q.refreshHours}">${hoursLbl(h)}</button>`).join("")}</div>
    <div class="mixrow"><span>Contenus par recherche</span><input type="range" id="pBatch" min="4" max="30" step="2" value="${q.batch}" aria-label="Contenus par recherche"><span class="mono" id="batchLbl">${q.batch}</span></div>
    <p class="small" id="autoLbl">${when}${q.lastRefresh ? ` Dernière recherche ${ago(q.lastRefresh)}.` : ""}</p>`;
  box.querySelectorAll("[data-h]").forEach((b) => (b.onclick = () => { q.refreshHours = Number(b.dataset.h); savePrefs({ refreshHours: q.refreshHours }); renderAuto(); }));
  const r = box.querySelector("#pBatch");
  r.oninput = () => (box.querySelector("#batchLbl").textContent = r.value);
  r.onchange = () => { q.batch = Number(r.value); savePrefs({ batch: q.batch }); renderAuto(); };
}

/* ---------------- Réglages : mes règles (mots-clés et sources) ---------------- */
const RULES = [
  ["blockedWords", "Mots-clés interdits", "Jamais de contenus sur ces sujets.", "ex. crypto"],
  ["blockedSources", "Sources bloquées", "Jamais de contenus de ces sites ou médias.", "ex. Medium"],
  ["pinnedSources", "Sources épinglées", "Suivies en priorité et remontées dans le fil.", "ex. Arrêt sur images"],
];
function renderRules() {
  const p = state.prefs; if (!p) return;
  $("#rulePrefs").innerHTML = RULES.map(([k, l, help, ph]) => `<div class="pref"><label>${l}</label><p class="small">${help}</p>
      <div class="themes">${(p[k] || []).map((v) => `<span>${esc(v)}<button aria-label="Retirer ${esc(v)}" data-rk="${k}" data-rv="${esc(v)}">×</button></span>`).join("")}</div>
      <form class="addtheme" data-rule="${k}"><input placeholder="${ph}" autocomplete="off" aria-label="${l}"><button class="btn ghost" type="submit">Ajouter</button></form></div>`).join("");
  $("#rulePrefs").querySelectorAll("[data-rk]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.rk; savePrefs({ [k]: p[k].filter((x) => x !== b.dataset.rv) }); renderRules();
  }));
  $("#rulePrefs").querySelectorAll("form[data-rule]").forEach((f) => (f.onsubmit = (e) => {
    e.preventDefault();
    const k = f.dataset.rule, v = f.querySelector("input").value.trim(); if (!v) return;
    if (!p[k].some((x) => x.toLowerCase() === v.toLowerCase())) savePrefs({ [k]: [...p[k], v] });
    renderRules(); $(`#rulePrefs form[data-rule="${k}"] input`).focus();
  }));
}

/* ---------------- Recherche ponctuelle ---------------- */
async function loadQuests() { try { state.quests = await api("/quests"); renderQuests(); } catch {} }
function renderQuests() {
  const box = $("#questList"); if (!box) return;
  const running = state.quests.some((q) => q.status === "running");
  $("#questForm button").disabled = running;
  box.innerHTML = state.quests.length ? state.quests.map((q) => {
    const items = q.items.filter((i) => i.status !== "toss" || i.id === state.justTossed);
    const head = `<div class="qhead"><div><b>${esc(q.q)}</b><span class="small"> · ${new Date(q.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}${q.tokens ? ` · ${fmtTok(q.tokens)} jetons` : ""}</span></div>
      ${q.status === "running" ? "" : `<button class="linkbtn" data-delq="${q.id}" aria-label="Effacer cette recherche">Effacer</button>`}</div>`;
    const body = q.status === "running" ? `<div class="waitbox"><span class="spinner"></span>L’IA cherche sur le web, une à trois minutes…</div>`
      : q.status === "error" ? `<div class="banner err">La recherche a échoué : ${esc(q.error)}</div>`
      : items.length ? `<div class="stream">${items.map(postHTML).join("")}</div>` : `<p class="small">Rien trouvé${q.found ? " d’autre" : ""}.</p>`;
    return `<section class="quest">${head}${body}</section>`;
  }).join("") : `<p class="small">Tes recherches ponctuelles apparaîtront ici. Elles ne créent pas de thème et ne changent pas ton fil.</p>`;
  box.querySelectorAll("[data-delq]").forEach((b) => (b.onclick = async () => { await api(`/quests/${b.dataset.delq}`, { method: "DELETE" }); loadQuests(); }));
}
$("#questForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#questIn").value.trim(); if (!q) return;
  try {
    const r = await api("/quests", { method: "POST", body: { q } });
    state.quests.unshift(r); $("#questIn").value = ""; renderQuests();
    state.status.questing = true; pollStatus();
  } catch (err) { toast(err.message); }
});
$("#questBtn").onclick = () => showTab("quest");
$("#questSeg").addEventListener("click", (e) => {
  const b = e.target.closest("[data-s]"); if (!b) return;
  state.questSeg = b.dataset.s;
  $("#questSeg").querySelectorAll("button").forEach((x) => x.setAttribute("aria-selected", x === b));
  $("#contentPane").hidden = state.questSeg !== "content"; $("#objectPane").hidden = state.questSeg !== "object";
});

/* ---------------- Recherche d'objets ---------------- */
let objPhoto = null; // data URL de la photo réduite, jamais enregistrée
const eur = (n) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? esc(u) : "#");
async function loadObjects() { try { state.objects = await api("/objects"); renderObjects(); } catch {} }
function offerHTML(o, budget) {
  const over = budget && o.price > budget;
  const meta = [o.site || o.merchant, o.kind, o.at && new Date(o.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })].filter(Boolean).join(" · ");
  return `<a class="offer" href="${safeUrl(o.url)}" target="_blank" rel="noopener noreferrer">
    ${o.image ? `<img src="${safeUrl(o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
    <span class="otxt"><b>${esc(o.title)}</b><span class="small">${esc(meta)}</span>${o.note ? `<span class="small">${esc(o.note)}</span>` : ""}</span>
    <span class="oprice${over ? " over" : ""}"${over ? ' title="Au-dessus de ton budget"' : ""}>${o.price ? eur(o.price) : "Voir"}</span></a>`;
}
function objectHTML(o) {
  const r = o.result, day = new Date(o.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const asked = [o.q && esc(o.q), o.photo && "photo", o.budget && `${eur(o.budget)} max`, day, o.tokens && `${fmtTok(o.tokens)} jetons`].filter(Boolean).join(" · ");
  const head = `<div class="qhead"><b>${esc(r?.name || o.q || "Photo")}</b>${o.status === "running" ? "" : `<button class="linkbtn" data-delo="${o.id}" aria-label="Effacer cette recherche">Effacer</button>`}</div><p class="small">${asked}</p>`;
  const links = o.links.length ? `<h3>Voir les annonces du moment</h3><div class="sitelinks">${o.links.map((l) => `<a href="${safeUrl(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join("")}</div>` : "";
  if (o.status === "running") return `<section class="quest objres">${head}<div class="waitbox"><span class="spinner"></span>Mora cherche l’objet, une à trois minutes…</div>${links}</section>`;
  if (o.status === "error") return `<section class="quest objres">${head}<div class="banner err">La recherche a échoué : ${esc(o.error)}</div>${links}</section>`;
  const [lo, hi] = r.priceUsed, used = lo && hi && lo !== hi ? `${eur(lo)} à ${eur(hi)}` : lo || hi ? eur(lo || hi) : "";
  const prices = [used && `Occasion : <b>${used}</b>`, r.priceNew && `Neuf : <b>${eur(r.priceNew)}</b>`].filter(Boolean).join(" · ");
  return `<section class="quest objres">${head}
    ${r.sure ? "" : `<p class="small">Mora n’est pas sûr du modèle exact.</p>`}${r.details ? `<p>${esc(r.details)}</p>` : ""}${prices ? `<p class="oprices">${prices} <span class="small">(ordre de prix)</span></p>` : ""}
    ${links}<p class="small">Mots-clés : ${esc(r.keywords)}${r.alternatives.length ? `. À essayer aussi : ${r.alternatives.map((a) => `<button class="linkbtn" data-alt="${esc(a)}">${esc(a)}</button>`).join(", ")}` : ""}</p>
    ${r.deals.length ? `<h3>Bons plans Dealabs</h3><p class="small">Un bon plan peut être terminé : vérifie sur la page.</p>${r.deals.map((d) => offerHTML(d, o.budget)).join("")}` : r.dealsOk ? "" : `<p class="small">Dealabs n’a pas répondu cette fois.</p>`}
    ${r.offers.length ? `<h3>Trouvé sur le web</h3><p class="small">Prix et disponibilité à vérifier : une annonce peut déjà être vendue.</p>${r.offers.map((d) => offerHTML(d, o.budget)).join("")}` : o.tokens ? `<p class="small">Aucune offre précise trouvée sur le web. Les boutons ci-dessus restent le plus sûr.</p>` : ""}</section>`;
}
function renderObjects() {
  $("#objForm button[type=submit]").disabled = state.objects.some((o) => o.status === "running");
  $("#objList").innerHTML = state.objects.map(objectHTML).join("") || `<p class="small">Tes recherches d’objets apparaîtront ici. Elles ne changent pas ton fil.</p>`;
}
$("#objList").addEventListener("click", async (e) => {
  const del = e.target.closest("[data-delo]"), alt = e.target.closest("[data-alt]");
  if (del) { try { await api(`/objects/${del.dataset.delo}`, { method: "DELETE" }); } catch (err) { toast(err.message); } loadObjects(); }
  if (alt) { $("#objIn").value = alt.dataset.alt; $("main").scrollTop = 0; $("#objIn").focus(); }
});
// Photo réduite à 1 280 px avant l'envoi : assez pour lire une étiquette, sans gaspiller de quota.
async function shrinkPhoto(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
function setPhoto(url) {
  objPhoto = url; $("#objPhoto").value = "";
  $("#objPreview").hidden = !url; $("#objPhotoLabel").textContent = url ? "Changer la photo" : "Ajouter une photo";
  if (url) $("#objPreview img").src = url; else $("#objPreview img").removeAttribute("src");
}
$("#objPhoto").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { setPhoto(await shrinkPhoto(f)); } catch { setPhoto(null); toast("Photo illisible. Essaie avec une image JPEG ou PNG."); }
});
$("#objPreview button").onclick = () => setPhoto(null);
$("#objForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#objIn").value.trim();
  if (!q && !objPhoto) return toast("Décris l’objet ou ajoute une photo.");
  try {
    const o = await api("/objects", { method: "POST", body: { q, budget: Number($("#objBudget").value) || 0, image: objPhoto } });
    state.objects.unshift(o); $("#objIn").value = ""; setPhoto(null); renderObjects();
    state.status.hunting = wasHunting = true; pollStatus();
  } catch (err) { toast(err.message); }
});

/* ---------------- Réglages : apparence ---------------- */
// Palettes définies dans themes.css (attribut data-palette). Pour en ajouter une : un bloc dans themes.css + une ligne ici.
const PALETTES = [
  ["lagune", "Lagune", "#0E6B6F"], ["mure", "Mûre", "#6E2A5E"], ["papier", "Papier", "#2340A0"],
  ["sauge", "Sauge", "#3D6A3F"], ["braise", "Braise", "#9A4A08"],
];
const MODES = [["auto", "Auto"], ["light", "Clair"], ["dark", "Sombre"]];
function applyLook() {
  const p = state.prefs; if (!p) return;
  const root = document.documentElement;
  if (p.mode && p.mode !== "auto") root.dataset.theme = p.mode; else delete root.dataset.theme;
  if (p.palette && p.palette !== "lagune") root.dataset.palette = p.palette; else delete root.dataset.palette;
  try { localStorage.setItem("mora-look", JSON.stringify({ mode: p.mode, palette: p.palette })); } catch {}
  const c = getComputedStyle(root).getPropertyValue("--theme-color").trim();
  if (c) document.querySelector('meta[name="theme-color"]').setAttribute("content", c);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", applyLook);
function renderLook() {
  const p = state.prefs; if (!p) return;
  $("#lookPrefs").innerHTML = `
    <div class="pref"><label>Clair ou sombre</label>
      <div class="seg" role="radiogroup">${MODES.map(([k, l]) => `<button role="radio" aria-checked="${p.mode === k}" data-mode="${k}">${l}</button>`).join("")}</div></div>
    <div class="pref"><label class="switch"><input type="checkbox" id="pAutoplay"${p.autoplay !== false ? " checked" : ""}><span>Lecture auto des vidéos</span></label>
      <p class="small">YouTube et Vimeo se lancent en muet quand la vidéo est à l’écran. Touche le lecteur pour mettre le son.</p></div>
    <div class="pref"><label>Couleurs</label>
      <div class="palettes" role="radiogroup">${PALETTES.map(([k, l, c]) => `<button role="radio" aria-checked="${(p.palette || "lagune") === k}" data-pal="${k}"><span class="sw" style="background:${c}"></span>${l}</button>`).join("")}</div></div>`;
  $("#pAutoplay").onchange = (e) => { savePrefs({ autoplay: e.target.checked }); pickVideo(); };
  $("#lookPrefs").querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { savePrefs({ mode: b.dataset.mode }); applyLook(); renderLook(); }));
  $("#lookPrefs").querySelectorAll("[data-pal]").forEach((b) => (b.onclick = () => { savePrefs({ palette: b.dataset.pal }); applyLook(); renderLook(); }));
}

/* ---------------- Réglages : masqués ---------------- */
// « vers 16 h 30 », ou « demain vers 8 h 00 »
const atTime = (iso) => { const d = new Date(iso), t = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ");
  return (d.toDateString() === new Date().toDateString() ? "vers " : d.getDate() === new Date(Date.now() + 86400e3).getDate() ? "demain vers " : `le ${d.toLocaleDateString("fr-FR")} vers `) + t; };
const agoDays = (iso) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86400e3); return d < 1 ? "aujourd’hui" : d === 1 ? "hier" : `il y a ${d} j`; };
async function loadHidden() { try { state.hidden = await api("/hidden"); renderHidden(); } catch {} }
function renderHidden() {
  const box = $("#hiddenList");
  box.innerHTML = state.hidden.length
    ? state.hidden.map((h) => `<div class="hid"><div class="meta"><a class="t" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">${esc(h.title)}</a>
        <span class="src"><span class="chip">${esc(h.theme)}</span>${esc(h.source)} · masqué ${agoDays(h.decidedAt)}</span></div>
        <button class="btn ghost" data-restore="${h.id}">Remettre</button></div>`).join("")
    : `<p class="small">Rien de masqué ces 15 derniers jours.</p>`;
  box.querySelectorAll("[data-restore]").forEach((b) => (b.onclick = async () => {
    try {
      await api(`/items/${b.dataset.restore}/restore`, { method: "POST" });
      const r = await api("/stream"); state.stream = r.items; state.status = r;
      renderStream(); loadHidden(); loadThemes(); toast("Remis dans ton fil");
    } catch (e) { toast(e.message); }
  }));
}

/* ---------------- Stats ---------------- */
async function loadStats() {
  try { renderStats(await api("/stats")); } catch (e) { $("#stats").innerHTML = `<p class="small">${esc(e.message)}</p>`; }
  try { renderUsage(await api("/usage")); } catch (e) { $("#usage").innerHTML = `<p class="small">${esc(e.message)}</p>`; }
}

/* ---------------- Stats : consommation de l'IA ---------------- */
// Jetons : « 850 », « 12,4 k », « 1,3 M ».
function fmtTok(n) {
  n = n || 0;
  const f = (v, d) => v.toLocaleString("fr-FR", { maximumFractionDigits: d });
  return n < 1000 ? f(n, 0) : n < 1e6 ? `${f(n / 1e3, n < 1e4 ? 1 : 0)} k` : `${f(n / 1e6, 1)} M`;
}
const fmtCost = (c) => (c || 0) < 0.01 ? (c ? "< 0,01 $" : "0 $") : `${(c).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
const KIND_LABEL = { fil: "Fil", ponctuelle: "Recherche ponctuelle", objet: "Recherche d’objet", traduction: "Traduction des titres" };
function renderUsage(u) {
  const box = $("#usage"); if (!box) return;
  const sub = u.backend === "claude-code"
    ? "Jetons consommés par l’IA pour chercher tes contenus. Avec Claude Code, c’est compté dans les limites de ton abonnement Claude : le coût en dollars est l’équivalent au tarif de l’API, à titre indicatif."
    : u.backend === "api" ? "Jetons consommés par l’IA pour chercher tes contenus. Coût estimé au tarif public de l’API (recherches web comprises)."
    : "En mode démo, aucune recherche n’appelle Claude.";
  if (!u.all.calls) { box.innerHTML = `<p class="small">${sub}</p><p class="small">Pas encore de recherche enregistrée. La consommation s’affichera ici après la prochaine.</p>`; return; }
  const tile = (label, s) => `<div class="tile"><b>${fmtTok(s.tokens)}</b><span>${label}</span><span class="mono">${fmtCost(s.cost)}</span></div>`;
  const tiles = `<div class="tiles">${tile("Aujourd’hui", u.today)}${tile("7 jours", u.week)}${tile("30 jours", u.month)}${tile("Depuis le début", u.all)}</div>`;
  // Une barre par jour, 30 jours.
  const max = Math.max(1, ...u.days.map((d) => d.tokens));
  const chart = `<div class="ubars">${u.days.map((d) => {
      const kinds = Object.entries(d.byKind).map(([k, v]) => `${KIND_LABEL[k] || k} ${fmtTok(v)}`).join(", ");
      const date = new Date(d.day + "T12:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
      return `<span title="${esc(date)} : ${d.tokens ? `${fmtTok(d.tokens)} jetons, ${d.calls} appel${d.calls > 1 ? "s" : ""} (${esc(kinds)}), ${fmtCost(d.cost)}` : "rien"}"><i style="height:${d.tokens ? Math.max(4, (d.tokens / max) * 100) : 0}%"></i></span>`;
    }).join("")}</div><div class="ends small"><span>il y a 30 jours</span><span>max ${fmtTok(max)} / jour</span><span>aujourd’hui</span></div>`;
  // Par type d'appel, sur 30 jours : moyenne par recherche et par contenu ajouté.
  const kinds = Object.entries(u.byKind).map(([k, b]) => `<div class="ukind"><b>${esc(KIND_LABEL[k] || k)}</b>
      <span class="small">${b.calls} appel${b.calls > 1 ? "s" : ""} · ${fmtTok(b.tokens / b.calls)} jetons en moyenne${b.added ? ` · ${fmtTok(b.tokens / b.added)} par contenu ajouté` : ""} · ${fmtCost(b.cost)}</span></div>`).join("");
  const M = u.month;
  const split = M.tokens ? `<p class="small">Sur 30 jours : ${fmtTok(M.input)} en entrée, ${fmtTok(M.cacheRead + M.cacheWrite)} via le cache, ${fmtTok(M.output)} en sortie, ${M.searches} recherches web.</p>` : "";
  const rows = u.recent.map((e) => `<div class="urow">
      <span class="when small">${new Date(e.at).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}<br>${new Date(e.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>
      <span class="what"><b>${esc(KIND_LABEL[e.kind] || e.kind)}</b><span class="small">${esc(e.label)}</span><span class="small">${[e.searches && `${e.searches} rech. web`, e.added != null && `${e.added} ajouté${e.added > 1 ? "s" : ""}`, e.ms && `${Math.round(e.ms / 1000)} s`].filter(Boolean).join(" · ")}</span></span>
      <span class="num mono" title="Entrée ${fmtTok(e.input)} · cache ${fmtTok(e.cacheRead + e.cacheWrite)} · sortie ${fmtTok(e.output)}${e.model ? " · " + esc(e.model) : ""}">${fmtTok(e.tokens)}<span class="small">${fmtCost(e.cost)}</span></span>
    </div>`).join("");
  box.innerHTML = `<p class="small">${sub}</p>${tiles}
    <div class="block">${chart}</div>
    <div class="block">${kinds}${split}</div>
    <h2 class="h3">Derniers appels</h2><div class="block ulist">${rows}</div>`;
}
function renderStats(st) {
  const T = st.totals;
  $("#statsCount").textContent = `${T.decisions} choix`;
  const tiles = [["Vus", T.seen], ["J’aime", T.liked], ["Gardés", T.kept], ["Masqués", T.tossed]]
    .map(([l, v]) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`).join("");
  // Centres d'intérêt : poids appris (0,1 à 2) + compteurs.
  const themes = [...st.themes].sort((a, b) => b.weight - a.weight);
  const bars = themes.map((t) => `<div class="ibar"><div class="row"><span class="nm">${esc(t.theme)}</span>
      <span class="mono">${t.weight > 1.05 ? "↑" : t.weight < 0.95 ? "↓" : "="} ${t.weight.toFixed(2)}</span></div>
      <span class="track"><span class="fill${t.weight < 0.8 ? " low" : ""}" style="width:${(t.weight / 2) * 100}%"></span></span>
      <span class="small">${t.liked} j’aime · ${t.kept} gardés · ${t.tossed} masqués · ${t.seen} vus</span></div>`).join("");
  // Heatmap thème × format : intensité = contenus aimés ou gardés.
  const max = Math.max(1, ...st.grid.flat().map((c) => c.pos));
  const fl = TYPE_LABEL;
  const heat = `<div class="heat" style="grid-template-columns:minmax(70px,1.3fr) repeat(${st.formats.length},1fr)">
      <span></span>${st.formats.map((f) => `<span class="hd">${fl[f]}</span>`).join("")}
      ${st.themes.map((t, r) => `<span class="rl">${esc(t.theme)}</span>${st.grid[r].map((c, k) => {
        const a = c.pos ? Math.round(18 + (c.pos / max) * 82) : 0;
        const bg = c.pos ? `color-mix(in srgb, var(--accent) ${a}%, var(--sunk))` : c.toss ? `color-mix(in srgb, var(--toss) 22%, var(--sunk))` : "var(--sunk)";
        const ink = a > 55 ? "var(--accent-ink)" : "var(--ink)";
        return `<span class="cell" style="background:${bg};color:${ink}" title="${esc(t.theme)} · ${fl[st.formats[k]]} : ${c.pos} aimés ou gardés, ${c.toss} masqués, ${c.seen} vus">${c.pos || (c.toss ? "–" : "")}</span>`;
      }).join("")}`).join("")}</div>
    <p class="small">Plus la case est foncée, plus tu as aimé ou gardé ce thème dans ce format. Une case rosée : surtout masqué.</p>`;
  // Activité des 12 dernières semaines (une colonne par semaine, lundi en haut).
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - ((today.getDay() + 6) % 7) - 7 * 11);
  const vals = []; for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) vals.push([d.toISOString().slice(0, 10), st.days[d.toISOString().slice(0, 10)] || 0]);
  const amax = Math.max(1, ...vals.map((v) => v[1]));
  const act = `<div class="cal">${vals.map(([d, v]) => `<span title="${new Date(d).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} : ${v} choix" style="background:${v ? `color-mix(in srgb, var(--accent) ${Math.round(25 + (v / amax) * 75)}%, var(--sunk))` : "var(--sunk)"}"></span>`).join("")}</div>
    <div class="ends small"><span>il y a 12 semaines</span><span>aujourd’hui</span></div>`;
  const W = st.weights.type || {};
  const fbars = Object.keys(fl).map((t) => { const v = W[t] ?? 1; return `<div class="bar"><span>${fl[t]}</span><span class="track"><span class="fill${v < 0.85 ? " low" : ""}" style="width:${(v / 1.7) * 100}%"></span></span><span class="v mono">${v.toFixed(2)}</span></div>`; }).join("");
  const L = st.language;
  const lang = L.known ? `<p class="small">${Math.round((L.native / L.known) * 100)} % des contenus vus sont nativement en ${esc((LANG_FR[L.lang] || L.lang).toLowerCase())} (sur ${L.known} dont la langue est connue).</p>` : "";
  $("#stats").innerHTML = `<div class="tiles">${tiles}</div>
    <h2 class="h3">Tes centres d’intérêt</h2><div class="block">${bars || '<p class="small">Ajoute des thèmes dans Réglages.</p>'}</div>
    <h2 class="h3">Thèmes × formats</h2><div class="block">${st.themes.length ? heat : '<p class="small">Pas encore de données.</p>'}</div>
    <h2 class="h3">Ton activité</h2><div class="block">${act}</div>
    <h2 class="h3">Formats appris</h2><div class="block"><div class="bars">${fbars}</div>${lang}</div>`;
}

async function refreshStatus() { try { state.status = await api("/status"); renderStream(); renderThemes(); } catch {} }

/* ---------------- Onglets ---------------- */
function showTab(v) {
  document.querySelectorAll("nav.tabs button").forEach((x) => x.setAttribute("aria-selected", x.dataset.v === v));
  ["tri", "feed", "stats", "themes", "quest"].forEach((k) => ($("#v-" + k).hidden = k !== v));
  $("#questBtn").setAttribute("aria-pressed", v === "quest");
  if (playing?.closest(".view")?.hidden) stopVideo(playing); // pas de son qui continue dans un onglet caché
  pickVideo();
  $("main").scrollTop = 0;
  if (v === "tri") checkSentinel();
  if (v === "themes") { loadAccount(); loadHidden(); loadMe(); loadDirect(); }
  if (v === "stats") loadStats();
  if (v === "feed" && state.keptSeg === "liked") loadLiked();
  if (v === "quest") { loadQuests(); loadObjects(); setTimeout(() => $(state.questSeg === "object" ? "#objIn" : "#questIn").focus(), 50); }
}
document.querySelectorAll("nav.tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.v)));

/* ---------------- Compte Claude ---------------- */
let acct = null, acctTimer = null, wasLoggedIn = null;
async function loadAccount() {
  try { acct = await api("/account"); } catch (e) { acct = { error: e.message }; }
  renderAccount();
  if (wasLoggedIn === false && acct.loggedIn) onConnected();
  wasLoggedIn = !!acct.loggedIn;
  clearTimeout(acctTimer);
  if (["starting", "waiting", "checking"].includes(acct.login?.state)) acctTimer = setTimeout(loadAccount, 2000);
}
async function onConnected() {
  try {
    const r = await api("/account/connected", { method: "POST" });
    state.status = r;
    state.stream = state.stream.filter((p) => !(p.demo && p.status === "shown"));
    renderStream(); renderThemes();
    toast("Compte connecté, première recherche lancée");
    pollStatus();
  } catch (e) { toast(e.message); }
}
async function connectAccount() {
  try { await api("/account/login", { method: "POST" }); } catch (e) { toast(e.message); }
  loadAccount();
}
let acctSig = "";
function renderAccount() {
  const box = $("#accountBlock"); if (!box || !acct) return;
  const a = acct, L = a.login || {};
  const sig = JSON.stringify([a.error, a.backend, a.installed, a.loggedIn, a.email, L.state, L.url, L.error]);
  if (sig === acctSig) return; // ne pas effacer le code en cours de saisie
  acctSig = sig;
  let h = "";
  if (a.error) h = `<div class="state"><span class="dot err"></span>Impossible de lire l’état du compte</div><p class="small">${esc(a.error)}</p>`;
  else if (a.backend === "api") h = `<div class="state"><span class="dot ok"></span>Recherche via une clé API</div><p class="small">La clé est lue dans le fichier .env. Retire-la pour utiliser ton abonnement Claude.</p>`;
  else if (!a.installed) h = `<div class="state"><span class="dot err"></span>Claude Code introuvable</div><p class="small">Lance <code>npm install</code> dans le dossier de l’app, puis relance-la.</p>`;
  else if (a.loggedIn) h = `<div class="state"><span class="dot ok"></span>Compte Claude connecté</div>
      <p class="small">${a.email ? esc(a.email) + " · " : ""}${a.subscription ? "abonnement " + esc(a.subscription) + " · " : ""}Les recherches comptent dans les limites de ton abonnement.</p>
      <div class="row2"><button class="btn ghost" id="acLogout">Déconnecter</button></div>`;
  else if (L.state === "waiting") h = `<div class="state"><span class="dot wait"></span>Connexion en cours</div>
      <ol><li><a class="btn" href="${esc(L.url)}" target="_blank" rel="noopener noreferrer">Ouvrir la page de connexion Claude</a></li>
        <li>Connecte-toi avec ton compte Claude et autorise l’accès.</li>
        <li>Copie le code affiché à la fin, puis colle-le ici :</li></ol>
      <form class="codeRow" id="acCodeForm"><input id="acCode" placeholder="Colle le code ici" autocomplete="off" spellcheck="false"><button class="btn" type="submit">Valider</button></form>
      <div class="row2"><button class="btn ghost" id="acCancel" type="button">Annuler</button></div>`;
  else if (L.state === "starting" || L.state === "checking") h = `<div class="state"><span class="dot wait"></span>${L.state === "checking" ? "Vérification du code…" : "Préparation de la connexion…"}</div>`;
  else h = `<div class="state"><span class="dot"></span>Compte Claude non connecté</div>
      <p class="small">Mora utilise ton abonnement Claude (Pro ou Max) pour chercher des contenus sur le web. Aucune clé API, aucun paiement en plus.</p>
      ${L.state === "error" ? `<div class="banner err">${esc(L.error)}</div>` : ""}
      <div class="row2"><button class="btn" id="acLogin">${L.state === "error" ? "Réessayer" : "Connecter mon compte Claude"}</button></div>`;
  box.innerHTML = `<div class="acct">${h}</div>`;
  const on = (id, ev, fn) => { const el = box.querySelector(id); if (el) el.addEventListener(ev, fn); };
  on("#acLogin", "click", connectAccount);
  on("#acCancel", "click", async () => { await api("/account/cancel", { method: "POST" }); loadAccount(); });
  on("#acLogout", "click", async () => { await api("/account/logout", { method: "POST" }); wasLoggedIn = false; loadAccount(); refreshStatus(); toast("Compte déconnecté"); });
  on("#acCodeForm", "submit", async (e) => {
    e.preventDefault();
    try { await api("/account/code", { method: "POST", body: { code: $("#acCode").value } }); } catch (err) { toast(err.message); }
    loadAccount();
  });
}

/* ---------------- Compte Mora (connexion, mot de passe, comptes) ---------------- */
let me = null;
async function loadMe() {
  try { me = await api("/auth/me"); } catch { me = null; }
  renderMe();
  if (me?.user?.admin) loadUsers(); else $("#usersSection").hidden = true;
}
function renderMe() {
  const box = $("#meBlock");
  if (!me?.enabled || !me.user) { box.hidden = true; return; }
  box.hidden = false;
  const u = me.user;
  box.innerHTML = `<div class="state"><span class="dot ok"></span><span>Connecté·e : <b>${esc(u.username)}</b>${u.admin ? ` <span class="tag">admin</span>` : ""}</span></div>
    <div class="row2"><button class="btn ghost" id="meLogout" type="button">Se déconnecter</button><button class="btn ghost" data-open="mePw" type="button">Mot de passe</button><button class="btn ghost" data-open="meMail" type="button">Adresse mail</button></div>
    <form class="pwform" id="mePw" hidden>
      <input name="current" type="password" autocomplete="current-password" placeholder="Mot de passe actuel" required>
      <input name="password" type="password" autocomplete="new-password" placeholder="Nouveau mot de passe (10 caractères min.)" required minlength="10">
      <input name="password2" type="password" autocomplete="new-password" placeholder="Confirme le nouveau mot de passe" required minlength="10">
      <div class="row2"><button class="btn" type="submit">Enregistrer</button></div>
      <p class="small">Tes autres appareils seront déconnectés.</p>
    </form>
    <form class="pwform" id="meMail" hidden>
      <input name="email" type="email" autocomplete="email" placeholder="Nouvelle adresse mail" required>
      <input name="current" type="password" autocomplete="current-password" placeholder="Mot de passe actuel" required>
      <div class="row2"><button class="btn" type="submit">Changer d’adresse</button></div>
      <p class="small">C’est l’adresse avec laquelle tu te connectes. Aucun mail n’est envoyé.</p>
    </form>
    <div class="twofa">
      <div class="state"><span class="dot ${u.totp ? "ok" : ""}"></span>Double authentification ${u.totp ? "activée" : "désactivée"}</div>
      ${u.totp
        ? `<p class="small">À chaque connexion, Mora demande le code de ton application d’authentification. Codes de secours restants : ${me.recoveryLeft ?? 0}.</p>
           <div class="row2"><button class="btn ghost" data-open="meRec" type="button">Nouveaux codes de secours</button><button class="btn ghost" data-open="meOff" type="button">Désactiver</button></div>
           <form class="pwform" id="meRec" hidden><input name="password" type="password" autocomplete="current-password" placeholder="Ton mot de passe" required><div class="row2"><button class="btn" type="submit">Générer</button></div><p class="small">Les anciens codes ne marcheront plus.</p></form>
           <form class="pwform" id="meOff" hidden><input name="password" type="password" autocomplete="current-password" placeholder="Ton mot de passe" required><div class="row2"><button class="btn danger" type="submit">Désactiver la double authentification</button></div></form>`
        : `<p class="small">Protège ton compte avec une application comme Google Authenticator, Microsoft Authenticator, Aegis ou 1Password : en plus du mot de passe, il faudra le code à 6 chiffres affiché sur ton téléphone.</p>
           <div class="row2"><button class="btn" id="meTotpStart" type="button">Activer</button></div>`}
      <div id="meTotp"></div>
    </div>
    ${me.sessions > 1 ? `<p class="small">Connecté·e sur ${me.sessions} appareils. <button class="linkbtn" id="meLogoutAll" type="button">Déconnecter partout</button></p>` : ""}`;
  const logout = async (everywhere) => { try { await api("/auth/logout", { method: "POST", body: { everywhere } }); } catch {} location.replace("/login"); };
  const on = (sel, ev, fn) => { const el = box.querySelector(sel); if (el) el.addEventListener(ev, fn); };
  on("#meLogout", "click", () => logout(false));
  on("#meLogoutAll", "click", () => logout(true));
  box.querySelectorAll("[data-open]").forEach((b) => (b.onclick = () => {
    const f = box.querySelector("#" + b.dataset.open); f.hidden = !f.hidden; if (!f.hidden) f.querySelector("input").focus();
  }));
  on("#mePw", "submit", async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.password.value !== f.password2.value) return toast("Les deux mots de passe ne sont pas identiques.");
    try { await api("/auth/password", { method: "POST", body: { current: f.current.value, password: f.password.value } }); toast("Mot de passe changé"); loadMe(); }
    catch (err) { toast(err.message); }
  });
  on("#meMail", "submit", async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api("/auth/email", { method: "POST", body: { email: f.email.value, current: f.current.value } }); toast("Adresse mail changée"); loadMe(); }
    catch (err) { toast(err.message); }
  });
  const showRecovery = (codes) => {
    box.querySelector("#meTotp").innerHTML = `<div class="banner recov"><b>Tes codes de secours</b><p class="small">Chacun permet de te connecter une fois sans ton téléphone. Garde-les en lieu sûr (gestionnaire de mots de passe, papier) : ils ne seront plus affichés.</p>
      <pre class="codes">${codes.map(esc).join("\n")}</pre><div class="row2"><button class="btn ghost" id="recCopy" type="button">Copier</button><button class="btn" id="recDone" type="button">C’est noté</button></div></div>`;
    box.querySelector("#recCopy").onclick = () => navigator.clipboard?.writeText(codes.join("\n")).then(() => toast("Codes copiés"));
    box.querySelector("#recDone").onclick = () => loadMe();
  };
  on("#meRec", "submit", async (e) => {
    e.preventDefault();
    try { const r = await api("/auth/totp/recovery", { method: "POST", body: { password: e.target.password.value } }); e.target.hidden = true; showRecovery(r.recovery); }
    catch (err) { toast(err.message); }
  });
  on("#meOff", "submit", async (e) => {
    e.preventDefault();
    try { await api("/auth/totp/disable", { method: "POST", body: { password: e.target.password.value } }); toast("Double authentification désactivée"); loadMe(); }
    catch (err) { toast(err.message); }
  });
  on("#meTotpStart", "click", async () => {
    let r; try { r = await api("/auth/totp/start", { method: "POST" }); } catch (err) { return toast(err.message); }
    const t = box.querySelector("#meTotp");
    t.innerHTML = `<ol class="totpsteps">
        <li>Ouvre ton application d’authentification et scanne ce QR code :<div class="qr">${r.svg}</div>
          <span class="small">Sur ce téléphone ? <a href="${esc(r.uri)}">Ouvre-le directement</a>, ou saisis la clé à la main : <code>${esc(r.secret)}</code></span></li>
        <li>Tape le code à 6 chiffres qu’elle affiche :
          <form class="codeRow" id="totpForm"><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" required><button class="btn" type="submit">Activer</button></form></li>
      </ol>`;
    box.querySelector("#meTotpStart").hidden = true;
    const f = t.querySelector("#totpForm");
    f.code.focus();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const res = await api("/auth/totp/enable", { method: "POST", body: { code: f.code.value } }); me.user.totp = true; toast("Double authentification activée"); showRecovery(res.recovery); }
      catch (err) { toast(err.message); }
    };
  });
}

let users = [];
async function loadUsers() {
  try { users = await api("/users"); } catch { return; }
  $("#usersSection").hidden = false;
  renderUsers();
}
function renderUsers() {
  const box = $("#usersBlock");
  box.innerHTML = `<div class="users">${users.map((u) => `<div class="user">
      <span class="who"><b>${esc(u.username)}</b><span class="small">${u.admin ? "administrateur · " : ""}${u.totp ? "double auth. · " : ""}créé le ${new Date(u.createdAt).toLocaleDateString("fr-FR")}${u.usage30?.calls ? ` · ${fmtTok(u.usage30.tokens)} jetons sur 30 j (${fmtCost(u.usage30.cost)})` : ""}</span></span>
      <span class="uacts"><button class="btn ghost" data-pw="${esc(u.id)}" type="button">Mot de passe</button><button class="btn ghost" data-mail="${esc(u.id)}" type="button">Adresse</button>${u.totp && u.id !== me.user.id ? `<button class="btn ghost" data-totp="${esc(u.id)}" type="button">Retirer 2FA</button>` : ""}${u.id === me.user.id ? "" : `<button class="btn ghost" data-adm="${esc(u.id)}" type="button">${u.admin ? "Retirer admin" : "Admin"}</button><button class="btn danger" data-del="${esc(u.id)}" type="button">Supprimer</button>`}</span>
    </div>`).join("")}</div>
    <form class="userform" id="userAdd">
      <b>Ajouter un compte</b>
      <input name="username" type="email" placeholder="Adresse mail" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="254">
      <input name="password" type="password" placeholder="Mot de passe provisoire (10 caractères min.)" autocomplete="new-password" required minlength="10">
      <label class="chk"><input type="checkbox" name="admin"> Administrateur (peut gérer les comptes)</label>
      <div class="row2"><button class="btn" type="submit">Créer le compte</button></div>
      <p class="small">Donne l’adresse et le mot de passe à la personne : elle pourra le changer dans ses Réglages, activer la double authentification, puis connecter son propre compte Claude.</p>
    </form>`;
  const byId = (id) => users.find((u) => u.id === id);
  box.querySelectorAll("[data-pw]").forEach((b) => (b.onclick = async () => {
    const u = byId(b.dataset.pw);
    const pw = prompt(`Nouveau mot de passe pour ${u.username} (10 caractères minimum) :`);
    if (!pw) return;
    try { await api(`/users/${u.id}`, { method: "PATCH", body: { password: pw } }); toast("Mot de passe changé"); } catch (e) { toast(e.message); }
  }));
  box.querySelectorAll("[data-mail]").forEach((b) => (b.onclick = async () => {
    const u = byId(b.dataset.mail);
    const v = prompt(`Nouvelle adresse mail de connexion pour ${u.username} :`, u.username.includes("@") ? u.username : "");
    if (!v) return;
    try { await api(`/users/${u.id}`, { method: "PATCH", body: { username: v } }); toast("Adresse changée"); loadUsers(); loadMe(); } catch (e) { toast(e.message); }
  }));
  box.querySelectorAll("[data-totp]").forEach((b) => (b.onclick = async () => {
    const u = byId(b.dataset.totp);
    if (!confirm(`Retirer la double authentification de « ${u.username} » ? (par exemple s’il a perdu son téléphone) Il pourra la réactiver dans ses Réglages.`)) return;
    try { await api(`/users/${u.id}`, { method: "PATCH", body: { totp: false } }); toast("Double authentification retirée"); loadUsers(); } catch (e) { toast(e.message); }
  }));
  box.querySelectorAll("[data-adm]").forEach((b) => (b.onclick = async () => {
    const u = byId(b.dataset.adm);
    try { await api(`/users/${u.id}`, { method: "PATCH", body: { admin: !u.admin } }); loadUsers(); } catch (e) { toast(e.message); }
  }));
  box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    const u = byId(b.dataset.del);
    if (!confirm(`Supprimer le compte « ${u.username} » ? Son fil, ses gardés et sa connexion Claude seront effacés.`)) return;
    try { await api(`/users/${u.id}`, { method: "DELETE" }); toast("Compte supprimé"); loadUsers(); } catch (e) { toast(e.message); }
  }));
  box.querySelector("#userAdd").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await api("/users", { method: "POST", body: { username: f.username.value, password: f.password.value, admin: f.admin.checked } }); toast("Compte créé"); loadUsers(); }
    catch (err) { toast(err.message); }
  };
}

/* ---------------- Démarrage ---------------- */
(async () => {
  try {
    const r = await api("/stream");
    state.stream = r.items; state.status = r;
    renderStream();
    await Promise.all([loadKept(), loadThemes(), loadAccount(), loadPrefs(), loadHidden(), loadQuests(), loadObjects(), loadMe()]);
    checkSentinel();
    if (r.refreshing || r.translating || r.questing || r.hunting) { wasQuesting = !!r.questing; wasHunting = !!r.hunting; pollStatus(); }
  } catch (e) {
    $("#stream").innerHTML = `<div class="empty-stream">Impossible de joindre le serveur Mora. Vérifie qu’il tourne (<code>npm start</code>).</div>`;
  }
})();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => {});

// Filet de sécurité : si le serveur a une version plus récente que cette page (cache d'un navigateur,
// de l'app installée ou d'un reverse proxy), on vide les caches et on recharge une fois.
const PAGE_VERSION = document.querySelector('meta[name="mora-version"]')?.content;
async function checkVersion(serverVersion) {
  if (!serverVersion || !PAGE_VERSION || serverVersion === PAGE_VERSION) return;
  const key = "mora-reloaded-for";
  try { if (sessionStorage.getItem(key) === serverVersion) return; sessionStorage.setItem(key, serverVersion); } catch {}
  try {
    for (const r of (await navigator.serviceWorker?.getRegistrations()) || []) await r.unregister();
    for (const k of (await caches?.keys()) || []) await caches.delete(k);
  } catch {}
  location.reload();
}

/* ---------------- Réglages : sources directes et connexions ---------------- */
async function loadDirect() {
  try { renderDirect(await api("/sources")); } catch (e) { $("#directBlock").innerHTML = `<p class="small">${esc(e.message)}</p>`; }
}
function renderDirect(d) {
  const box = $("#directBlock");
  const opts = d.themes.map((t) => `<option>${esc(t)}</option>`).join("");
  box.innerHTML = `<div class="themes">${d.sources.map((s) => `<span title="Rangé dans ${esc(s.theme)}">${esc(s.label)} <small class="muted">→ ${esc(s.theme)}</small><button aria-label="Retirer ${esc(s.label)}" data-k="${esc(s.key)}">×</button></span>`).join("") || `<p class="small">Aucune source pour l’instant.</p>`}</div>
    <form class="direct-form" id="directForm">
      <select id="dKind" aria-label="Réseau"><option value="reddit">Reddit</option><option value="youtube">YouTube</option></select>
      <input id="dIn" placeholder="ex. AskHistorians" autocomplete="off" aria-label="Subreddit ou chaîne">
      <select id="dTheme" aria-label="Thème">${opts}</select>
      <button class="btn" type="submit">Ajouter</button></form>
    ${d.error ? `<p class="small">Dernier souci : ${esc(d.error.message)}</p>` : d.at ? `<p class="small">Dernière passe : ${new Date(d.at).toLocaleString("fr-FR")}.</p>` : ""}`;
  $("#dKind").onchange = (e) => ($("#dIn").placeholder = e.target.value === "reddit" ? "ex. AskHistorians" : "@pseudo ou lien de la chaîne");
  box.querySelectorAll("[data-k]").forEach((b) => (b.onclick = async () => { try { renderDirect(await api(`/sources/${encodeURIComponent(b.dataset.k)}`, { method: "DELETE" })); toast("Source retirée"); } catch (e) { toast(e.message); } }));
  $("#directForm").onsubmit = async (e) => {
    e.preventDefault(); const v = $("#dIn").value.trim(); if (!v) return;
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "…";
    try { const r = await api("/sources", { method: "POST", body: { kind: $("#dKind").value, input: v, theme: $("#dTheme").value } }); renderDirect(r); toast(`${r.added.label} ajoutée : ses nouveautés arrivent dans ton fil.`); }
    catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Ajouter"; }
  };
  renderLinks(d.links);
}
function renderLinks(links) {
  const r = links?.reddit, box = $("#linksBlock");
  box.innerHTML = `<div class="pref"><label>Reddit</label>
    <p class="small">${r ? (r.from === "env" ? `Connecté par la configuration du serveur (${esc(r.id)}).` : `Connecté (${esc(r.id)}).`) : "Pas connecté. Reddit peut bloquer l’accès sans clé : connecte-le si tes sources Reddit ne donnent rien."}</p>
    ${r?.from === "app" ? `<button class="btn ghost" id="lkOff" type="button">Déconnecter Reddit</button>` : ""}
    <details ${r ? "" : "open"}><summary class="small">${r ? "Changer les identifiants" : "Connecter Reddit (5 minutes, gratuit)"}</summary>
      <ol class="small"><li>Ouvre <a href="https://www.reddit.com/prefs/apps" target="_blank" rel="noopener">reddit.com/prefs/apps</a> et clique « create another app ».</li>
      <li>Nom : Mora. Type : <b>script</b>. Adresse de redirection : <code>http://localhost</code>.</li>
      <li>Copie l’identifiant (sous le nom de l’appli) et le secret ici.</li></ol>
      <form class="addtheme" id="lkForm"><input id="lkId" placeholder="identifiant" autocomplete="off"><input id="lkSecret" type="password" placeholder="secret" autocomplete="off"><button class="btn" type="submit">Connecter</button></form></details></div>
    <div class="pref"><label>YouTube</label><p class="small">Rien à connecter : les chaînes se lisent par leurs flux publics.</p></div>`;
  const save = async (body) => renderLinks(await api("/links", { method: "PATCH", body }));
  const off = $("#lkOff"); if (off) off.onclick = () => save({ reddit: null }).then(() => toast("Reddit déconnecté")).catch((e) => toast(e.message));
  $("#lkForm").onsubmit = async (e) => {
    e.preventDefault(); const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Vérification…";
    try { await save({ reddit: { id: $("#lkId").value, secret: $("#lkSecret").value } }); toast("Reddit connecté"); }
    catch (err) { toast(err.message); btn.disabled = false; btn.textContent = "Connecter"; }
  };
}
