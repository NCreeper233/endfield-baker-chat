import { indexFact, search, type Search } from "./search";
import type { Fact } from "./model";
function run<T>(payload: Search | { facts: Fact[] }, fallback: () => T) {
  return new Promise<T>((resolve) => {
    if (typeof Worker === "undefined") return resolve(fallback());
    const worker = new Worker(new URL("./search.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      resolve(data);
    };
    worker.onerror = () => {
      worker.terminate();
      resolve(fallback());
    };
    const buffers =
      "docs" in payload
        ? payload.docs.flatMap((d) =>
            d.vector ? [d.vector.buffer as ArrayBuffer] : [],
          )
        : [];
    worker.postMessage(payload, buffers);
  });
}
export const buildIndex = (facts: Fact[]) =>
  run({ facts }, () => facts.map(indexFact));
export const lookup = (query: Search) => run(query, () => search(query));
