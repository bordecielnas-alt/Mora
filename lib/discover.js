// Recherche de contenus sur le web avec Claude (outil de recherche web côté serveur),
// guidée par les thèmes, les poids appris et les derniers choix.
import Anthropic from "@anthropic-ai/sdk";
import { TYPES, OUTSIDE, DEFAULT_PREFS } from "./store.js";
import { REASONS } from "./learn.js";
import { addApiUsage, emptyUsage } from "./usage.js";

export const MODEL = process.env.MORA_MODEL || "claude-opus-5-5";

let client = null;
function getClient() {
  if (!client) client = new Anthropic(); // ANTHROPIC_API_KEY, ou un profil `ant auth login`
  return client;
}

export function hasCredentials() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
}

// Budget de recherches web par appel : c'est le poste qui coûte le plus (chaque recherche ajoute
// ~15 000 jetons de résultats à lire). Réglable par compte dans Réglages › Profondeur de recherche.
export const DEPTH = { eco: 6, normal: 12, deep: 25 };
export const searchBudget = (state, quest = false) => {
  const n = DEPTH[state.prefs?.depth] || DEPTH.normal;
  return quest ? Math.max(4, Math.round(n / 2)) : n;
};
const searchRule = (n) => `- Web search budget: at most ${n} searches in total, so plan them before you start and make each one count. Use queries that surface several specific candidates at once: one or two per theme, plus format-targeted ones (e.g. "site:youtube.com <theme> 2026", "<theme> podcast épisode", "youtube shorts <theme>"). Pick items straight from the search results (title, source, snippet) without opening pages: the app checks every link itself. Each item must be one specific piece (an article, an episode, a video) about the subject itself, never a homepage, a channel, a series page, a tag page, a list of links or an article about a creator or a media outlet. Never search twice for the same thing.`;

/** Consigne système courte (remplace celle, bien plus longue, de Claude Code). */
export const SYSTEM = "You curate a private web reading feed for one French-speaking person. You only search the web and return structured results; you never write code or files.";

// Langues proposées dans Réglages (code → nom en anglais pour le prompt).
export const LANGS = { fr: "French", en: "English", es: "Spanish", de: "German", it: "Italian", pt: "Portuguese" };

/** Thèmes que l'IA peut attribuer : ceux de l'utilisateur, plus « Hors bulle » si le taux est au-dessus de 0. */
export const allowedThemes = (state) => ((state.prefs?.bubble ?? 0) > 0 ? [...state.themes, OUTSIDE] : state.themes);

export function itemsSchema(themes, { suggest = false } = {}) {
  const extra = suggest ? {
    suggested_themes: {
      type: "array",
      description: "0 to 2 new themes worth following, only if a recurring sub-topic shows up in at least 3 of their kept or liked items and isn't covered by an existing theme. Usually empty.",
      items: {
        type: "object", additionalProperties: false, required: ["name", "why"],
        properties: {
          name: { type: "string", description: "Short theme name in French, 1 to 3 words, e.g. 'Urbanisme'." },
          why: { type: "string", description: "In French, max 15 words: which kept items it groups." },
        },
      },
    },
  } : {};
  return {
      type: "object",
      additionalProperties: false,
      required: suggest ? ["items", "suggested_themes"] : ["items"],
      properties: {
        ...extra,
        items: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["url", "title", "original_title", "language", "source", "type", "theme", "adjacent", "duration", "excerpt", "why", "published"],
            properties: {
              url: { type: "string", description: "Direct URL of the content itself (not a search page)." },
              title: { type: "string", description: "Title of the content in French. If the original is not in French, translate it into natural French (keep proper names)." },
              original_title: { type: "string", description: "Title exactly as published, in its original language (same as title if already French)." },
              language: { type: "string", description: "ISO 639-1 code of the language the content was originally written or recorded in, e.g. 'fr', 'en'." },
              source: { type: "string", description: "Publication, channel or show name, e.g. 'Le Monde', 'YouTube · Fireship'." },
              type: { type: "string", enum: TYPES, description: "article, video (regular video), short (vertical video under 3 min: YouTube Shorts, TikTok, Reels), podcast (episode), lien (other)." },
              theme: { type: "string", enum: themes },
              adjacent: { type: "string", description: "Only for an item on a neighbouring subject of the theme rather than the theme itself: the short French name of that subject (e.g. 'Usinage CNC' next to '3D printing'). '' for items squarely on the theme and for out-of-bubble items." },
              duration: { type: "string", description: "Reading time ('8 min'), video length ('12:30'), short length ('45 s'), episode length ('45 min'), or '' if unknown." },
              excerpt: { type: "string", description: "One or two sentences in French saying what the reader will get from it." },
              why: { type: "string", description: "Short reason in French (max 12 words) why it fits this user, based on their choices." },
              published: { type: "string", description: "Publication date of the content as YYYY-MM-DD. Look for it: date line of the article, upload date of the video, episode date, or the date shown in search results. Use '' only if no date is shown anywhere. Never guess." },
            },
          },
        },
      },
  };
}

export const RECENT_DAYS = 30; // « récent » = publié il y a moins d'un mois
export function buildPrompt(state, count, finish = "When you are done, call propose_items once with the whole list.", suggest = false) {
  const w = state.weights;
  const themes = state.themes.map((t) => `- ${t} (intérêt ${(w.theme[t] ?? 1).toFixed(2)})`).join("\n");
  const types = Object.entries(w.type).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(", ");
  const line = (i) => `- [${i.theme}${i.adjacent ? " ~ " + i.adjacent : ""}/${i.type}${i.duration ? "/" + i.duration : ""}] ${i.titleOriginal || i.title} (${i.source})${i.note ? ` — note: ${i.note}` : ""}${i.status === "toss" && REASONS[i.reason] ? ` — dismissed because: ${REASON_EN[i.reason]}` : ""}`;
  const recent = (status) =>
    state.items
      .filter((i) => i.status === status && !i.demo)
      .sort((a, b) => (b.decidedAt || "").localeCompare(a.decidedAt || ""))
      .slice(0, 15)
      .map(line)
      .join("\n") || "(rien encore)";
  const liked = state.items
    .filter((i) => i.liked && i.status !== "toss" && !i.demo)
    .sort((a, b) => (b.likedAt || "").localeCompare(a.likedAt || ""))
    .slice(0, 15)
    .map(line)
    .join("\n") || "(rien encore)";
  const likedSources = Object.entries(w.source).filter(([, v]) => v >= 1.2).map(([k]) => k).join(", ") || "(pas encore)";
  const avoidSources = Object.entries(w.source).filter(([, v]) => v <= 0.7).map(([k]) => k).join(", ") || "(aucune)";
  const p = { ...DEFAULT_PREFS(), ...state.prefs };
  const n = (pct) => Math.round((count * pct) / 100);

  // Langue d'origine : X % dans la langue choisie, le reste en anglais.
  const lang = LANGS[p.lang] || "French";
  const native = n(p.nativeShare);
  const langRule = p.lang === "en" || p.nativeShare >= 100
    ? `- Only pick content originally written or recorded in ${lang}${p.lang === "en" ? "" : " (by " + lang + "-language publications, not translations or dubbed versions)"}.`
    : `- Language: about ${p.nativeShare}% of the items (${native} of ${count}) must be content originally written or recorded in ${lang}, by ${lang}-language publications or creators (not translations, dubs or subtitles of foreign content). The other ${count - native} must be originally in English. No other languages.`;

  // Formats : poids relatifs article / vidéo / podcast.
  const mixTotal = Object.values(p.mix).reduce((a, b) => a + b, 0) || 1;
  const pct = (k) => Math.round(((p.mix[k] || 0) / mixTotal) * 100);
  const mixRule = `- Formats: aim for about ${pct("article")}% articles, ${pct("video")}% videos, ${pct("short")}% shorts and ${pct("podcast")}% podcast episodes${["article", "video", "short", "podcast"].filter((k) => !p.mix[k]).map((k) => ` (no ${k}s at all)`).join("")}. A "short" is a vertical short-form video under 3 minutes (YouTube Shorts, TikTok, Instagram Reels) from a credible creator: link to the short itself (youtube.com/shorts/…, tiktok.com/@…/video/…, instagram.com/reel/…). Long horizontal videos are type "video". An occasional other useful link (type "lien") counts as an article. Use the format preference weights only to break ties.`;

  // Part de récent : X % publiés il y a moins de RECENT_DAYS jours, le reste peut être plus ancien.
  const recentPct = Math.max(0, Math.min(100, p.recent ?? 70)), nRecent = n(recentPct);
  const recentRule = recentPct >= 100
    ? `- Recency: only pick content published in the last ${RECENT_DAYS} days, with a publication date you can see.`
    : recentPct <= 0
      ? "- Recency doesn't matter: pick the best pieces whatever their age, recent or years old, as long as they are still relevant."
      : `- Recency: about ${recentPct}% of the items (${nRecent} of ${count}) must be published in the last ${RECENT_DAYS} days, with a publication date you can see. The other ${count - nRecent} may be older pieces (months or years) that are still relevant and worth reading today: classics, deep dives, evergreen explainers.`;

  // Taux « sortir de ma bulle ».
  const outside = p.bubble > 0 ? Math.max(1, n(p.bubble)) : 0;
  // Sujets connexes : entre tes thèmes et le hors bulle (impression 3D → CNC, découpe laser, électronique…).
  const adj = p.adjacent > 0 ? Math.min(Math.max(1, n(p.adjacent)), Math.max(0, count - outside - state.themes.length)) : 0;
  const core = count - outside - adj;
  const pastAdj = [...new Set(state.items.filter((i) => i.adjacent && !i.demo).sort((a, b) => (b.foundAt || "").localeCompare(a.foundAt || "")).map((i) => `${i.adjacent} (${i.theme})`))].slice(0, 15);
  const adjRule = adj
    ? `- Neighbouring subjects: ${adj} of the ${count} items must be on subjects next to one of their themes, not the theme itself: related crafts, tools, techniques, sciences, history, people or hobbies that someone into that theme would likely enjoy discovering (for example, next to 3D printing: CNC machining, laser cutting, electronics for makers, industrial design, materials science). Spread them over different themes, pick a different neighbouring subject each time, and stay close enough that the link is obvious. Give them the theme they are next to, put the neighbouring subject's short French name in "adjacent", and say in "why" how it connects.${pastAdj.length ? ` Neighbouring subjects already proposed recently (pick others): ${pastAdj.join(", ")}.` : ""} For every other item, set "adjacent" to "".`
    : `- Set "adjacent" to "" for every item.`;
  const bubbleRule = outside
    ? `- Out of the bubble: ${outside} of the ${count} items must be outside all of their themes: excellent, surprising pieces on subjects they don't follow at all (pick varied fields, not adjacent to their themes). Give those the theme "${OUTSIDE}", and say in "why" what new ground it opens.`
    : "";

  // Règles fixées à la main dans Réglages, et raisons de masquage récurrentes.
  const tooOld = state.feedback?.tooOld || 0;
  const repetitive = Object.entries(state.feedback?.repetitive || {}).filter(([t, k]) => k > 0 && state.themes.includes(t)).map(([t, k]) => `"${t}" (${k})`).join(", ");
  const list = (a) => a.map((x) => `"${x}"`).join(", ");
  const rules = [
    p.blockedWords.length && `- Never propose anything about these topics or keywords: ${list(p.blockedWords)}.`,
    p.blockedSources.length && `- Never propose content from these sources or sites: ${list(p.blockedSources)}.`,
    p.pinnedSources.length && `- Favourite sources, chosen by hand: ${list(p.pinnedSources)}. Check what they recently published on the themes and include their best relevant pieces first.`,
    (state.feedback?.tooLong || 0) >= 2 && `- They have dismissed ${state.feedback.tooLong} items as too long: prefer shorter pieces (articles under 12 min, videos under 20 min) unless exceptional.`,
    (state.feedback?.tooBasic || 0) >= 2 && `- They have dismissed ${state.feedback.tooBasic} items as too basic: prefer in-depth, expert-level pieces over introductions.`,
    tooOld && `- They have dismissed ${tooOld} item${tooOld > 1 ? "s" : ""} because the publication date was too old: only pick content published in the last ${tooOld >= 4 ? 3 : tooOld >= 2 ? 6 : 12} months, unless it is truly exceptional; set "published" whenever you can find it.`,
    repetitive && `- They found recent items on these themes repetitive (number of times in brackets): ${repetitive}. Give these themes fewer items than their even share (one is enough), and make sure those items bring a clearly different angle, sub-topic or format from what was proposed lately.`,
  ].filter(Boolean).join("\n");

  return `You curate a private feed for one French-speaking person. Find ${count} fresh, high-quality pieces of web content (articles, videos, shorts, podcast episodes, or other useful links) for them.

Their themes, with learned interest weights (1 = neutral, higher = they keep more of it):
${themes}

Format preference weights: ${types}
Sources they tend to keep: ${likedSources}
Sources they tend to dismiss: ${avoidSources}

Recently kept (these show their taste, not a template: use them to understand what they value, then look further):
${recent("keep")}

Recently liked (a lighter signal than "kept": they enjoyed it, it does not mean they want more of the same):
${liked}

Recently dismissed (avoid content like this):
${recent("toss")}

How to work:
- Use web search to find real, specific pieces of content.
${recentRule}
${searchRule(searchBudget(state))}
- Split the ${core} ${outside || adj ? "core " : ""}items squarely on their themes across those themes, leaning slightly toward the higher interest weights but keeping it balanced: give every theme at least one item, and no theme more than twice its even share.
- Diversity of ideas matters more than closeness to past likes. At most one item per theme may be a close follow-up to a kept or liked piece (same story, same angle, same author or same sub-topic). All the others must bring something they have not seen yet: a different sub-topic, angle, point of view, author or publication. Never propose two items about the same story or idea in one batch, and mix in sources not listed above.
${mixRule}
${langRule}
${adjRule}
${bubbleRule ? bubbleRule + "\n" : ""}${rules ? rules + "\n" : ""}- Write every text field you return (title, excerpt, why) in French: translate titles of non-French content into natural French, and put the untranslated title in original_title. Set "language" to the original language of the content. Every URL must point to the content itself and must come from your search results; never invent a URL.
- Skip paywalled pages, listicles of links, and SEO filler.
${suggest ? "- Also look at their kept and liked items: if a recurring sub-topic (at least 3 items) isn't covered by their themes, suggest it in suggested_themes (max 2, French names). Otherwise leave it empty.\n" : ""}- ${finish}`;
}

const REASON_EN = { seen: "already seen", repetitive: "repetitive (too much of this theme lately)", old: "publication date too old", long: "too long", source: "bad source", topic: "off-topic", basic: "too basic" };

/** Prompt d'une recherche ponctuelle (« trouve-moi X cette semaine »), sans créer de thème. */
export function buildQuestPrompt(state, q, label, count, finish = "When you are done, call propose_items once with the whole list.") {
  const p = { ...DEFAULT_PREFS(), ...state.prefs };
  const lang = LANGS[p.lang] || "French";
  const list = (a) => a.map((x) => `"${x}"`).join(", ");
  return `You help one French-speaking person with a one-off request. Today is ${new Date().toISOString().slice(0, 10)}. Their request, in their own words: «${q}»

Find ${count} real, specific, high-quality pieces of web content (articles, videos, shorts, podcast episodes) that answer it. If the request mentions a period ("this week", "cette semaine", "aujourd'hui"), only pick content published in that period.

- Use web search. Every URL must point to the content itself and must come from your search results; never invent a URL.
${searchRule(searchBudget(state, true))}
- Prefer content originally in ${lang}${p.lang === "en" ? "" : ", with English as a fallback"}. Mix formats when it makes sense.
${p.blockedSources.length ? `- Never use these sources: ${list(p.blockedSources)}.\n` : ""}${p.blockedWords.length ? `- Avoid these topics unless the request is about them: ${list(p.blockedWords)}.\n` : ""}- Set theme to "${label}" for every item.
- Write title, excerpt and why in French (translate titles, keep the original in original_title). Set "language" to the original language.
- Skip paywalled pages, listicles of links, and SEO filler.
- ${finish}`;
}

/** Cherche de nouvelles propositions. Renvoie { items, suggestions, usage } (usage : jetons consommés, tous tours confondus).
 *  Pour une recherche ponctuelle : quest = { q, label }. */
export async function discover(state, { count = 12, log = console.log, quest = null } = {}) {
  const themes = quest ? [quest.label] : allowedThemes(state);
  if (!quest && !state.themes.length) return { items: [], suggestions: [] };
  const suggest = !quest;
  const { data, usage } = await askApi({
    prompt: quest ? buildQuestPrompt(state, quest.q, quest.label, count) : buildPrompt(state, count, undefined, suggest),
    searches: searchBudget(state, !!quest), schema: itemsSchema(themes, { suggest }),
    tool: "propose_items", toolDescription: "Submit the final list of content proposals for the user's feed. Call this exactly once, after searching.",
  });
  const items = Array.isArray(data?.items) ? data.items : [];
  log(`IA : ${items.length} propositions reçues (${usage.input + usage.cacheRead + usage.cacheWrite} jetons en entrée, ${usage.output} en sortie, ${usage.searches} recherches web).`);
  return { items: items.filter((i) => /^https?:\/\//.test(i.url) && i.title && themes.includes(i.theme)), suggestions: data?.suggested_themes || [], usage };
}

/** Un appel à l'API avec recherche web, dont la réponse arrive par l'outil `tool` (schéma `schema`).
 *  image = { type, data } (base64), facultative. Renvoie { data, usage } (usage : tous tours confondus). */
export async function askApi({ prompt, image = null, system, searches, schema, tool, toolDescription }) {
  const anthropic = getClient();
  const tools = [
    { type: "web_search_20260209", name: "web_search", max_uses: searches },
    { name: tool, description: toolDescription, strict: true, input_schema: schema },
  ];
  const messages = [{ role: "user", content: withImage(prompt, image) }];
  const usage = emptyUsage(MODEL);
  const t0 = Date.now();

  try {
    for (let turn = 0; turn < 6; turn++) {
      const stream = anthropic.beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // si la requête est refusée, l'API relance sur un modèle de repli
        output_config: { effort: "medium" },
        ...(system ? { system } : {}),
        tools,
        tool_choice: { type: "auto" },
        messages,
      });
      const msg = await stream.finalMessage();
      addApiUsage(usage, msg);
      usage.ms = Date.now() - t0;

      if (msg.stop_reason === "refusal") throw new Error("La recherche a été refusée par le modèle.");

      const call = msg.content.find((b) => b.type === "tool_use" && b.name === tool);
      if (call) return { data: typeof call.input === "string" ? JSON.parse(call.input) : call.input, usage };

      messages.push({ role: "assistant", content: msg.content });
      if (msg.stop_reason === "pause_turn") continue; // la recherche web continue côté serveur
      if (msg.stop_reason === "max_tokens") throw new Error("Réponse coupée (max_tokens).");
      // Fin de tour sans appel à l'outil : on le redemande une fois.
      messages.push({ role: "user", content: `Call ${tool} now with what you found.` });
    }
    throw new Error("Pas de réponse de l’IA après plusieurs tours.");
  } catch (e) {
    if (usage.input || usage.output) e.usage ||= usage; // une recherche ratée consomme aussi des jetons
    throw e;
  }
}
/** Contenu d'un message : le texte seul, ou la photo puis le texte. */
export const withImage = (prompt, image) => (image ? [{ type: "image", source: { type: "base64", media_type: image.type, data: image.data } }, { type: "text", text: prompt }] : prompt);

const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 Mora", "accept-language": "fr-FR,fr;q=0.9,en;q=0.8" };
// YouTube, depuis l'Europe, renvoie sinon une page de consentement aux cookies (sans date ni image).
const headersFor = (url) => /(^|\.)(youtube\.com|youtu\.be)$/i.test(hostOf(url)) ? { ...UA, cookie: "SOCS=CAI; CONSENT=YES+cb" } : UA;
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ""; } };
const PAYWALL_URL = /\/(login|signin|sign-in|connexion|subscribe|subscription|abonnement|abonnez-vous|paywall)([/?#]|$)/i;

/** Vérifie qu'une page répond (pas de 404, pas de paywall évident) et récupère son image d'aperçu.
 *  Renvoie { ok, image, reason }. Un site qui bloque les robots (401, 403, 429) ou trop lent est gardé : on ne sait pas. */
export async function checkPage(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: "follow", headers: headersFor(url) });
    if ([404, 410].includes(res.status) || res.status >= 500) return { ok: false, reason: `page introuvable (${res.status})` };
    if (PAYWALL_URL.test(new URL(res.url).pathname) && !PAYWALL_URL.test(new URL(url).pathname)) return { ok: false, reason: "redirigé vers une page d'abonnement" };
    if (!res.ok || !(res.headers.get("content-type") || "").includes("html")) return { ok: true, image: null, published: urlDate(url) };
    const html = (await res.text()).slice(0, 1500000); // les pages YouTube dépassent souvent 1 Mo
    if (/"isAccessibleForFree"\s*:\s*"?false/i.test(html)) return { ok: false, reason: "réservé aux abonnés" };
    return { ok: true, image: previewImage(html, res.url), published: publishedDate(html) || urlDate(res.url) || urlDate(url) };
  } catch (e) {
    const code = e?.cause?.code || e?.code;
    if (["ENOTFOUND", "ERR_INVALID_URL"].includes(code)) return { ok: false, reason: "site injoignable" };
    return { ok: true, image: null, published: urlDate(url) }; // délai dépassé ou autre : dans le doute, on garde
  }
}

// Date de publication lue dans la page : balises meta, JSON-LD, microdonnées, YouTube, Spotify…
const KEYS = "article:published_time|og:published_time|og:release_date|og:video:release_date|video:release_date|music:release_date|datePublished|dateCreated|uploadDate|pubdate|publishdate|publish-date|publish_date|date|dc\\.date|dc\\.date\\.issued|dcterms\\.created|dcterms\\.issued|parsely-pub-date|sailthru\\.date|article\\.published";
const DATE_PATTERNS = [
  new RegExp(`<meta[^>]+(?:property|name|itemprop)=["'](?:${KEYS})["'][^>]+content=["']([^"']+)["']`, "i"),
  new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name|itemprop)=["'](?:${KEYS})["']`, "i"),
  /<[^>]+itemprop=["']datePublished["'][^>]+(?:content|datetime)=["']([^"']+)["']/i,
  /<[^>]+(?:content|datetime)=["']([^"']+)["'][^>]+itemprop=["']datePublished["']/i,
  /\\?"datePublished\\?"\s*:\s*\\?"([^"\\]+)/i,
  /\\?"uploadDate\\?"\s*:\s*\\?"([^"\\]+)/i,
  /\\?"publishDate\\?"\s*:\s*\\?"([^"\\]+)/i,
  /\\?"(?:publishedAt|releaseDate|release_date|dateCreated)\\?"\s*:\s*\\?"([^"\\]+)/i,
  /<time[^>]+datetime=["']([^"']+)["']/i,
];
const MONTHS = { jan: 1, janv: 1, janvier: 1, january: 1, feb: 2, fev: 2, fevr: 2, fevrier: 2, february: 2, mar: 3, mars: 3, march: 3, apr: 4, avr: 4, avril: 4, april: 4, may: 5, mai: 5, jun: 6, juin: 6, june: 6, jul: 7, juil: 7, juillet: 7, july: 7, aug: 8, aou: 8, aout: 8, august: 8, sep: 9, sept: 9, septembre: 9, september: 9, oct: 10, octobre: 10, october: 10, nov: 11, novembre: 11, november: 11, dec: 12, decembre: 12, december: 12 };
const fold = (x) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\.$/, "");
const pad = (n) => String(n).padStart(2, "0");
/** Date AAAA-MM-JJ à partir de formats courants : ISO (2026-11-12, 2026/11/12), horodatage Unix,
 *  « Nov 12, 2026 », « 12 novembre 2026 ». Les formats ambigus (12/11/2026) sont ignorés. */
export function cleanDate(v) {
  let s = String(v || "").trim(), y, mo, d, m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [y, mo, d] = [m[1], m[2], m[3]];
  else if ((m = s.match(/^(\d{10})(\d{3})?$/))) { const t = new Date(Number(m[1]) * 1000); [y, mo, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
  else if ((m = s.match(/^(?:[a-zéû]+\.?,?\s+)?(\d{1,2})(?:er)?\s+([a-zéèûô.]+)\s+(\d{4})/i)) && MONTHS[fold(m[2])]) [y, mo, d] = [m[3], MONTHS[fold(m[2])], m[1]];
  else if ((m = s.match(/^(?:[a-z]+\.?,?\s+)?([a-z.]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i)) && MONTHS[fold(m[1])]) [y, mo, d] = [m[3], MONTHS[fold(m[1])], m[2]];
  else return null;
  const iso = `${y}-${pad(mo)}-${pad(d)}`;
  const t = Date.parse(`${iso}T12:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).getUTCDate() !== Number(d) || t > Date.now() + 2 * 86400e3 || Number(y) < 1995) return null; // ni dans le futur, ni absurde
  return iso;
}
function publishedDate(html) {
  for (const re of DATE_PATTERNS) { const d = cleanDate(html.match(re)?.[1]); if (d) return d; }
  return null;
}
/** Beaucoup de sites d'actu mettent la date dans l'adresse : /2026/11/12/… ou /2026-11-12-… */
export function urlDate(url) {
  const m = String(url || "").match(/\/(20\d{2})[/-](\d{2})[/-](\d{2})(?:[/-]|$)/);
  return m ? cleanDate(`${m[1]}-${m[2]}-${m[3]}`) : null;
}

function previewImage(html, base) {
  const m =
    html.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
  try { return m ? new URL(m[1].replace(/&amp;/g, "&"), base).href : null; } catch { return null; }
}

/** Récupère l'image d'aperçu (og:image) d'une page, sans bloquer si ça échoue. */
export async function fetchPreviewImage(url) {
  return (await checkPage(url)).image || null;
}
