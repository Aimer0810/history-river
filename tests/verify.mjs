import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

function read(relativePath) {
  return readFileSync(join(root, relativePath), "utf8");
}

const html = read("index.html");
const css = read("core.css");
const scrollCss = read("scroll-theme.css");
const dataSource = read("data/dynasties.js");
const chronologySource = read("data/chronology.js");
const rulerSources = [
  read("data/rulers-early.js"),
  read("data/rulers-middle.js"),
  read("data/rulers-late.js"),
];

const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(dataSource, sandbox);
vm.runInContext(chronologySource, sandbox);
rulerSources.forEach((source) => vm.runInContext(source, sandbox));
const data = sandbox.window.DYNASTY_DATA;
const chronology = sandbox.window.CHRONO_DETAIL;
const rulers = {
  ...sandbox.window.CHRONO_RULERS_EARLY,
  ...sandbox.window.CHRONO_RULERS_MIDDLE,
  ...sandbox.window.CHRONO_RULERS_LATE,
};

check(Boolean(data?.meta), "缺少 meta 数据");
check(Array.isArray(data?.dynasties), "dynasties 必须是数组");
check(data.dynasties.length === 20, `主线节点应为 20 个，实际 ${data.dynasties.length}`);
check(data.meta.scaleStart === -2070, "时间范围起点应为 -2070");
check(data.meta.scaleEnd === 1912, "时间范围终点应为 1912");
check(data.meta.detailVersion === 2, "详细档案数据版本应为 2");
check(chronology && Array.isArray(chronology.events), "缺少详细事件坐标数据");
check(Boolean(chronology?.tickScale), "缺少细化年份刻度配置");
check((chronology?.events?.length || 0) >= 60, "详细事件坐标数量不足");
check(chronology?.tickScale?.minorStep === 50, "小刻度步长应为 50 年");
const rulerTotal = Object.values(rulers).reduce(
  (total, entries) => total + (Array.isArray(entries) ? entries.length : 0),
  0,
);
check(Object.keys(rulers).length === 20, `帝王数据应覆盖 20 个节点，实际 ${Object.keys(rulers).length}`);
check(rulerTotal >= 400, `帝王数据总量不足：${rulerTotal}`);

data.dynasties.forEach((dynasty) => {
  const entries = rulers[dynasty.id];
  check(Array.isArray(entries) && entries.length > 0, `节点 ${dynasty.id} 缺少帝王世系`);
  (entries || []).forEach((ruler, rulerIndex) => {
    const label = `${dynasty.id}[${rulerIndex}] ${ruler.title || "?"}`;
    ["title", "name", "regime", "reign", "summary"].forEach((field) => {
      check(typeof ruler[field] === "string" && ruler[field].trim(), `${label} 缺少 ${field}`);
    });
    check(
      Array.isArray(ruler.events) && ruler.events.length > 0,
      `${label} 缺少重要事件`,
    );
    check(typeof ruler.note === "string", `${label} note 字段无效`);
  });
});

const requiredFields = [
  "id",
  "name",
  "period",
  "startYear",
  "endYear",
  "capital",
  "summary",
  "highlights",
  "features",
  "note",
];
const requiredDetailFields = [
  "founder",
  "government",
  "territory",
  "society",
  "economy",
  "cultureTech",
  "foreignRelations",
  "timeline",
  "decline",
  "legacy",
];
const ids = new Set();

data.dynasties.forEach((dynasty, index) => {
  requiredFields.forEach((field) => {
    check(field in dynasty, `节点 ${dynasty.id || index} 缺少字段 ${field}`);
  });
  requiredDetailFields.forEach((field) => {
    check(field in dynasty, `节点 ${dynasty.id || index} 缺少详细档案字段 ${field}`);
  });
  check(/^[a-z0-9-]+$/.test(dynasty.id), `节点 id 格式无效：${dynasty.id}`);
  check(!ids.has(dynasty.id), `节点 id 重复：${dynasty.id}`);
  ids.add(dynasty.id);
  check(dynasty.startYear <= dynasty.endYear, `节点 ${dynasty.id} 起止年份颠倒`);
  check(
    index === 0 || dynasty.startYear >= data.dynasties[index - 1].startYear,
    `节点 ${dynasty.id} 未按时间顺序排列`,
  );
  check(Array.isArray(dynasty.highlights), `节点 ${dynasty.id} highlights 必须是数组`);
  check(Array.isArray(dynasty.features), `节点 ${dynasty.id} features 必须是数组`);
  check(Array.isArray(dynasty.timeline), `节点 ${dynasty.id} timeline 必须是数组`);
  check(
    Array.isArray(dynasty.timeline) && dynasty.timeline.length >= 4,
    `节点 ${dynasty.id} timeline 至少应有 4 项`,
  );
  if (Array.isArray(dynasty.timeline)) {
    dynasty.timeline.forEach((entry, timelineIndex) => {
      check(Boolean(entry.year), `节点 ${dynasty.id} 年表第 ${timelineIndex + 1} 项缺少年份`);
      check(Boolean(entry.event), `节点 ${dynasty.id} 年表第 ${timelineIndex + 1} 项缺少事件`);
    });
  }
});

const parseHistoricalYear = (text) => {
  const match = String(text || "").match(/(前)?\s*(\d+)/);
  if (!match) return null;
  const value = Number(match[2]);
  return match[1] ? -value : value;
};
const missingEventTargets = chronology.events.filter((event) => {
  const dynasty = data.dynasties.find((entry) => entry.id === event.dynastyId);
  return (
    !dynasty ||
    !Array.isArray(dynasty.timeline) ||
    !dynasty.timeline.some((entry) => parseHistoricalYear(entry.year) === event.year)
  );
});
check(
  missingEventTargets.length === 0,
  `有 ${missingEventTargets.length} 条主流道事件无法在对应年表中定位`,
);

const requiredIds = [
  "app",
  "resetView",
  "usageHint",
  "riverViewport",
  "riverTrack",
  "riverSvg",
  "riverNodes",
  "hoverCard",
  "detailPanel",
  "detailContent",
  "closeDetail",
  "riverFineband",
  "riverFineAxis",
  "riverFineTicks",
  "riverFineEvents",
  "openSearch",
  "searchDialog",
  "closeSearch",
  "searchInput",
  "searchScopes",
  "searchStatus",
  "searchResults",
  "detailBackdrop",
  "detailHandle",
  "detailAnnounce",
];

requiredIds.forEach((id) => {
  check(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
});

check(
  html.indexOf("./data/dynasties.js") <
    html.indexOf("./data/chronology.js") &&
    html.indexOf("./data/chronology.js") < html.indexOf("./app.js"),
  "数据与详细坐标脚本必须先于 app.js 按顺序加载",
);
check(
  !/(?:src|href)=["']https?:\/\//i.test(html),
  "第一版不应引用外部网络资源",
);

const requiredSelectors = [
  ".river-path",
  ".river-flow",
  ".river-ripple",
  ".dynasty-node",
  ".dynasty-node__pin",
  ".hover-card",
  ".detail-panel",
];
requiredSelectors.forEach((selector) => {
  check(
    css.includes(selector) || scrollCss.includes(selector),
    `主题样式缺少 ${selector}`,
  );
});
check(/href="\.\/scroll-theme\.css(\?[^"]*)?"/.test(html), "index.html 未加载古卷主题样式");
check(/href="\.\/core\.css(\?[^"]*)?"/.test(html), "index.html 未加载精简基础样式");
check(!html.includes("styles.css"), "index.html 仍在引用旧 styles.css");
check(!existsSync(join(root, "styles.css")), "旧 styles.css 应已删除");
check(scrollCss.includes("scroll-unroll"), "缺少古卷展开动画");
check(scrollCss.includes(".scroll-rod"), "缺少古卷木轴样式");
check(scrollCss.includes(".search-panel"), "缺少全局检索弹层样式");
check(scrollCss.includes(".detail-toc"), "缺少详情目录样式");
check(scrollCss.includes(".ruler-search"), "缺少本朝帝王搜索样式");
check(scrollCss.includes(".detail-backdrop"), "缺少移动端详情遮罩样式");
check(scrollCss.includes("is-motion-paused"), "缺少离屏暂停波形动画样式");

const appPath = join(root, "app.js");
check(existsSync(appPath), "缺少 app.js");

if (existsSync(appPath)) {
  const appSource = read("app.js");
  const syntax = spawnSync(process.execPath, ["--check", appPath], {
    encoding: "utf8",
  });
  check(syntax.status === 0, `app.js 语法检查失败：${syntax.stderr.trim()}`);

  const requiredBehaviorTokens = [
    "DYNASTY_DATA",
    "riverNodes",
    "hoverCard",
    "detailPanel",
    "aria-hidden",
    "keydown",
    "Escape",
    "ResizeObserver",
    "has-detail",
    "is-active",
    "CHRONO_DETAIL",
    "buildSearchIndex",
    "openRulerResult",
    "syncRiverMotion",
    "detailBackdrop",
  ];
  requiredBehaviorTokens.forEach((token) => {
    check(appSource.includes(token), `app.js 缺少关键实现标记：${token}`);
  });
}

if (failures.length > 0) {
  console.error(`验收失败（${failures.length} 项）：`);
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log("验收通过：");
console.log(`- ${data.dynasties.length} 个主线节点，时间范围 ${data.meta.scaleStart} 至 ${data.meta.scaleEnd}`);
console.log("- 详细档案字段与关键年表结构完整");
console.log(
  `- 主时间河细化层配置 ${chronology.tickScale.minorStep} 年刻度与 ${chronology.events.length} 个重大事件`,
);
console.log(`- 20 个朝代共 ${rulerTotal} 位君主的世系与重要事件数据完整`);
console.log("- HTML DOM 契约完整，无外部网络资源");
console.log("- CSS 动态节点、河道与详情选择器完整");
console.log("- app.js 语法与关键交互标记检查通过");
