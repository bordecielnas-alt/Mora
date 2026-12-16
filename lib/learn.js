// Apprentissage silencieux : des poids par thème, format et source,
// ajustés à chaque « j'aime », « garder » ou « pas pour moi ».
import { OUTSIDE } from "./store.js";

const STEP = { theme: 0.18, type: 0.08, source: 0.12 };
const BOUNDS = { theme: [0.1, 2], type: [0.3, 1.7], source: [0.3, 1.8] };

const clamp = (v, [lo, hi]) => Math.max(lo, Math.min(hi, v));

export const LIKE_FACTOR = 0.4; // un « j'aime » compte nettement moins qu'un « garder » (avant : 0,6)

export function learn(state, item, sign, factor = 1, kinds = ["theme", "type", "source"]) {
  const w = state.weights;
  const bump = (kind, key, k = 1) => {
    if (!key || !kinds.includes(kind)) return;
    const cur = w[kind][key] ?? 1, [lo, hi] = BOUNDS[kind];
    // Rendements décroissants : plus un poids s'éloigne de 1, plus les pas sont petits.
    // Dix « j'aime » sur le même thème ne font donc pas dix fois l'effet d'un seul. (Le pas dépend de la
    // position, pas du sens, pour qu'annuler une décision défasse à peu près exactement son effet.)
    const ease = cur > 1 ? Math.max(0.2, (hi - cur) / (hi - 1)) : cur < 1 ? Math.max(0.2, (cur - lo) / (1 - lo)) : 1;
    w[kind][key] = clamp(cur + STEP[kind] * sign * factor * k * ease, BOUNDS[kind]);
  };
  // Le thème n'apprend que pour tes thèmes (pas pour le sujet d'une recherche ponctuelle).
  // Un sujet connexe ne dit qu'à moitié que tu veux plus du thème lui-même.
  if (state.themes.includes(item.theme) || item.theme === OUTSIDE) bump("theme", item.theme, item.adjacent ? 0.5 : 1);
  bump("type", item.type);
  bump("source", item.source);
}

// Raisons du « Pas pour moi » : chacune n'ajuste que ce qu'elle vise.
export const REASONS = {
  seen: { label: "déjà vu", kinds: [] },
  // « Répétitif » : pas déjà vu, mais trop de la même chose. Le thème baisse un peu (demi-pas)
  // et le compteur par thème demande à la recherche d'en mettre moins et de varier les angles.
  repetitive: { label: "répétitif", kinds: ["theme"], factor: 0.5, perTheme: "repetitive" },
  // « Trop ancien » : date de publication trop vieille. Le compteur fait baisser au classement les contenus
  // anciens (voir agePenalty) et demande à la recherche des contenus plus récents.
  old: { label: "trop ancien", kinds: [], counter: "tooOld" },
  long: { label: "trop long", kinds: [], counter: "tooLong" },
  source: { label: "source bof", kinds: ["source"], factor: 1.5 },
  topic: { label: "sujet hors cible", kinds: ["theme"] },
  basic: { label: "trop basique", kinds: [], counter: "tooBasic" },
};

/** Effet d'un masquage (sign = -1 pour masquer, +1 pour annuler), selon sa raison éventuelle. */
export function tossEffect(state, item, sign) {
  const r = REASONS[item.reason];
  if (!r) return learn(state, item, sign);
  if (r.kinds.length) learn(state, item, sign, r.factor || 1, r.kinds);
  if (r.counter) state.feedback[r.counter] = Math.max(0, (state.feedback[r.counter] || 0) - sign);
  if (r.perTheme && item.theme) {
    const map = (state.feedback[r.perTheme] ||= {});
    const n = Math.max(0, (map[item.theme] || 0) - sign);
    if (n) map[item.theme] = n; else delete map[item.theme];
  }
}

/** Contenus anciens, une fois que tu as dit « trop ancien » : jusqu'à −60 % au classement pour un contenu
 *  publié il y a un an ou plus (rien sous un mois). L'effet monte avec le nombre de « trop ancien » (plein à 4). */
export function agePenalty(state, item, now = Date.now()) {
  const n = state.feedback?.tooOld || 0, pub = Date.parse(item.published || "");
  if (!n || !pub) return 1;
  const days = (now - pub) / 86400000;
  if (days <= 30) return 1;
  return 1 - 0.6 * Math.min(1, n / 4) * Math.min(1, (days - 30) / 335);
}

// Les poids appris sont « adoucis » dans le score (racine) : un thème à 1,6 ne passe plus 1,6 fois
// devant les autres, seulement ~1,3 fois. Les goûts orientent le fil sans l'enfermer.
const soft = (x, k = 0.55) => Math.pow(x, k);
export function score(state, item, now = Date.now()) {
  const w = state.weights;
  const ageDays = (now - Date.parse(item.foundAt)) / 86400000;
  const fresh = Math.pow(0.85, Math.max(0, ageDays)); // une proposition perd ~15 % par jour
  const pinned = (state.prefs?.pinnedSources || []).some((p) => sourceMatch(item, p)) ? 1.4 : 1;
  return recency(state, item, now) * soft(w.theme[item.theme] ?? (item.theme === OUTSIDE ? 1 : 0.6)) * soft(w.type[item.type] ?? 1) * soft(w.source[item.source] ?? 1) * pinned * fresh * agePenalty(state, item, now);
}

// Part de récent : selon le réglage, un contenu publié il y a moins d'un mois remonte un peu dans le fil
// (jusqu'à +30 %) et un contenu de plus d'un an descend un peu (jusqu'à −25 %). Sans date connue : neutre.
function recency(state, item, now) {
  const r = (state.prefs?.recent ?? 70) / 100, t = Date.parse(item.published || "");
  if (!Number.isFinite(t)) return 1;
  const days = (now - t) / 86400000;
  return days <= 30 ? 1 + 0.3 * r : days > 365 ? 1 - 0.25 * r : 1;
}

// Ressemblance grossière entre deux contenus (même thème, même source, même format, même recherche ponctuelle).
const sim = (a, b) => (a.theme === b.theme ? (!!a.adjacent === !!b.adjacent ? 0.45 : 0.2) : 0) + (a.adjacent && a.adjacent === b.adjacent ? 0.2 : 0) + (a.source === b.source ? 0.35 : 0) + (a.type === b.type ? 0.1 : 0) + (a.quest && a.quest === b.quest ? 0.1 : 0);
export const EXPLORE = 0.2; // part des places tirées au hasard parmi ce qui ne ressemble pas à la page

/** Choisit n contenus dans pool : les mieux notés, mais chaque contenu proche de ce qui est déjà dans la page
 *  (ou dans les derniers servis, `recent`) perd des points. Une place sur cinq environ va à l'exploration :
 *  un contenu pris au hasard dans un thème ou une source pas encore présents dans la page. */
export function pickDiverse(state, pool, n, recent = [], rnd = Math.random) {
  const now = Date.now();
  const cands = pool.map((i) => ({ i, s: score(state, i, now) }));
  const page = [];
  const penalty = (c) => {
    let f = 1;
    for (const p of page) f *= 1 - sim(p, c.i) * 0.9;            // dans la même page : forte pénalité
    for (const p of recent) f *= 1 - sim(p, c.i) * 0.25;         // derniers servis : légère
    return Math.max(0.05, f);
  };
  while (page.length < n && cands.length) {
    let k = -1;
    if (page.length && rnd() < EXPLORE) {
      const fresh = cands.map((c, idx) => idx).filter((idx) => !page.some((p) => p.theme === cands[idx].i.theme || p.source === cands[idx].i.source));
      if (fresh.length) k = fresh[Math.floor(rnd() * fresh.length)];
    }
    if (k < 0) { let best = -Infinity; cands.forEach((c, idx) => { const v = c.s * penalty(c); if (v > best) { best = v; k = idx; } }); }
    page.push(cands.splice(k, 1)[0].i);
  }
  return page;
}

const fold = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Le contenu vient-il de cette source ? (nom ou domaine, sans tenir compte de la casse) */
export function sourceMatch(item, name) {
  const n = fold(name).replace(/^www\./, "").trim();
  if (!n) return false;
  let host = "";
  try { host = new URL(item.url).host.replace(/^www\./, ""); } catch {}
  return fold(item.source).includes(n) || fold(host).includes(n);
}
/** Le contenu contient-il un mot-clé interdit ? (titre, titre original, résumé) */
export function hasBlockedWord(item, words) {
  const text = fold([item.title, item.original_title, item.titleOriginal, item.excerpt].join(" "));
  return (words || []).some((w) => { const k = fold(w).trim(); return k && new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text); });
}
