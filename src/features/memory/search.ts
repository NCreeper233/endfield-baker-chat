import { describe, normalize, type Fact, type Hit } from "./model";
const segmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("zh", { granularity: "word" })
    : null;
export function terms(text: string) {
  const clean = normalize(text);
  const words = Array.from(segmenter?.segment(clean) ?? [])
    .filter((w) => w.isWordLike && w.segment.length > 1)
    .map((w) => w.segment);
  for (const word of clean.match(/[\p{Script=Han}]+|[a-z0-9_+-]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(word)) words.push(word);
    else if (word.length === 1) words.push(word);
    else
      for (let i = 0; i < word.length - 1; i++)
        words.push(word.slice(i, i + 2));
  }
  return words;
}
export type Document = {
  id: string;
  words: string[];
  nodes: string[];
  vector?: Float32Array;
};
export function indexFact(f: Fact) {
  const nodes = [...new Set([f.subject, ...f.entities].map(normalize))];
  return { id: f.id, words: [...terms(describe(f)), ...nodes], nodes };
}
export type Search = {
  docs: Document[];
  query: string;
  vector?: Float32Array;
  min: number;
  count: number;
  graph: boolean;
};
export function dot(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return 0;
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}
export function search({ docs, query, vector, min, count, graph }: Search) {
  const q = normalize(query);
  const keys = new Set(terms(query));
  const postings = new Map<string, Map<number, number>>();
  const adjacency = new Map<string, number[]>();
  let total = 0;
  for (const [index, d] of docs.entries()) {
    for (const node of d.nodes) {
      if (!node) continue;
      if (q.includes(node)) keys.add(node);
      if (!adjacency.has(node)) adjacency.set(node, []);
      adjacency.get(node)!.push(index);
    }
    for (const term of d.words) {
      let entries = postings.get(term);
      if (!entries) {
        entries = new Map();
        postings.set(term, entries);
      }
      entries.set(index, (entries.get(index) ?? 0) + 1);
    }
    total += d.words.length;
  }
  const mean = total / docs.length || 1;
  const results: Hit[] = docs.map((d) => {
    const similarity = vector && d.vector ? dot(vector, d.vector) : 0;
    return { id: d.id, bm25: 0, similarity, graph: 0, score: 0 };
  });
  for (const word of keys) {
    const entries = postings.get(word);
    if (!entries) continue;
    const idf = Math.log(
      1 + (docs.length - entries.size + 0.5) / (entries.size + 0.5),
    );
    for (const [index, n] of entries)
      results[index].bm25 +=
        (idf * n * 2.2) /
        (n + 1.2 * (0.25 + (0.75 * docs[index].words.length) / mean));
    if (graph)
      for (const index of adjacency.get(word) ?? []) results[index].graph = 1;
  }
  const top = (key: "bm25" | "similarity" | "graph", threshold: number) =>
    results
      .filter((x) => x[key] > 0 && x[key] >= threshold)
      .sort((a, b) => b[key] - a[key])
      .slice(0, count * 3);
  const lexical = top("bm25", 0),
    semantic = top("similarity", min);
  const anchors = new Set(
    [...lexical.slice(0, 3), ...semantic.slice(0, 3)].map((x) => x.id),
  );
  if (graph) {
    const related = new Set(
      docs
        .filter((d) => anchors.has(d.id))
        .flatMap((d) => d.nodes.filter((k) => k.length > 1 && k !== "管理员"))
        .slice(0, 24),
    );
    for (const node of related)
      for (const index of adjacency.get(node) ?? [])
        results[index].graph ||= 0.55;
  }
  const edges = top("graph", 0);
  const merged = [...new Set([...lexical, ...semantic, ...edges])];
  for (const h of merged) {
    const a = lexical.indexOf(h),
      b = semantic.indexOf(h);
    const lex = a < 0 ? 0 : h.bm25 / lexical[0].bm25;
    const sem = b < 0 ? 0 : h.similarity / semantic[0].similarity;
    const bonus =
      a < 0 || b < 0
        ? 0
        : 0.25 *
          (1 - Math.abs(a - b) / Math.max(lexical.length, semantic.length));
    const doc =
      (lex + sem) / (lexical.length && semantic.length ? 2 : 1) + bonus;
    h.score = graph
      ? 0.65 * doc + 0.35 * h.graph + (doc && h.graph ? 0.08 : 0)
      : doc;
  }
  return {
    hits: merged,
    keyword: lexical.length,
    vector: semantic.length,
    graph: edges.length,
  };
}
