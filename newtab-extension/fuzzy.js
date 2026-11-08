// Shared fuzzy matcher (board + popup). Loaded before newtab.js / popup.js.
"use strict";

// ---------- fuzzy search ----------
// Every space-separated term must match the text by one of:
//   1. plain substring                    "report"  -> MyReportingService
//   2. initials of words / CamelCase parts "rgs"    -> My·Report·Generator·Service (MRGS)
//   3. in-order letters inside one word   "repgen"  -> MyReportGeneratorService
function wordsOf(text) {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")      // camelCase -> camel Case
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")   // HTTPServer -> HTTP Server
    .split(/[^A-Za-z0-9À-￿]+/).filter(Boolean)
    .map((w) => w.toLowerCase());
}
const isSubseq = (needle, hay) => { let i = 0; for (const c of hay) if (c === needle[i]) i++; return i === needle.length; };
const fuzzyCache = new Map();
function fuzzy(q, text) {
  const lower = text.toLowerCase();
  let info = fuzzyCache.get(text);
  if (!info) {
    // initials per original word chunk, so "MyReportGeneratorService" yields "mrgs" on its own
    const chunks = text.split(/[\s/._\-:|·,()[\]]+/).filter(Boolean);
    // tails: each chunk re-joined from every word boundary ("myreport…", "reportgenerator…", …)
    const tails = [];
    for (const c of chunks) { const ws = wordsOf(c); for (let i = 0; i < ws.length; i++) tails.push(ws.slice(i).join("")); }
    info = { initials: chunks.map((c) => wordsOf(c).map((w) => w[0]).join("")), words: tails };
    if (fuzzyCache.size > 5000) fuzzyCache.clear();
    fuzzyCache.set(text, info);
  }
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((term) =>
    lower.includes(term) ||
    (term.length >= 2 && info.initials.some((ini) => isSubseq(term, ini) && ini.startsWith(term[0]) || ini.includes(term))) ||
    (term.length >= 3 && info.words.some((w) => w[0] === term[0] && isSubseq(term, w))));
}
