import { Fragment, type ReactNode } from "react";

/** Small React-only Markdown renderer for admin announcements. Never injects raw HTML. */
const INLINE =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)|\*[^*\n]+\*|_[^_\n]+_|https?:\/\/[^\s<]+)/g;

function inline(line: string, prefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  // Recursive emphasis parsing needs its own cursor; sharing a global regex
  // would make the outer scan resume in the middle and loop forever.
  const pattern = new RegExp(INLINE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line))) {
    if (match.index > last) nodes.push(line.slice(last, match.index));
    const token = match[0];
    const key = `${prefix}-${index++}`;
    if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(
        <strong key={key}>
          {inline(token.slice(2, -2), `${key}b`)}
        </strong>,
      );
    } else if (token.startsWith("~~")) {
      nodes.push(<del key={key}>{inline(token.slice(2, -2), `${key}d`)}</del>);
    } else if (token.startsWith("*") || token.startsWith("_")) {
      nodes.push(<em key={key}>{inline(token.slice(1, -1), `${key}e`)}</em>);
    } else if (token.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (link)
        nodes.push(
          <a key={key} href={link[2]} target="_blank" rel="noreferrer noopener">
            {inline(link[1], `${key}l`)}
          </a>,
        );
      else nodes.push(token);
    } else {
      let url = token;
      let trail = "";
      while (/[.,!?;:，。；：！？、]$/.test(url)) {
        trail = url.slice(-1) + trail;
        url = url.slice(0, -1);
      }
      nodes.push(
        <a key={key} href={url} target="_blank" rel="noreferrer noopener">
          {url}
        </a>,
      );
      if (trail) nodes.push(trail);
    }
    last = match.index + token.length;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

function inlineLines(text: string, prefix: string): ReactNode[] {
  const lines = text.split("\n");
  return lines.flatMap((line, index) => [
    ...inline(line, `${prefix}-${index}`),
    ...(index < lines.length - 1 ? [<br key={`${prefix}-br-${index}`} />] : []),
  ]);
}

function blocks(lines: string[], prefix = "md"): ReactNode[] {
  const result: ReactNode[] = [];
  let index = 0;
  let key = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const id = `${prefix}-${key++}`;
    if (/^\s*```/.test(line)) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      result.push(
        <pre key={id}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const directive = /^\s*:::\s*(center|left)\s*$/i.exec(line);
    if (directive) {
      let end = index + 1;
      while (end < lines.length && !/^\s*:::\s*$/.test(lines[end])) end += 1;
      if (end < lines.length) {
        const align = directive[1].toLowerCase() as "center" | "left";
        result.push(
          <div key={id} className="md-align" data-align={align} style={{ textAlign: align }}>
            {blocks(lines.slice(index + 1, end), `${id}-d`)}
          </div>,
        );
        index = end + 1;
        continue;
      }
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const content = inline(heading[2], id);
      if (level === 1) result.push(<h1 key={id}>{content}</h1>);
      else if (level === 2) result.push(<h2 key={id}>{content}</h2>);
      else if (level === 3) result.push(<h3 key={id}>{content}</h3>);
      else if (level === 4) result.push(<h4 key={id}>{content}</h4>);
      else if (level === 5) result.push(<h5 key={id}>{content}</h5>);
      else result.push(<h6 key={id}>{content}</h6>);
      index += 1;
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      result.push(<hr key={id} />);
      index += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      result.push(<blockquote key={id}>{blocks(quote, `${id}-q`)}</blockquote>);
      continue;
    }
    if (/^\s*[-+*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*[-+*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*[-+*]\s+/, ""));
        index += 1;
      }
      result.push(
        <ul key={id}>
          {items.map((item, position) => (
            <li key={`${id}-li-${position}`}>{inline(item, `${id}-li-${position}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\s*\d+[.)]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s*\d+[.)]\s+/, ""));
        index += 1;
      }
      result.push(
        <ol key={id}>
          {items.map((item, position) => (
            <li key={`${id}-oli-${position}`}>{inline(item, `${id}-oli-${position}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    const paragraph: string[] = [line];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^\s*(?:```|:::|#{1,6}\s|>\s?|[-+*]\s+|\d+[.)]\s+|(?:---+|\*\*\*+|___+)\s*$)/.test(
        lines[index],
      )
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    result.push(<p key={id}>{inlineLines(paragraph.join("\n"), id)}</p>);
  }
  return result;
}

export function AnnouncementMarkdown({ text }: { text: string }) {
  return <Fragment>{blocks(text.replace(/\r\n?/g, "\n").split("\n"))}</Fragment>;
}
