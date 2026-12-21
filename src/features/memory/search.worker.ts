import { indexFact, search, type Search } from "./search";
import type { Fact } from "./model";
self.onmessage = ({ data }: { data: { facts: Fact[] } | Search }) => {
  self.postMessage("facts" in data ? data.facts.map(indexFact) : search(data));
};
