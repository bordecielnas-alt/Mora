// Sources directes du fil Mora : subreddits et chaînes YouTube choisis par l'utilisateur, rangés dans un de ses thèmes.
// Les contenus arrivent sans passer par la recherche Claude (aucun quota), puis suivent le chemin normal (addFound :
// filtres, vérification des liens, image d'aperçu). Rien de commun avec les sources de Mora Nuit, à part la connexion.
import { fetchSub, fetchChannel } from "./links.js";

export const DIRECT_HOURS = 3;   // au plus une passe toutes les 3 heures
export const PER_SOURCE = 3;     // au plus 3 nouveautés par source et par passe
const MIN_UPS = 20;              // en dessous, le post Reddit n'a pas encore fait ses preuves

const host = (u) => { try { return new URL(u).hostname.replace(/^(www|m)\./, ""); } catch { return ""; } };
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Post Reddit → proposition Mora (même forme que ce que renvoie la recherche Claude). */
function fromPost(p, src) {
  if (!p || p.stickied || p.over_18 || p.removed_by_category || (p.ups != null && p.ups < MIN_UPS)) return null; // flux RSS : pas de score, on prend
  const h = host(p.url), external = !p.is_self && p.url && !/(^|\.)(reddit\.com|redd\.it)$/.test(h);
  const permalink = `https://www.reddit.com${p.permalink || ""}`;
  const type = external ? (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(h) ? "video" : "article") : p.is_self ? "article" : "lien";
  const img = p.preview?.images?.[0]?.source?.url || (/^https:\/\/i\.redd\.it\//.test(p.url) ? p.url : null);
  return {
    skipCheck: !external, image: img && !/^(self|default|nsfw|spoiler)$/.test(img) ? img : null,
    url: external ? p.url : permalink, title: String(p.title || "").slice(0, 300), original_title: p.title,
    source: external ? h : `r/${p.subreddit}`, type, theme: src.theme, language: "",
    excerpt: p.is_self ? String(p.selftext || "").replace(/\s+/g, " ").slice(0, 240) : "",
    why: `Repéré sur r/${p.subreddit}${p.ups != null ? ` (↑ ${p.ups})` : ""}`, published: day(p.created_utc * 1000), duration: "",
  };
}

/** Nouvelles propositions de toutes les sources directes. has(url) = déjà connu du fil. Renvoie { found, errors }. */
export async function collectDirect(ctx, sources, has) {
  const found = [], errors = [];
  for (const src of sources) {
    try {
      let cands = [];
      if (src.kind === "reddit") cands = (await fetchSub(ctx, src.name, { sort: "top", t: "week", limit: 25 })).map((p) => fromPost(p, src));
      else if (src.kind === "youtube") {
        const since = Date.now() - 21 * 86400e3;
        cands = (await fetchChannel(src.id, "videos")).items.filter((v) => !v.published || Date.parse(v.published) > since).map((v) => ({
          skipCheck: true, image: `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, original_title: v.title, source: src.name, type: "video", theme: src.theme, language: "",
          excerpt: v.description.replace(/\s+/g, " ").slice(0, 240), why: `Nouvelle vidéo de ${src.name}`, published: day(v.published), duration: "",
        }));
      }
      found.push(...cands.filter((c) => c && !has(c.url)).slice(0, PER_SOURCE).map((c) => ({ ...c, direct: src.label })));
    } catch (e) { errors.push(`${src.label} : ${e.message || e}`); }
  }
  return { found, errors };
}
