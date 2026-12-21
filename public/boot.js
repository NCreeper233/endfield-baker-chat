const voice = {
  米米诺: ["解放大地！", "战斗到底！", "报效的时刻到了！"],
  佩丽卡: ["歼灭坐标，权限七！", "目标锁定，开火！", "帝江号，清空区域！"],
  陈千语: ["当破即破！", "当断即断！", "当弃即弃！"],
  狼卫: ["猎物，一个不留！", "撕咬吧！", "群狼，围猎！"],
  弧光: ["避无可避。", "从风暴中来。", "瞬息而至。"],
  余烬: ["守誓之焰！", "我将照耀！", "光明于此延续！"],
  赛希: ["逻辑，本不宜人。", "清除此等不谐！", "细数他们的罪行。"],
  艾维文娜: ["我可不算温柔！", "这是一条噩耗！", "掣击，决颤！"],
  洁尔佩塔: ["世界翻转！", "感受大地的力量！", "倾倒在重力之下吧！"],
  昼雪: ["凛冽寒风！", "冰晶之盾！", "在霜寒前，停下！"],
  黎风: ["猜猜在哪只手？", "摧破业障，降伏诸恶！", "现忿怒相，破！"],
  莱万汀: ["火焰，照亮黄昏！", "焚烧黑暗！", "你的末日到了！"],
  伊冯: ["来，一起跳个舞吧！", "感受我“超载的热情”吧！", "送你一场烟花秀！"],
  大潘: ["猛火快炒！", "尝尝我的手艺！", "让你挑食！"],
  秋栗: ["看我的信号！", "焰火表演开始！", "决胜行动方案——"],
  卡契尔: ["我来解决你们！", "不会让你过去的！", "滚开！"],
  埃特拉: ["音爆……轰击！", "汇聚……释放！", "将声音凝结！"],
  萤石: ["都活得够久了吧？", "动静会有点大哦。", "现在还想逃跑吗？"],
  安塔尔: ["去吧，制胜关键。", "增幅回路，启动。", "动力运行。"],
  阿列什: ["上钩了！", "你才是饵料！", "去饱餐一顿吧！"],
  艾尔黛拉: [
    "多利先生，帮帮忙吧！",
    "多利先生，别跑太远。",
    "多利先生，下手轻一些。",
  ],
  别礼: ["最大功率，启动！", "这里就是终点！", "请、请和世界告别吧！"],
  骏卫: ["听我号令！", "随我进军！", "盾卫！列阵！"],
  汤汤: ["看见你了——", "这招叫——站住别跑！", "随波而逝吧！"],
  洛茜: ["蒸腾吧，群狼之血！", "我是利刃的化身！", "群狼之魂，与我同在。"],
  庄方宜: [
    "惊霆无声，流电掣雨。",
    "雷雨并作，化育万物。",
    "青霄碧落，乌云尽扫。",
  ],
  弭弗: ["我来掀桌子！", "统统……逮捕！", "敬酒不吃吃罚酒！"],
  诀: ["盈缺复转，以我为阵！", "天地三才，我衔人间。", "平山海，定风波！"],
  卡缪: ["猩红之雨啊……", "坠入永夜吧。", "罪行，终被焚毁。"],
  提弗洛斯: ["胆小鬼，我会钉住你。", "你无法离开我的视线。", "你应该惧怕我。"],
  梨诺: ["由我点亮每一颗心！", "见证星光的闪耀！", "为世界送上璀璨！"],
  明河: [
    "枕剑北去，万象为宾！",
    "倾光浮野，万籁归一！",
    "天地为鞘，夜照星流！",
  ],
  祀: ["无风起浪，海沸山摇！", "横剑走笔，斗转星移！", "山河为墨，鬼斧神工！"],
  噗切娜: [
    "哼哼，道歉也来不及了！",
    "呼呼，大坏蛋！“再见！”",
    "也请你吃好吃的！",
  ],
};

(() => {
  const layer = document.getElementById("boot-layer");
  const root = document.getElementById("root");
  const portrait = document.getElementById("boot-plate");
  const number = document.getElementById("boot-num");
  const line = document.getElementById("boot-line");
  const names = Object.keys(voice);
  const name = names[Math.floor(Math.random() * names.length)];
  const lines = voice[name];
  let lineIndex = Math.floor(Math.random() * lines.length);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const art = (path) => new URL("splash/" + path, document.baseURI).href;

  function resize() {
    const vertical = innerHeight >= innerWidth;
    const unit =
      16 *
      Math.min(
        innerWidth / (vertical ? 1080 : 2560),
        innerHeight / (vertical ? 1920 : 1440),
      );
    layer.style.setProperty("--u", unit + "px");
    layer.style.setProperty(
      "--boot-bg-img",
      'url("' + art(vertical ? "loading-bg-m.webp" : "loading-bg.webp") + '")',
    );
  }

  function showLine() {
    line.textContent = lines[lineIndex];
    if (!reduced.matches) {
      line.getAnimations().forEach((animation) => {
        animation.currentTime = 0;
        animation.play();
      });
    }
  }

  resize();
  window.addEventListener("resize", resize);
  document.getElementById("boot-mark").style.backgroundImage =
    'url("' + art("deco.svg") + '")';
  document.getElementById("boot-triangles").style.backgroundImage =
    'url("' + art("triangles.svg") + '")';
  portrait.src = art("portraits/" + encodeURIComponent(name) + ".webp");
  portrait.alt = name;
  showLine();
  const quotes = setInterval(() => {
    lineIndex = (lineIndex + 1) % lines.length;
    showLine();
  }, 2000);

  let percent = 0;
  let frame;
  let leaving = false;

  function preloadRemainingArt() {
    const pending = [
      innerHeight >= innerWidth ? "loading-bg.webp" : "loading-bg-m.webp",
      ...names
        .filter((other) => other !== name)
        .map((other) => "portraits/" + encodeURIComponent(other) + ".webp"),
    ];

    function scheduleNext() {
      if (!pending.length) return;
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(loadNext, { timeout: 1500 });
      } else {
        setTimeout(loadNext, 150);
      }
    }

    function loadNext() {
      const image = new Image();
      image.fetchPriority = "low";
      image.decoding = "async";
      image.onload = image.onerror = scheduleNext;
      image.src = art(pending.shift());
    }

    scheduleNext();
  }

  function advance(from, to, ms, curve, done) {
    const started = performance.now();
    function tick(now) {
      const t = Math.max(0, Math.min(1, (now - started) / ms));
      percent = from + (to - from) * curve(t);
      layer.style.setProperty("--p", percent.toFixed(2) + "%");
      number.textContent = String(Math.round(percent));
      if (t < 1) frame = requestAnimationFrame(tick);
      else done?.();
    }
    frame = requestAnimationFrame(tick);
  }

  function finish() {
    layer.remove();
    root.removeAttribute("inert");
    window.dispatchEvent(new Event("baker:boot-done"));
    preloadRemainingArt();
  }

  function exit() {
    if (leaving) return;
    leaving = true;
    cancelAnimationFrame(frame);
    clearInterval(quotes);
    clearTimeout(fallback);
    window.removeEventListener("resize", resize);
    if (reduced.matches) {
      finish();
      return;
    }
    advance(
      percent,
      100,
      750,
      (t) => t * t * (3 - 2 * t),
      () => {
        layer.classList.add("boot--wipe");
        setTimeout(() => {
          layer.classList.add("boot--fadeout");
          setTimeout(finish, 520);
        }, 620);
      },
    );
  }

  const fallback = setTimeout(exit, 15000);
  window.addEventListener("baker:app-ready", exit, { once: true });
  advance(0, 92, 1800, (t) => 1 - (1 - t) ** 2);
})();
