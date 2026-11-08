// Same matcher as the TabKoi Chrome extension (newtab-extension/fuzzy.js).
// Every space-separated term must match by: substring, word/CamelCase initials ("rgs" -> My·Report·Generator·Service),
// or in-order letters starting at a word boundary.

function wordsOf(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9À-￿]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

function isSubseq(needle: string, hay: string): boolean {
  let i = 0;
  for (const c of hay) if (c === needle[i]) i++;
  return i === needle.length;
}

type Info = { initials: string[]; words: string[] };
const cache = new Map<string, Info>();

function infoOf(text: string): Info {
  let info = cache.get(text);
  if (info) return info;
  const chunks = text.split(/[\s/._\-:|·,()[\]]+/).filter(Boolean);
  const tails: string[] = [];
  for (const c of chunks) {
    const ws = wordsOf(c);
    for (let i = 0; i < ws.length; i++) tails.push(ws.slice(i).join(""));
  }
  info = { initials: chunks.map((c) => wordsOf(c).map((w) => w[0]).join("")), words: tails };
  if (cache.size > 10000) cache.clear();
  cache.set(text, info);
  return info;
}

export function fuzzy(q: string, text: string): boolean {
  const lower = text.toLowerCase();
  const info = infoOf(text);
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(
      (term) =>
        lower.includes(term) ||
        (term.length >= 2 &&
          info.initials.some((ini) => (isSubseq(term, ini) && ini.startsWith(term[0])) || ini.includes(term))) ||
        (term.length >= 3 && info.words.some((w) => w[0] === term[0] && isSubseq(term, w))),
    );
}

export const normUrl = (u: string): string => {
  try {
    const x = new URL(u);
    if (!/^#!?\//.test(x.hash)) x.hash = ""; // keep hash routes ("#/…"): they select a different view
    return x.href.replace(/\/$/, "");
  } catch {
    return u;
  }
};

export const hostOf = (u: string): string => {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
};
