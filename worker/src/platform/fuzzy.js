// Fuzzy topic matching for saved results (results.js). The map's own matcher places a label only when it is a topic's
// name or alias; this one is the second try, inside one subject: section names without their numbers ("13
// Halogenoalkanes" is "Halogenoalkanes"), partial words ("nucleophile" finds "Nucleophilic substitution"), common
// synonyms and spellings, and filler words ("definition", "basics", "questions") left out. Pure and cheap: a few
// hundred topics against a few hundred labels is well under a millisecond of CPU per row.
import { norm } from '../../../public/js/shared/names.js';

// Words that say what kind of question it was, not what it was about.
const FILLER = new Set(('a an the of and or in on to for by with at as from into vs versus its their this that these those '
  + 'definition definitions define defining meaning meanings basic basics intro introduction overview general misc miscellaneous '
  + 'question questions q qs quiz test practice exam paper part section topic topics unit chapter module revision review '
  + 'mixed key ideas idea concept concepts notes summary calculation calculations calc calcs explain explanation describe '
  + 'description identify identification example examples recall application applications use uses type types ii iii iv').split(' '));

// Phrases first (on the whole label), then single words, each to one shared form.
const PHRASES = [
  [/\bhalo ?alkanes?\b|\balkyl halides?\b|\bhaloalkanes?\b/g, 'halogenoalkane'],
  [/\brates? of reactions?\b|\breaction rates?\b/g, 'kinetics'],
  [/\boxidation (and )?reduction\b/g, 'redox'],
  [/\bcell membranes?\b|\bplasma membranes?\b/g, 'membrane'],
  [/\bcell division\b/g, 'cell division mitosis'],
  [/\bperiodic table\b/g, 'periodicity'],
  [/\benergy changes?\b|\benthalpy changes?\b/g, 'energetics'],
  [/\bacids? and bases?\b/g, 'acid base'],
  [/\bdna replication\b/g, 'dna replication'],
  [/\bprotein synthesis\b/g, 'protein synthesis transcription translation'],
  [/\bnewtons? laws?\b/g, 'newton law force'],
  [/\bsimultaneous equations?\b/g, 'simultaneous equation'],
  [/\bstraight lines?\b/g, 'linear graph'],
];
const WORDS = {
  haloalkane: 'halogenoalkane', haloalkanes: 'halogenoalkane', halogenoalkanes: 'halogenoalkane',
  rate: 'kinetics', rates: 'kinetics', kinetic: 'kinetics',
  enzyme: 'enzyme', enzymes: 'enzyme', catalyst: 'catalyst', catalysts: 'catalyst', catalysis: 'catalyst',
  thermochemistry: 'energetics', enthalpy: 'energetics', thermodynamics: 'energetics',
  mitosis: 'mitosis', meiosis: 'meiosis',
  equilibria: 'equilibrium', equilibrium: 'equilibrium',
  isomer: 'isomerism', isomers: 'isomerism', isomerism: 'isomerism',
  electrolysis: 'electrolysis', electrolytic: 'electrolysis',
  respiration: 'respiration', respiratory: 'respiration',
  photosynthetic: 'photosynthesis',
  differentiation: 'differentiate', differentiating: 'differentiate', derivative: 'differentiate', derivatives: 'differentiate',
  integration: 'integrate', integrating: 'integrate', integral: 'integrate', integrals: 'integrate',
  probabilities: 'probability', stats: 'statistics', statistical: 'statistics',
  trig: 'trigonometry', trigonometric: 'trigonometry',
  vector: 'vector', vectors: 'vector', matrices: 'matrix',
  genes: 'gene', genetic: 'genetics', inheritance: 'genetics', inherited: 'genetics',
  circuits: 'circuit', electricity: 'electricity', electrical: 'electricity',
  waves: 'wave', forces: 'force', moments: 'moment',
};

/** A label's words: normalised (US spellings, no accents), section numbers gone, filler out, synonyms shared. */
export function wordsOf(text) {
  let s = norm(text || '');
  s = s.replace(/^\s*(?:section|unit|chapter|topic|module|paper)?\s*\d+(?:\.\d+)*[a-z]?\b\s*/, ' ');
  s = s.replace(/\b\d+(?:\.\d+)+\b/g, ' ');           // "13.2" inside a name
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  const out = [];
  for (let w of s.split(/[^a-z0-9]+/)) {
    if (!w || FILLER.has(w) || /^\d+$/.test(w)) continue;
    w = stem(WORDS[w] || w);
    if (w.length < 2 || FILLER.has(w)) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out;
}

// A light stem: plurals only, so "nucleophiles" is "nucleophile" (partial matching does the rest).
function stem(w) {
  if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && /[^siu]s$/.test(w)) return w.slice(0, -1);
  return w;
}

/** How alike two words are: 1 the same, 0.8 when one is the start of the other or they share most of a long start. */
export function wordLike(a, b) {
  if (a === b) return 1;
  const short = a.length <= b.length ? a : b, long = short === a ? b : a;
  if (short.length >= 4 && long.startsWith(short)) return 0.8;
  let p = 0;
  while (p < short.length && a[p] === b[p]) p++;
  return p >= 5 && p >= short.length * 0.75 ? 0.8 : 0;
}

/** Share of `from`'s words that `to` covers (each by its best match), 0 to 1. */
function cover(from, to) {
  if (!from.length || !to.length) return 0;
  let sum = 0;
  for (const w of from) {
    let best = 0;
    for (const v of to) { const s = wordLike(w, v); if (s > best) best = s; if (best === 1) break; }
    sum += best;
  }
  return sum / from.length;
}

/** How well a label matches a name, 0 to 1: mostly how much of the label the name explains. */
export function likeness(label, name) {
  const a = Array.isArray(label) ? label : wordsOf(label), b = Array.isArray(name) ? name : wordsOf(name);
  if (!a.length || !b.length) return 0;
  return 0.65 * cover(a, b) + 0.35 * cover(b, a);
}

export const ACCEPT = 0.6;     // a topic this alike is a match
const SECTION_OK = 0.6;        // a section name this alike is the row's section
const SECTION_BONUS = 0.2;     // a topic inside the row's section gets this much more
const MARGIN = 0.08;           // and must beat the next best topic by this much

/**
 * An index of a subject's topics for matching: topics [{id, name, unit_id}], sections [{id, name}].
 * Build it once per save and match every row against it.
 */
export function topicIndex(topics, sections = []) {
  return {
    topics: (topics || []).map(t => ({ id: t.id, name: t.name, unit_id: t.unit_id || null, words: wordsOf(t.name) })).filter(t => t.words.length),
    sections: (sections || []).map(s => ({ id: s.id, name: s.name, words: wordsOf(s.name) })).filter(s => s.words.length),
  };
}

/**
 * The best topic for a row's topic and section labels, or null when none is alike enough or two are too close to call.
 * Answers {topic_id, name, score}. A label that is only a section's name (no topic words left) is not matched.
 */
export function bestTopic(index, topic, section = null) {
  if (!index || !index.topics.length) return null;
  const tw = wordsOf(topic);
  if (!tw.length) return null;
  // The row's sections: those its section label names, and those its topic label names ("Halogenoalkanes: nucleophile").
  const units = new Set();
  const sw = section ? wordsOf(section) : [];
  for (const s of index.sections) {
    if ((sw.length && likeness(sw, s.words) >= SECTION_OK && cover(s.words, sw) >= 0.8)) units.add(s.id);
  }
  // Inside the row's own section first (closest topic there wins); then the whole subject.
  const pick = list => {
    let best = null, second = 0;
    for (const t of list) {
      let score = likeness(tw, t.words);
      if (score <= 0) continue;
      if (t.unit_id && units.has(t.unit_id)) score += SECTION_BONUS;
      if (!best || score > best.score) { second = best ? best.score : second; best = { topic_id: t.id, name: t.name, score }; }
      else if (score > second) second = score;
    }
    return best && best.score >= ACCEPT && best.score - second >= MARGIN ? best : null;
  };
  const best = (units.size && pick(index.topics.filter(t => units.has(t.unit_id)))) || pick(index.topics);
  if (!best) return null;
  return { ...best, score: Math.round(Math.min(1, best.score) * 100) / 100 };
}
