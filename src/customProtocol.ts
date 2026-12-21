export function customEndpoint(address: string, path: string) {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw Error("请先填写有效的 HTTP 或 HTTPS 服务地址");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw Error("请先填写有效的 HTTP 或 HTTPS 服务地址");
  }
  const base = url.pathname.replace(/\/+$/, "");
  const explicit = /\/(?:chat\/completions|models)$/.test(base);
  url.pathname =
    (explicit
      ? base.replace(/\/(?:chat\/completions|models)$/, "")
      : base || "/v1") + path;
  url.hash = "";
  return url.href;
}

export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((item) => {
      if (typeof item === "string") return item;
      if (typeof item?.text === "string") return item.text;
      if (typeof item?.text?.value === "string") return item.text.value;
      return "";
    })
    .join("");
}
