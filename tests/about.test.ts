import { describe, expect, it } from "vitest";
import about from "../src/features/settings/about.json";

describe("about page release notes", () => {
  it("publishes version 5.0.1 and retains the dated 5.0.0 changelog", () => {
    expect(about.version).toBe("v5.0.1");
    expect(about.releases[0].version).toBe(about.version);
    const release = about.releases[1];
    expect(release.version).toBe("v5.0.0");
    expect(release.date).toBe("2026.12.19");
    const lines = release.items.map(({ title, text }) =>
      title ? `${title}：${text}` : text,
    );
    expect(lines).toEqual([
      "新增角色：米米诺",
      "记忆系统重做-长期记忆：重新设计了记忆架构，角色能够更稳定地记住长期对话中的关键信息，减少“忘事”和前后矛盾的情况。",
      "剧情压缩：现在角色明确知道“现在在哪、在做什么、还有什么没完成”。",
      "时间感知功能：角色现在能获取当前的月、日和时间信息，从而更好地区分早晚时段，让对话中的时间相关表达更自然。",
      "发言审核员：发送前新增自动检查：核对角色设定、语气和接话是否自然。若回复不合适，会自动重写后再发送。",
      "回复格式：新增 JSON 格式，动作与神态描写的拆分、气泡的分段更加自然稳定。",
      "长按（右键）角色卡片可设置置顶，长按（右键）对话可设置特殊星标、命名对话。",
      "性能优化：整体性能大幅优化，客户端数据存储更稳定，云端数据存储同步优化，UI界面优化。",
      "修复了一系列 Bug",
    ]);
  });
});
