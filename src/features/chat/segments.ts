// Track source spans so an explicit bubble deletion can edit the original text.
type Segment = { text: string; centered: boolean; start: number; end: number };
export function segments(
  text: string,
  smart: boolean,
  center: boolean,
  mine: boolean,
) {
  const stack: number[] = [],
    pairs = new Map<number, number>();
  for (let i = 0; i < text.length; i++) {
    if ("（(".includes(text[i])) stack.push(i);
    if ("）)".includes(text[i]) && stack.length) {
      const start = stack.pop()!;
      if (text.slice(start + 1, i).trim()) pairs.set(start, i);
    }
  }
  const parts: Segment[] = [];
  function dialogue(from: number, to: number) {
    const value = text.slice(from, to);
    if (!value.trim()) return;
    if (mine) {
      parts.push({ text: value, centered: false, start: from, end: to });
      return;
    }
    const chunks: Segment[] = [];
    let start = 0,
      chunkStart = 0,
      chunkEnd = 0,
      short = 0,
      buffer = "";
    function flush(end: number) {
      const fragmentStart = start;
      const fragment = value.slice(start, end);
      start = end;
      if (!fragment.trim()) return;
      if (!short) chunkStart = from + fragmentStart;
      chunkEnd = from + end;
      buffer += fragment;
      short++;
      if (fragment.trim().length >= 10) {
        chunks.push({
          text: buffer,
          centered: false,
          start: chunkStart,
          end: chunkEnd,
        });
        buffer = "";
        short = 0;
      }
    }
    let depth = 0;
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch === "\n") {
        flush(i + 1);
        continue;
      }
      if (!smart) continue;
      if ("（(".includes(ch)) {
        if (depth === 0) flush(i);
        depth++;
      }
      if ("）)".includes(ch) && depth) depth--;
      if (!depth && /[。！？!?]/.test(ch)) {
        while (
          i + 1 < value.length &&
          /[。！？!?”’」』）】》〉"')]/.test(value[i + 1])
        )
          i++;
        flush(i + 1);
      }
    }
    flush(value.length);
    if (buffer) {
      const last = chunks.at(-1);
      if (short === 1 && last) {
        last.text += buffer;
        last.end = chunkEnd;
      } else {
        chunks.push({
          text: buffer,
          centered: false,
          start: chunkStart,
          end: chunkEnd,
        });
      }
    }
    for (const chunk of chunks)
      parts.push({ ...chunk, text: chunk.text.trim() });
  }
  let cursor = 0;
  if (center)
    for (let i = 0; i < text.length; i++) {
      const end = pairs.get(i);
      if (end === undefined) continue;
      dialogue(cursor, i);
      parts.push({
        text: text.slice(i + 1, end).trim(),
        centered: true,
        start: i,
        end: end + 1,
      });
      cursor = end + 1;
      i = end;
    }
  dialogue(cursor, text.length);
  return parts.length
    ? parts
    : [{ text, centered: false, start: 0, end: text.length }];
}
