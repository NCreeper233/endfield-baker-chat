import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnnouncementMarkdown } from "../src/features/announcements/markdown";

describe("admin announcement Markdown", () => {
  it("renders headings, nested emphasis, lists, links and code as React elements", () => {
    const html = renderToStaticMarkup(
      <AnnouncementMarkdown
        text={
          "# 标题\n\n**更新** *说明* ~~旧内容~~ [反馈](https://issues.peilika.beer/)\n\n- 第一项\n- 第二项\n\n> 引用\n\n`code`\n\n---"
        }
      />,
    );
    expect(html).toContain("<h1>标题</h1>");
    expect(html).toContain("<strong>更新</strong> <em>说明</em>");
    expect(html).toContain("<del>旧内容</del>");
    expect(html).toContain('href="https://issues.peilika.beer/"');
    expect(html).toContain("<ul><li>第一项</li><li>第二项</li></ul>");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("<hr/>");
  });
  it("supports per-block center/left directives and preserves line breaks", () => {
    const html = renderToStaticMarkup(
      <AnnouncementMarkdown text={":::center\n**居中**\n:::\n:::left\n左对齐\n:::\n第一行\n第二行"} />,
    );
    expect(html).toContain("text-align:center");
    expect(html).toContain("居中");
    expect(html).toContain("text-align:left");
    expect(html).toContain("<br/>");
  });
  it("never injects raw HTML or javascript links", () => {
    const html = renderToStaticMarkup(
      <AnnouncementMarkdown text={'<script>alert(1)</script>\n[x](javascript:alert(1))'} />,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("&lt;script&gt;");
  });
});
