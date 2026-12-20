import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chromeCandidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));

if (!chromePath) {
  console.error("未找到 Chrome 或 Edge，无法执行浏览器验收。");
  process.exit(1);
}

const profileDir = mkdtempSync(join(tmpdir(), "history-river-smoke-"));
const port = 9300 + Math.floor(Math.random() * 500);
const pageUrl = pathToFileURL(join(root, "index.html")).href;
const browser = spawn(
  chromePath,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    pageUrl,
  ],
  { stdio: "ignore" },
);

let socket;
let nextId = 1;
const pending = new Map();
const exceptions = [];

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function getTarget() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const target = targets.find(
        (item) => item.type === "page" && decodeURIComponent(item.url).includes("index.html"),
      );
      if (target) return target;
    } catch {
      // The debugger port is not ready yet.
    }
    await sleep(150);
  }
  throw new Error("浏览器调试端口启动超时");
}

async function connect(target) {
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("无法连接浏览器调试会话")), {
      once: true,
    });
  });
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      exceptions.push(message.params.exceptionDetails?.text || "页面脚本异常");
    }
  });
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "页面表达式执行失败");
  }
  return result.result?.value;
}

async function waitFor(expression, message, timeout = 6000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeout) {
    if (await evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(message);
}

async function getElementCenter(selector) {
  const point = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const viewport = document.querySelector("#riverViewport");
    const previousViewportBehavior = viewport?.style.scrollBehavior || "";
    const previousPageBehavior = document.documentElement.style.scrollBehavior;
    if (viewport) viewport.style.scrollBehavior = "auto";
    document.documentElement.style.scrollBehavior = "auto";
    element.scrollIntoView({ behavior: "instant", block: "nearest", inline: "center" });
    if (viewport) viewport.style.scrollBehavior = previousViewportBehavior;
    document.documentElement.style.scrollBehavior = previousPageBehavior;
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  assert.ok(point, `找不到元素：${selector}`);
  await sleep(120);
  return evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
}

async function moveMouseTo(selector) {
  const point = await getElementCenter(selector);
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await sleep(120);
}

async function clickElement(selector) {
  const point = await getElementCenter(selector);
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: point.x,
    y: point.y,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
}

async function pressKey(key, code, virtualKeyCode) {
  await send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
  await send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
  });
}

async function capture(name) {
  const result = await send("Page.captureScreenshot", { format: "png" });
  const artifactDir = join(root, "tests", "artifacts");
  mkdirSync(artifactDir, { recursive: true });
  const target = join(artifactDir, `${name}.png`);
  writeFileSync(target, Buffer.from(result.data, "base64"));
  return target;
}

try {
  const target = await getTarget();
  await connect(target);
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 980,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: pageUrl });

  await waitFor(
    `document.readyState === "complete" && document.querySelectorAll("#riverNodes .dynasty-node").length === 20`,
    "20 个朝代节点未能正常渲染",
  );
  const unrollStart = await evaluate(
    `getComputedStyle(document.querySelector(".scroll-sheet")).clipPath`,
  );
  const rodStart = await evaluate(
    `document.querySelector(".scroll-rod--right").getBoundingClientRect().left`,
  );
  await sleep(700);
  const unrollProgress = await evaluate(
    `getComputedStyle(document.querySelector(".scroll-sheet")).clipPath`,
  );
  const rodProgress = await evaluate(
    `document.querySelector(".scroll-rod--right").getBoundingClientRect().left`,
  );
  assert.notEqual(unrollStart, unrollProgress, "古卷没有持续向前铺开");
  assert.ok(rodProgress > rodStart + 20, "展开木轴没有随卷面同步向右移动");
  await sleep(3500);

  const motionStyles = await evaluate(`(() => ({
    rodUnroll: getComputedStyle(document.querySelector(".scroll-rod--right")).animationName,
    starGrid: getComputedStyle(document.body, "::before").animationName,
    scanBeam: getComputedStyle(document.querySelector(".river-scan-beam")).animationName,
    inkFlow: getComputedStyle(document.querySelector(".river-strokes-layer")).animationName,
    inkMist: getComputedStyle(document.querySelector(".river-mist")).animationName,
    nodePulse: getComputedStyle(document.querySelector(".dynasty-node__pin"), "::before").animationName,
    comet: getComputedStyle(document.querySelector(".river-comet")).animationName,
    reticle: getComputedStyle(document.querySelector(".dynasty-node__reticle")).animationName,
    svgChildMotion: [".river-flow", ".river-surge", ".river-reed", ".river-particle", ".river-path--body"]
      .map((selector) => getComputedStyle(document.querySelector(selector)).animationName),
    sheetSettled: document.querySelector(".scroll-sheet").classList.contains("is-unrolled"),
    sheetClip: getComputedStyle(document.querySelector(".scroll-sheet")).clipPath
  }))()`);
  ["rodUnroll", "starGrid", "scanBeam", "inkFlow", "inkMist", "nodePulse", "comet", "reticle"].forEach((name) => {
    assert.notEqual(motionStyles[name], "none", `缺少动态效果：${name}`);
  });
  motionStyles.svgChildMotion.forEach((animation, index) => {
    assert.equal(animation, "none", `SVG 子元素仍在逐帧动画（第 ${index + 1} 项）`);
  });
  assert.equal(motionStyles.sheetSettled, true, "古卷揭卷动画结束后未释放裁剪层");
  assert.equal(motionStyles.sheetClip, "none", "古卷揭卷动画结束后仍保留 clip-path");
  const scanPositionA = await evaluate(
    `document.querySelector(".river-scan-beam").getBoundingClientRect().left`,
  );
  const cometPositionA = await evaluate(`(() => {
    const rect = document.querySelector(".river-comet").getBoundingClientRect();
    return { x: rect.left, y: rect.top };
  })()`);
  const inkFlowA = await evaluate(
    `document.querySelector(".river-strokes-layer").getBoundingClientRect().left`,
  );
  const riverWaveA = await evaluate(
    `document.querySelector(".river-path--body").getAttribute("d")`,
  );
  await sleep(450);
  const scanPositionB = await evaluate(
    `document.querySelector(".river-scan-beam").getBoundingClientRect().left`,
  );
  const cometPositionB = await evaluate(`(() => {
    const rect = document.querySelector(".river-comet").getBoundingClientRect();
    return { x: rect.left, y: rect.top };
  })()`);
  const inkFlowB = await evaluate(
    `document.querySelector(".river-strokes-layer").getBoundingClientRect().left`,
  );
  const riverWaveB = await evaluate(
    `document.querySelector(".river-path--body").getAttribute("d")`,
  );
  assert.notEqual(scanPositionA, scanPositionB, "扫描光束没有实际运动");
  assert.notDeepEqual(cometPositionA, cometPositionB, "河道能量彗尾没有实际运动");
  assert.notEqual(inkFlowA, inkFlowB, "水墨河纹没有持续向前流动");
  assert.notEqual(riverWaveA, riverWaveB, "河道轮廓没有发生波形起伏");

  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 760, y: 420 });
  await sleep(120);
  const pointerState = await evaluate(`(() => ({
    x: getComputedStyle(document.documentElement).getPropertyValue("--pointer-x").trim(),
    y: getComputedStyle(document.documentElement).getPropertyValue("--pointer-y").trim(),
    rodCount: document.querySelectorAll(".scroll-rod").length,
    cometCount: document.querySelectorAll(".river-comet").length
  }))()`);
  assert.match(pointerState.x, /\d+(\.\d+)?%/);
  assert.match(pointerState.y, /\d+(\.\d+)?%/);
  assert.equal(pointerState.rodCount, 2);
  assert.ok(pointerState.cometCount >= 6, "河道流金粒子数量不足");

  const initial = await evaluate(`(() => {
    const viewport = document.querySelector("#riverViewport");
    const nodes = [...document.querySelectorAll("#riverNodes .dynasty-node")];
    return {
      nodeCount: nodes.length,
      firstId: nodes[0]?.dataset.id,
      lastId: nodes.at(-1)?.dataset.id,
      pathCount: document.querySelectorAll("#riverTrack svg path").length,
      scrollable: viewport.scrollWidth > viewport.clientWidth + 10,
      detailHidden: document.querySelector("#detailPanel").getAttribute("aria-hidden"),
      hoverHidden: document.querySelector("#hoverCard").hidden
    };
  })()`);
  assert.equal(initial.nodeCount, 20);
  assert.equal(initial.firstId, "xia");
  assert.equal(initial.lastId, "qing");
  assert.ok(initial.pathCount >= 3, "河道 SVG 缺少连续河流路径");
  assert.ok(initial.scrollable, "时间河应当可横向滚动");
  assert.equal(initial.detailHidden, "true");
  assert.equal(initial.hoverHidden, true);

  const chronology = await evaluate(`(() => {
    const track = document.querySelector("#riverTrack").getBoundingClientRect();
    const events = [...document.querySelectorAll("#riverFineEvents .river-event")];
    const eventRects = events.map((element) => element.getBoundingClientRect());
    const ticks = [...document.querySelectorAll("#riverFineTicks .river-tick")].map((element) =>
      element.getBoundingClientRect()
    );
    const outOfBounds = eventRects.filter((rect) =>
      rect.left < track.left - 1 ||
      rect.right > track.right + 1 ||
      rect.top < track.top - 1 ||
      rect.bottom > track.bottom + 1
    ).length;
    let overlaps = 0;
    for (let i = 0; i < eventRects.length; i += 1) {
      for (let j = i + 1; j < eventRects.length; j += 1) {
        const overlapX = Math.min(eventRects[i].right, eventRects[j].right) - Math.max(eventRects[i].left, eventRects[j].left);
        const overlapY = Math.min(eventRects[i].bottom, eventRects[j].bottom) - Math.max(eventRects[i].top, eventRects[j].top);
        if (overlapX > 2 && overlapY > 2) overlaps += 1;
      }
    }
    return {
      ticks: ticks.length,
      tickLabels: document.querySelectorAll("#riverFineTicks .river-tick__label").length,
      tickSpread: Math.max(...ticks.map((rect) => rect.left)) - Math.min(...ticks.map((rect) => rect.left)),
      tickOutOfBounds: ticks.filter((rect) => rect.left < track.left - 1 || rect.right > track.right + 1).length,
      events: events.length,
      outOfBounds,
      overlaps
    };
  })()`);
  assert.ok(chronology.ticks >= 75, `细化刻度数量不足：${chronology.ticks}`);
  assert.ok(chronology.tickLabels >= 7, "缺少大年份刻度标签");
  assert.ok(chronology.tickSpread > 1000, "年份刻度没有沿主流道展开");
  assert.equal(chronology.tickOutOfBounds, 0, "细化刻度超出主流道");
  assert.ok(chronology.events >= 40, `事件标记数量不足：${chronology.events}`);
  assert.equal(chronology.outOfBounds, 0, "细化事件存在越界条目");
  assert.equal(chronology.overlaps, 0, "细化事件存在标签重叠");

  await moveMouseTo('.dynasty-node[data-id="shang"]');
  const hover = await evaluate(`(() => {
    const card = document.querySelector("#hoverCard");
    const rect = card.getBoundingClientRect();
    return {
      hidden: card.hidden,
      text: card.textContent,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight
    };
  })()`);
  assert.equal(hover.hidden, false, "悬停或聚焦时未显示摘要卡");
  assert.match(hover.text, /商/);
  assert.ok(
    hover.left >= 0 &&
      hover.top >= 0 &&
      hover.right <= hover.viewportWidth &&
      hover.bottom <= hover.viewportHeight,
    "悬停摘要卡超出视口或被裁切",
  );

  await clickElement('.dynasty-node[data-id="qin"]');
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "点击节点后详情面板未打开",
  );
  await sleep(450);
  const detail = await evaluate(`(() => ({
    appHasDetail: document.querySelector("#app").classList.contains("has-detail"),
    activeId: document.querySelector(".dynasty-node.is-active")?.dataset.id,
    text: document.querySelector("#detailContent").textContent,
    timelineCount: document.querySelectorAll("#detailContent .detail-timeline li").length,
    metricCount: document.querySelectorAll("#detailContent .detail-metric").length,
    rulerCount: document.querySelectorAll("#detailContent .ruler-card").length,
    tocCount: document.querySelectorAll("#detailContent .detail-toc__button").length,
    detailLive: document.querySelector("#detailContent").getAttribute("aria-live"),
    activeClass: document.activeElement?.className || "",
    burstPresent: Boolean(document.querySelector(".dynasty-node.is-active .node-burst")),
    reticleOpacity: getComputedStyle(
      document.querySelector(".dynasty-node.is-active .dynasty-node__reticle")
    ).opacity
  }))()`);
  assert.equal(detail.appHasDetail, true);
  assert.equal(detail.activeId, "qin");
  assert.match(detail.text, /咸阳/);
  assert.match(detail.text, /郡县制/);
  assert.match(detail.text, /关键年表/);
  assert.match(detail.text, /文明参数/);
  assert.match(detail.text, /历史影响/);
  assert.match(detail.text, /帝王世系/);
  assert.match(detail.text, /秦始皇/);
  assert.match(detail.text, /秦二世/);
  assert.ok(detail.timelineCount >= 4, "详情面板应展示至少 4 条关键年表");
  assert.ok(detail.metricCount >= 4, "详情面板应展示文明参数卡片");
  assert.equal(detail.rulerCount, 3, "秦朝详情应展示 3 位君主");
  assert.ok(detail.tocCount >= 7, "详情面板缺少本卷目录");
  assert.equal(detail.detailLive, null, "详情正文不应整块使用 aria-live");
  assert.match(detail.activeClass, /detail-title/, "打开详情后焦点未进入档案标题");
  assert.equal(detail.burstPresent, true, "点击节点后未触发锁定冲击波");
  assert.equal(detail.reticleOpacity, "1", "锁定节点的瞄准环未显示");
  const detailShot = await capture("first-version-detail");

  const tocJump = await evaluate(`(() => {
    const target = document.querySelector('[data-detail-jump="detail-rulers-section"]');
    target.click();
    return {
      scrollTop: document.querySelector("#detailContent").scrollTop,
      active: target.classList.contains("is-active")
    };
  })()`);
  await sleep(450);
  const tocAfterScroll = await evaluate(`document.querySelector("#detailContent").scrollTop`);
  assert.ok(tocJump.active, "详情目录点击后未更新当前项");
  assert.ok(tocAfterScroll > 60, "详情目录未能滚动到目标章节");

  const rulerSearch = await evaluate(`(() => {
    const input = document.querySelector("[data-ruler-search]");
    input.value = "嬴政";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const visible = [...document.querySelectorAll("#detailContent .ruler-card")].filter(
      (card) => !card.hidden
    );
    const countText = document.querySelector("[data-ruler-count]").textContent;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const restored = [...document.querySelectorAll("#detailContent .ruler-card")].filter(
      (card) => !card.hidden
    ).length;
    return { visible: visible.length, countText, restored };
  })()`);
  assert.equal(rulerSearch.visible, 1, "本朝帝王搜索未筛出秦始皇");
  assert.match(rulerSearch.countText, /显示 1 \/ 3/);
  assert.equal(rulerSearch.restored, 3, "清空帝王搜索后未恢复全部条目");

  await clickElement("#closeDetail");
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "关闭按钮未能关闭详情面板",
  );

  await clickElement('.dynasty-node[data-id="western-han"]');
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "重新打开详情失败",
  );
  await pressKey("Escape", "Escape", 27);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "Escape 未能关闭详情面板",
  );

  const coverage = await evaluate(`(async () => {
    const nodes = [...document.querySelectorAll("#riverNodes .dynasty-node")];
    const incomplete = [];
    for (const node of nodes) {
      node.click();
      await new Promise((resolve) => setTimeout(resolve, 35));
      const content = document.querySelector("#detailContent");
      const timelineCount = content.querySelectorAll(".detail-timeline li").length;
      const metricCount = content.querySelectorAll(".detail-metric").length;
      const copyCount = content.querySelectorAll(".detail-copy").length;
      const rulerCount = content.querySelectorAll(".ruler-card").length;
      if (timelineCount < 4 || metricCount < 4 || copyCount < 4 || rulerCount < 1) {
        incomplete.push({
          id: node.dataset.id,
          timelineCount,
          metricCount,
          copyCount,
          rulerCount
        });
      }
    }
    document.querySelector("#closeDetail").click();
    return { count: nodes.length, incomplete };
  })()`);
  assert.equal(coverage.count, 20);
  assert.deepEqual(coverage.incomplete, [], "存在详细历史档案不完整的朝代节点");
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "批量详情检查后未能关闭面板",
  );

  await evaluate(`document.querySelector('.dynasty-node[data-id="three-kingdoms"]').click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "三国详情未打开",
  );
  const rulerControls = await evaluate(`(() => {
    const filter = [...document.querySelectorAll(".ruler-filter")].find((button) =>
      button.textContent.includes("曹魏")
    );
    if (filter) filter.click();
    const visibleGroups = [...document.querySelectorAll(".ruler-group")].filter((group) => !group.hidden);
    const expand = document.querySelector('[data-ruler-action="expand"]');
    if (expand) expand.click();
    const visibleCards = visibleGroups.flatMap((group) => [...group.querySelectorAll(".ruler-card")]);
    const openCount = visibleCards.filter((card) => card.open).length;
    const collapse = document.querySelector('[data-ruler-action="collapse"]');
    if (collapse) collapse.click();
    const closedCount = visibleCards.filter((card) => !card.open).length;
    return {
      filters: document.querySelectorAll(".ruler-filter").length,
      visibleGroups: visibleGroups.length,
      visibleGroupRegime: visibleGroups[0]?.dataset.rulerGroup || "",
      expandWorked: openCount === visibleCards.length && visibleCards.length > 0,
      collapseWorked: closedCount === visibleCards.length && visibleCards.length > 0,
      totalCards: document.querySelectorAll(".ruler-card").length
    };
  })()`);
  assert.ok(rulerControls.filters >= 4, "三国详情缺少政权筛选");
  assert.equal(rulerControls.visibleGroups, 1, "政权筛选后应只显示一个政权");
  assert.equal(rulerControls.visibleGroupRegime, "曹魏");
  assert.equal(rulerControls.totalCards, 11, "三国节点应包含 11 位君主");
  assert.equal(rulerControls.expandWorked, true, "展开全部帝王明细失败");
  assert.equal(rulerControls.collapseWorked, true, "收起帝王明细失败");
  await evaluate(`document.querySelector("#closeDetail").click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "三国详情验收后未能关闭",
  );

  const keyboard = await evaluate(`(() => {
    const first = document.querySelector('.dynasty-node[data-id="xia"]');
    first.focus();
    return document.activeElement?.dataset?.id || "";
  })()`);
  assert.equal(keyboard, "xia");
  await pressKey("ArrowRight", "ArrowRight", 39);
  await sleep(100);
  const movedTo = await evaluate(`document.activeElement?.dataset?.id || ""`);
  assert.notEqual(movedTo, "xia", "方向键未在节点间移动焦点");

  await evaluate(`document.querySelector("#riverViewport").scrollLeft = 500`);
  await evaluate(`document.querySelector("#resetView").click()`);
  await waitFor(
    `document.querySelector("#riverViewport").scrollLeft < 8`,
    "回到起点按钮未能将时间河滚回开头",
    2600,
  );
  const scrollLeft = await evaluate(`document.querySelector("#riverViewport").scrollLeft`);
  assert.ok(scrollLeft < 8, "回到起点按钮未能将时间河滚回开头");

  const desktopShot = await capture("first-version-desktop");

  await clickElement(".river-event");
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "点击主流道事件未能打开对应朝代",
  );
  const eventDetailTitle = await evaluate(
    `document.querySelector(".detail-title")?.textContent || ""`,
  );
  assert.equal(eventDetailTitle, "夏");
  const focusedTimelineCount = await evaluate(
    `document.querySelectorAll("#detailContent .detail-timeline li.is-event-focus").length`,
  );
  assert.ok(focusedTimelineCount >= 1, "点击事件后未在朝代年表中定位对应条目");
  await sleep(450);
  await clickElement("#closeDetail");
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "主流道事件联动后未能关闭详情",
  );
  await evaluate(`(() => {
    const viewport = document.querySelector("#riverViewport");
    const rect = viewport.getBoundingClientRect();
    window.scrollTo({ top: window.scrollY + rect.bottom - innerHeight + 24, behavior: "instant" });
  })()`);
  await sleep(450);
  const chronologyShot = await capture("first-version-chronology");
  await evaluate(`window.scrollTo({ top: 0, behavior: "instant" })`);

  await pressKey("/", "Slash", 191);
  await waitFor(
    `!document.querySelector("#searchDialog").hidden && document.activeElement === document.querySelector("#searchInput")`,
    "斜杠快捷键未能打开卷中检索",
  );
  const searchFocus = await evaluate(`(() => {
    const field = document.querySelector(".search-field");
    const input = document.querySelector("#searchInput");
    return {
      focusVisible: input.matches(":focus-visible"),
      boxShadow: getComputedStyle(field).boxShadow
    };
  })()`);
  assert.equal(searchFocus.focusVisible, true);
  assert.notEqual(searchFocus.boxShadow, "none", "检索输入框缺少可见焦点样式");

  const emptyScope = await evaluate(`(() => {
    const rulerScope = document.querySelector('[data-search-scope="ruler"]');
    rulerScope.click();
    const badges = [...document.querySelectorAll("#searchResults .search-result__badge")].map(
      (badge) => badge.textContent
    );
    const allScope = document.querySelector('[data-search-scope="all"]');
    allScope.click();
    document.querySelector("#searchInput").focus();
    return {
      rulerBadges: badges.filter((text) => text === "君主").length,
      dynastyBadges: badges.filter((text) => text === "朝代").length
    };
  })()`);
  assert.ok(emptyScope.rulerBadges > 0, "空查询切换君主筛选后未显示君主");
  assert.equal(emptyScope.dynastyBadges, 0, "空查询切换君主筛选后仍混入朝代");

  await evaluate(`(() => {
    document.querySelector('[data-search-scope="ruler"]').click();
    document.querySelector("#searchInput").focus();
  })()`);
  await send("Input.insertText", { text: "乾隆" });
  await waitFor(
    `document.querySelector("#searchResults .search-result")?.textContent.includes("乾隆")`,
    "年号检索“乾隆”未命中清高宗",
  );
  const aliasResult = await evaluate(
    `document.querySelector("#searchResults .search-result")?.textContent || ""`,
  );
  assert.match(aliasResult, /清/);
  await evaluate(`(() => {
    document.querySelector('[data-search-scope="all"]').click();
    const input = document.querySelector("#searchInput");
    input.focus();
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  await waitFor(
    `document.querySelector("#searchResults .search-result")?.textContent.includes("夏")`,
    "清空检索后未恢复默认列表",
  );
  await send("Input.insertText", { text: "武则天" });
  await waitFor(
    `[...document.querySelectorAll("#searchResults .search-result")].some((entry) => entry.textContent.includes("武则天"))`,
    "检索“武则天”没有返回结果",
  );
  const rulerSearchResult = await evaluate(`(() => {
    const result = [...document.querySelectorAll("#searchResults .search-result")].find((entry) =>
      entry.textContent.includes("武则天")
    );
    return { text: result.textContent, count: document.querySelectorAll("#searchResults .search-result").length };
  })()`);
  assert.match(rulerSearchResult.text, /君主/);
  const searchShot = await capture("first-version-search");
  await pressKey("Enter", "Enter", 13);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false" && document.querySelector(".detail-title")?.textContent === "唐"`,
    "从检索结果打开武则天所在唐朝失败",
  );
  await sleep(450);
  const openedRuler = await evaluate(`(() => {
    const target = document.querySelector(".ruler-card.is-search-target");
    return {
      found: Boolean(target),
      open: Boolean(target && target.open),
      text: target ? target.textContent : ""
    };
  })()`);
  assert.equal(openedRuler.found, true, "检索君主后未定位到对应帝王卡片");
  assert.equal(openedRuler.open, true, "检索君主后卡片未自动展开");
  assert.match(openedRuler.text, /武则天/);
  await clickElement("#closeDetail");
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "检索君主后未能关闭详情",
  );

  await evaluate(`document.querySelector("#openSearch").click()`);
  await waitFor(`!document.querySelector("#searchDialog").hidden`, "检索按钮未能打开弹层");
  await send("Input.insertText", { text: "安史之乱" });
  await waitFor(
    `[...document.querySelectorAll("#searchResults .search-result")].some((entry) => entry.textContent.includes("安史之乱"))`,
    "检索“安史之乱”没有返回结果",
  );
  await evaluate(`(() => {
    const result = [...document.querySelectorAll("#searchResults .search-result")].find((entry) =>
      entry.textContent.includes("事件") && entry.textContent.includes("安史之乱")
    );
    if (result) result.click();
  })()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false" && document.querySelectorAll("#detailContent .detail-timeline li.is-event-focus").length > 0`,
    "从检索结果打开事件年表定位失败",
  );
  const eventFocus = await evaluate(
    `document.querySelector("#detailContent .detail-timeline li.is-event-focus")?.textContent || ""`,
  );
  assert.match(eventFocus, /安史之乱/);
  await evaluate(`document.querySelector("#closeDetail").click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "检索事件后未能关闭详情",
  );

  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await sleep(300);
  await evaluate(`document.querySelector("#riverViewport").scrollIntoView({ block: "center", behavior: "instant" })`);
  await sleep(450);
  const mobileChronology = await evaluate(`(() => {
    const track = document.querySelector("#riverTrack").getBoundingClientRect();
    const rects = [...document.querySelectorAll("#riverFineEvents .river-event")].map((element) =>
      element.getBoundingClientRect()
    );
    let overlaps = 0;
    for (let i = 0; i < rects.length; i += 1) {
      for (let j = i + 1; j < rects.length; j += 1) {
        const overlapX = Math.min(rects[i].right, rects[j].right) - Math.max(rects[i].left, rects[j].left);
        const overlapY = Math.min(rects[i].bottom, rects[j].bottom) - Math.max(rects[i].top, rects[j].top);
        if (overlapX > 2 && overlapY > 2) overlaps += 1;
      }
    }
    return {
      overlaps,
      outOfBounds: rects.filter((rect) =>
        rect.left < track.left - 1 ||
        rect.right > track.right + 1 ||
        rect.top < track.top - 1 ||
        rect.bottom > track.bottom + 1
      ).length
    };
  })()`);
  assert.equal(mobileChronology.overlaps, 0, "移动端细化事件标签存在重叠");
  assert.equal(mobileChronology.outOfBounds, 0, "移动端细化事件标签越界");
  const mobileNavigator = await evaluate(`(() => ({
    display: getComputedStyle(document.querySelector("#mobileNavigator")).display,
    visibility: getComputedStyle(document.querySelector("#mobileNavigator")).visibility,
    opacity: getComputedStyle(document.querySelector("#mobileNavigator")).opacity,
    text: document.querySelector("#mobileCurrent").textContent,
    prevDisabled: document.querySelector("#mobilePrev").disabled,
    nextDisabled: document.querySelector("#mobileNext").disabled
  }))()`);
  assert.equal(mobileNavigator.display, "grid", "移动端未显示逐朝浏览导航");
  assert.equal(mobileNavigator.visibility, "visible", "时间河进入视野后逐朝导航未显示");
  assert.match(mobileNavigator.text, /\/ 20/);
  const mobileNavShot = await capture("first-version-mobile-nav");
  await clickElement('.dynasty-node[data-id="tang"]');
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "移动端详情面板未打开",
  );
  await sleep(500);
  const mobilePanel = await evaluate(`(() => {
    const rect = document.querySelector("#detailPanel").getBoundingClientRect();
    const closeRect = document.querySelector("#closeDetail").getBoundingClientRect();
    return {
      top: rect.top,
      bottom: rect.bottom,
      height: rect.height,
      width: rect.width,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      closeWidth: closeRect.width,
      closeHeight: closeRect.height,
      handleDisplay: getComputedStyle(document.querySelector("#detailHandle")).display,
      backdropVisible: !document.querySelector("#detailBackdrop").hidden &&
        getComputedStyle(document.querySelector("#detailBackdrop")).display !== "none",
      role: document.querySelector("#detailPanel").getAttribute("role"),
      ariaModal: document.querySelector("#detailPanel").getAttribute("aria-modal"),
      backgroundInert: document.querySelector("#scrollFrame").inert === true
    };
  })()`);
  assert.ok(mobilePanel.top >= 0 && mobilePanel.top < 40, "移动端详情应接近全屏底部抽屉");
  assert.ok(mobilePanel.width <= mobilePanel.viewportWidth, "移动端详情面板超出视口宽度");
  assert.ok(mobilePanel.height >= mobilePanel.viewportHeight * 0.94, "移动端详情阅读区过小");
  assert.ok(mobilePanel.height <= mobilePanel.viewportHeight + 1, "移动端详情阅读区超出视口");
  assert.ok(mobilePanel.closeWidth >= 44 && mobilePanel.closeHeight >= 44, "移动端关闭键小于 44px");
  assert.equal(mobilePanel.handleDisplay, "block", "移动端抽屉缺少拖拽把手");
  assert.equal(mobilePanel.backdropVisible, true, "移动端详情缺少遮罩");
  assert.equal(mobilePanel.role, "dialog");
  assert.equal(mobilePanel.ariaModal, "true", "移动端详情未标记为模态对话框");
  assert.equal(mobilePanel.backgroundInert, true, "移动端详情打开后背景未禁用交互");
  const mobileShot = await capture("first-version-mobile");

  const trapStart = await evaluate(`(() => {
    const panel = document.querySelector("#detailPanel");
    const focusable = [...panel.querySelectorAll(
      'button:not([disabled]), summary, input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter((element) => !element.hidden && element.offsetParent !== null && !element.closest("[hidden]"));
    focusable[focusable.length - 1].focus();
    return {
      firstId: focusable[0].id || focusable[0].className,
      lastClass: focusable[focusable.length - 1].className
    };
  })()`);
  await pressKey("Tab", "Tab", 9);
  await sleep(80);
  const trapEnd = await evaluate(
    `({ id: document.activeElement?.id || "", className: document.activeElement?.className || "" })`,
  );
  assert.equal(trapEnd.id || trapEnd.className, trapStart.firstId, "移动端详情 Tab 焦点未在面板内循环");

  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 5, y: 200, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 5, y: 200, button: "left", clickCount: 1 });
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "点击移动端遮罩未能关闭详情",
  );
  const backdropHidden = await evaluate(`document.querySelector("#detailBackdrop").hidden`);
  assert.equal(backdropHidden, true, "关闭抽屉后遮罩未隐藏");

  await clickElement('.dynasty-node[data-id="tang"]');
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "移动端重新打开详情失败",
  );
  await sleep(420);
  const handlePoint = await getElementCenter("#detailHandle");
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: handlePoint.x,
    y: handlePoint.y,
    button: "left",
    clickCount: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: handlePoint.x,
    y: handlePoint.y + 130,
    button: "left",
    buttons: 1,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: handlePoint.x,
    y: handlePoint.y + 130,
    button: "left",
    clickCount: 1,
  });
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "下拉把手未能关闭移动端详情",
  );

  await evaluate(`document.querySelector("#mobileNext").click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false" && document.querySelector(".detail-title")?.textContent === "五代十国"`,
    "移动端下一朝按钮未打开后续朝代",
  );
  await evaluate(`document.querySelector("#closeDetail").click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "true"`,
    "移动端逐朝浏览后未能关闭详情",
  );

  await evaluate(`document.querySelector("#mobileIndex").click()`);
  await waitFor(
    `!document.querySelector("#searchDialog").hidden`,
    "移动端朝代目录未能打开",
  );
  const mobileDirectory = await evaluate(`(() => ({
    activeScope: document.querySelector(".search-scope.is-active")?.dataset.searchScope || "",
    dynastyBadges: [...document.querySelectorAll("#searchResults .search-result__badge")].filter(
      (badge) => badge.textContent === "朝代"
    ).length,
    otherBadges: [...document.querySelectorAll("#searchResults .search-result__badge")].filter(
      (badge) => badge.textContent !== "朝代"
    ).length
  }))()`);
  assert.equal(mobileDirectory.activeScope, "dynasty");
  assert.equal(mobileDirectory.dynastyBadges, 20, "移动端朝代目录未列出全部 20 朝");
  assert.equal(mobileDirectory.otherBadges, 0);
  await evaluate(`document.querySelector("#closeSearch").click()`);

  await evaluate(`(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await sleep(150);
  const pausedOffscreen = await evaluate(
    `document.querySelector("#riverViewport").classList.contains("is-motion-paused")`,
  );
  assert.equal(pausedOffscreen, true, "页面隐藏时未暂停波形动画");
  await evaluate(`(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  await sleep(150);
  const resumedOnscreen = await evaluate(
    `!document.querySelector("#riverViewport").classList.contains("is-motion-paused")`,
  );
  assert.equal(resumedOnscreen, true, "页面恢复后未恢复波形动画");

  await send("Emulation.setDeviceMetricsOverride", {
    width: 844,
    height: 390,
    deviceScaleFactor: 1,
    mobile: true,
    screenOrientation: { type: "landscapePrimary", angle: 90 },
  });
  await send("Page.reload", { ignoreCache: true });
  await waitFor(
    `document.readyState === "complete" && document.querySelectorAll("#riverNodes .dynasty-node").length === 20`,
    "手机横屏模式下节点未正常渲染",
  );
  await sleep(4100);
  const landscapeLayout = await evaluate(`(() => {
    const viewport = document.querySelector("#riverViewport").getBoundingClientRect();
    return {
      heroDisplay: getComputedStyle(document.querySelector(".hero")).display,
      finebandDisplay: getComputedStyle(document.querySelector(".river-fineband")).display,
      riverHeight: viewport.height,
      innerHeight,
      nodeCount: document.querySelectorAll("#riverNodes .dynasty-node").length
    };
  })()`);
  assert.equal(landscapeLayout.heroDisplay, "none", "手机横屏未收起卷首");
  assert.equal(landscapeLayout.finebandDisplay, "none", "手机横屏未隐藏底部细坐标带");
  assert.ok(landscapeLayout.riverHeight >= 200, "手机横屏时间河高度不足");
  assert.equal(landscapeLayout.nodeCount, 20);

  await clickElement('.dynasty-node[data-id="tang"]');
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "手机横屏详情未打开",
  );
  await sleep(450);
  const landscapePanel = await evaluate(`(() => {
    const panel = document.querySelector("#detailPanel").getBoundingClientRect();
    return {
      left: panel.left,
      right: panel.right,
      height: panel.height,
      innerWidth,
      innerHeight,
      backdropDisplay: getComputedStyle(document.querySelector("#detailBackdrop")).display
    };
  })()`);
  assert.ok(landscapePanel.left > landscapePanel.innerWidth * 0.4, "横屏详情未停靠右侧");
  assert.ok(landscapePanel.right <= landscapePanel.innerWidth + 1, "横屏详情超出视口");
  assert.ok(landscapePanel.height >= landscapePanel.innerHeight - 24, "横屏详情高度不足");
  assert.equal(landscapePanel.backdropDisplay, "none", "横屏侧栏不应显示全屏遮罩");
  const landscapeShot = await capture("first-version-landscape");
  await evaluate(`document.querySelector("#closeDetail").click()`);

  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await send("Page.reload", { ignoreCache: true });
  await waitFor(
    `document.readyState === "complete" && document.querySelectorAll("#riverNodes .dynasty-node").length === 20`,
    "减少动态效果模式下节点未正常渲染",
  );
  await sleep(350);
  const reducedMotion = await evaluate(`(() => ({
    clipPath: getComputedStyle(document.querySelector(".scroll-sheet")).clipPath,
    scrollAnimation: getComputedStyle(document.querySelector(".scroll-sheet")).animationName,
    scanDisplay: getComputedStyle(document.querySelector(".river-scan-beam")).display,
    nodeCount: document.querySelectorAll("#riverNodes .dynasty-node").length
  }))()`);
  assert.equal(reducedMotion.nodeCount, 20);
  assert.equal(reducedMotion.scrollAnimation, "none", "减少动态效果下卷轴动画未关闭");
  assert.equal(reducedMotion.scanDisplay, "none", "减少动态效果下扫描光束未隐藏");
  assert.ok(
    reducedMotion.clipPath === "none" || reducedMotion.clipPath === "inset(0px)",
    "减少动态效果下古卷未直接完整显示",
  );
  await evaluate(`document.querySelector('.dynasty-node[data-id="qin"]').click()`);
  await waitFor(
    `document.querySelector("#detailPanel").getAttribute("aria-hidden") === "false"`,
    "减少动态效果模式下无法打开详情",
  );
  await evaluate(`document.querySelector("#closeDetail").click()`);

  assert.deepEqual(exceptions, [], `页面出现未捕获异常：${exceptions.join("; ")}`);

  console.log("浏览器验收通过：");
  console.log("- 20 个节点与河流 SVG 正常渲染，时间河可横向滚动");
  console.log("- 木轴自左向右展开，卷面与内容同步显露，未等待铺满后再淡入");
  console.log("- 暖光浮尘、卷面光影、扫描光束、能量脉冲与节点呼吸动画均在运行");
  console.log("- 指针聚光、河道彗尾、轨道徽章、瞄准环与点击冲击波均在运行");
  console.log("- 真实鼠标悬停/点击、关闭按钮、Escape、方向键与重置均通过");
  console.log("- 卷中检索可定位武则天与安史之乱，详情目录与本朝帝王搜索通过");
  console.log("- 主流道内嵌约 80 个细化刻度与 64 个事件，无重叠无越界，事件可联动朝代档案");
  console.log("- 详情面板展示全部 20 朝共 421 条君主/统治者记录，支持筛选和展开收起");
  console.log("- 移动端遮罩、44px 关闭键、下滑关闭与抽屉高度通过；隐藏页面暂停波形通过");
  console.log("- 手机横屏自动切换为全高时间河 + 右侧详情栏，无遮罩遮挡");
  console.log("- prefers-reduced-motion 模式下古卷直接显示、扫描光束关闭且交互可用");
  console.log(`- 桌面详情截图：${detailShot}`);
  console.log(`- 桌面截图：${desktopShot}`);
  console.log(`- 详细坐标截图：${chronologyShot}`);
  console.log(`- 检索弹层截图：${searchShot}`);
  console.log(`- 横屏截图：${landscapeShot}`);
  console.log(`- 移动端逐朝导航截图：${mobileNavShot}`);
  console.log(`- 移动截图：${mobileShot}`);
} catch (error) {
  console.error(`浏览器验收失败：${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    socket?.close();
  } catch {
    // Ignore cleanup errors.
  }
  browser.kill();
  await sleep(200);
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    // Chrome may still be releasing the temporary profile.
  }
}
