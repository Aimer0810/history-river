(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const DEFAULT_RANGE_START = -2070;
  const DEFAULT_RANGE_END = 1912;

  const NODE_COLLISION_GAP = 10;
  const BASE_LANE_GAP = 12;
  const TIER_GAP = 8;
  const EDGE_INSET_Y = 8;
  const RIVER_SAMPLE_STEP = 22;
  const RIVER_FINEBAND_HEIGHT = 160;
  const REVEAL_WINDOW_MS = 700;
  const REVEAL_SETTLE_MS = 380;

  const els = {};
  const riverPaths = {};

  const state = {
    ready: false,
    fatal: false,
    dynasties: [],
    rangeStart: DEFAULT_RANGE_START,
    rangeEnd: DEFAULT_RANGE_END,
    domainStart: DEFAULT_RANGE_START,
    domainEnd: DEFAULT_RANGE_END - 1,
    ordinalSpan: DEFAULT_RANGE_END - DEFAULT_RANGE_START - 1,
    nodes: [],
    modelById: new Map(),
    metrics: null,
    lastViewportHeight: 0,
    observedViewportWidth: 0,
    activeId: null,
    hoverId: null,
    hoverCardHidden: true,
    suppressFocusHoverId: null,
    revealUntil: 0,
    revealTimer: 0,
    resizeRaf: 0,
    pendingRelayout: null,
    resizeObserver: null,
    drag: null,
    dragging: false,
    suppressClickUntil: 0,
    scrollAnimationRaf: 0,
    scrollAnimationToken: 0,
    scrollAnimationPrevBehavior: null,
    riverEnergy: 0,
    riverEnergyRaf: 0,
    mobileNavIndex: -1,
    lastRiverScrollLeft: null,
    pointerRaf: 0,
    riverWaveRaf: 0,
    riverMetrics: null,
    riverWaveTime: 0,
    riverInView: true,
    intersectionObserver: null,
    reducedMotionQuery: null,
    searchOpen: false,
    searchLastFocus: null,
    searchScope: "all",
    searchIndex: null,
    searchResultItems: [],
    detailDrag: null,
    touchStart: null,
  };

  const RULER_SEARCH_ALIASES = {
    唐太宗: ["贞观"],
    唐高宗: ["永徽"],
    唐玄宗: ["开元", "天宝"],
    唐肃宗: ["至德"],
    唐代宗: ["大历"],
    宋太祖: ["建隆"],
    宋太宗: ["太平兴国", "雍熙"],
    宋真宗: ["景德"],
    宋仁宗: ["庆历", "嘉祐"],
    宋神宗: ["熙宁", "元丰"],
    宋徽宗: ["崇宁"],
    明太祖: ["洪武"],
    明惠帝: ["建文"],
    明成祖: ["永乐"],
    明仁宗: ["洪熙"],
    明宣宗: ["宣德"],
    明英宗: ["正统", "天顺"],
    明代宗: ["景泰"],
    明宪宗: ["成化"],
    明孝宗: ["弘治"],
    明武宗: ["正德"],
    明世宗: ["嘉靖"],
    明穆宗: ["隆庆"],
    明神宗: ["万历"],
    明光宗: ["泰昌"],
    明熹宗: ["天启"],
    明思宗: ["崇祯"],
    清圣祖: ["康熙"],
    清世宗: ["雍正"],
    清高宗: ["乾隆"],
    清仁宗: ["嘉庆"],
    清宣宗: ["道光"],
    清文宗: ["咸丰"],
    清穆宗: ["同治"],
    清德宗: ["光绪"],
    清宣统帝: ["宣统"],
    元世祖: ["至元"],
    李世民: ["贞观"],
    李治: ["永徽"],
    李隆基: ["开元", "天宝"],
    李亨: ["至德"],
    李豫: ["大历"],
    赵匡胤: ["建隆"],
    赵光义: ["太平兴国", "雍熙"],
    赵恒: ["景德"],
    赵祯: ["庆历", "嘉祐"],
    赵顼: ["熙宁", "元丰"],
    赵佶: ["崇宁"],
    朱元璋: ["洪武"],
    朱允炆: ["建文"],
    朱棣: ["永乐"],
    朱高炽: ["洪熙"],
    朱瞻基: ["宣德"],
    朱祁镇: ["正统", "天顺"],
    朱祁钰: ["景泰"],
    朱见深: ["成化"],
    朱祐樘: ["弘治"],
    朱厚照: ["正德"],
    朱厚熜: ["嘉靖"],
    朱载坖: ["隆庆"],
    朱翊钧: ["万历"],
    朱常洛: ["泰昌"],
    朱由校: ["天启"],
    朱由检: ["崇祯"],
    玄烨: ["康熙"],
    胤禛: ["雍正"],
    弘历: ["乾隆"],
    颙琰: ["嘉庆"],
    旻宁: ["道光"],
    奕詝: ["咸丰"],
    载淳: ["同治"],
    载湉: ["光绪"],
    溥仪: ["宣统"],
    忽必烈: ["至元"],
    铁穆耳: ["元贞", "大德"],
  };

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function clamp(value, min, max) {
    if (max < min) return min;
    return Math.min(Math.max(value, min), max);
  }

  function padTwo(value) {
    return String(value).padStart(2, "0");
  }

  function makeEl(tagName, className, text) {
    const node = document.createElement(tagName);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /**
   * 历史纪年转连续序数：公元前为负、公元后为正，且没有公元 0 年。
   * 因此 -1 与 1 相邻，整个刻度上不存在被空出来的“0 年”。
   */
  function toOrdinal(year) {
    return year < 0 ? year : year - 1;
  }

  function prefersReducedMotion() {
    try {
      return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (error) {
      return false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Data validation                                                     */
  /* ------------------------------------------------------------------ */

  function validateDynastyData(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        message: "未找到朝代数据（window.DYNASTY_DATA），请确认 data/dynasties.js 已正确加载。",
      };
    }

    if (!Array.isArray(raw.dynasties)) {
      return { ok: false, message: "朝代数据格式不完整：缺少 dynasties 列表。" };
    }

    if (raw.dynasties.length === 0) {
      return { ok: false, message: "朝代数据为空：dynasties 列表中没有可展示的朝代。" };
    }

    const meta = raw.meta && typeof raw.meta === "object" && !Array.isArray(raw.meta) ? raw.meta : {};
    const rangeStart = Number.isFinite(meta.scaleStart) ? meta.scaleStart : DEFAULT_RANGE_START;
    const rangeEnd = Number.isFinite(meta.scaleEnd) ? meta.scaleEnd : DEFAULT_RANGE_END;

    if (!Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeStart >= 0 || rangeEnd <= 0 || rangeEnd <= rangeStart) {
      return { ok: false, message: "朝代数据的时间范围无效，无法绘制时间长河。" };
    }
    if (rangeStart === 0 || rangeEnd === 0) {
      return { ok: false, message: "朝代数据的时间范围不应包含公元 0 年。" };
    }

    const seenIds = new Set();

    for (let index = 0; index < raw.dynasties.length; index += 1) {
      const item = raw.dynasties[index];
      const label = `第 ${index + 1} 条朝代记录`;

      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return { ok: false, message: `${label}格式无效，应为对象。` };
      }

      const invalidFields = [];

      if (typeof item.id !== "string" || !item.id.trim()) invalidFields.push("id");
      if (typeof item.name !== "string" || !item.name.trim()) invalidFields.push("name");
      if (typeof item.period !== "string" || !item.period.trim()) invalidFields.push("period");
      if (typeof item.capital !== "string" || !item.capital.trim()) invalidFields.push("capital");
      if (typeof item.summary !== "string" || !item.summary.trim()) invalidFields.push("summary");
      if (typeof item.note !== "string" || !item.note.trim()) invalidFields.push("note");

      if (!Array.isArray(item.highlights) || item.highlights.length === 0 || item.highlights.some((entry) => typeof entry !== "string" || !entry.trim())) {
        invalidFields.push("highlights");
      }
      if (!Array.isArray(item.features) || item.features.length === 0 || item.features.some((entry) => typeof entry !== "string" || !entry.trim())) {
        invalidFields.push("features");
      }
      if (!Number.isInteger(item.startYear) || !Number.isInteger(item.endYear)) {
        invalidFields.push("startYear/endYear");
      }

      if (invalidFields.length > 0) {
        return { ok: false, message: `${label}缺少或含有无效字段：${invalidFields.join("、")}。` };
      }
      if (seenIds.has(item.id)) {
        return { ok: false, message: `朝代标识重复：${item.id}。` };
      }
      if (item.startYear === 0 || item.endYear === 0) {
        return { ok: false, message: `${label}使用了不存在的公元 0 年。` };
      }
      if (item.endYear < item.startYear) {
        return { ok: false, message: `${label}的结束年份早于起始年份。` };
      }

      seenIds.add(item.id);
    }

    return {
      ok: true,
      dynasties: raw.dynasties.slice(),
      rangeStart,
      rangeEnd,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Friendly error state                                                */
  /* ------------------------------------------------------------------ */

  function showFatalError(message) {
    state.fatal = true;
    state.ready = false;
    state.activeId = null;
    state.hoverId = null;
    state.revealUntil = 0;
    state.dragging = false;
    state.drag = null;

    cancelScrollAnimation();

    if (state.revealTimer) {
      window.clearTimeout(state.revealTimer);
      state.revealTimer = 0;
    }
    if (state.resizeRaf) {
      window.cancelAnimationFrame(state.resizeRaf);
      state.resizeRaf = 0;
    }
    if (state.resizeObserver) {
      try {
        state.resizeObserver.disconnect();
      } catch (error) {
        /* ignore */
      }
      state.resizeObserver = null;
    }

    const previousErrors = document.querySelectorAll("[data-river-error]");
    for (let i = 0; i < previousErrors.length; i += 1) {
      previousErrors[i].remove();
    }

    if (els.hoverCard) {
      els.hoverCard.hidden = true;
      els.hoverCard.classList.remove("is-below");
    }
    if (els.app) els.app.classList.remove("has-detail");
    if (els.detailPanel) els.detailPanel.setAttribute("aria-hidden", "true");
    if (els.detailContent) {
      els.detailContent.replaceChildren(makeEl("p", "detail-empty", "暂无可展示的朝代详情。"));
    }
    if (els.svg) els.svg.replaceChildren();
    if (els.riverTrack) els.riverTrack.style.width = "";

    const titleText = "时间长河暂时无法展开";
    const canUseStage = Boolean(els.nodes && els.viewport && els.track);

    if (canUseStage) {
      els.nodes.replaceChildren();

      const box = makeEl("div", "detail-empty");
      box.dataset.riverError = "true";
      box.setAttribute("role", "alert");
      box.style.position = "absolute";
      box.style.inset = "0";
      box.style.minHeight = "0";
      box.style.width = "100%";

      const wrap = makeEl("div");
      wrap.style.maxWidth = "560px";
      wrap.style.padding = "24px";

      const title = makeEl("strong", "", titleText);
      title.style.display = "block";
      title.style.marginBottom = "8px";
      title.style.color = "var(--ink)";
      title.style.fontFamily = "var(--font-display)";
      title.style.fontSize = "1.2rem";

      const description = makeEl("p", "", message);
      description.style.margin = "0";

      const hint = makeEl("p", "", "请检查 data/dynasties.js 是否完整加载后刷新页面。");
      hint.style.margin = "8px 0 0";
      hint.style.fontSize = "0.78rem";

      wrap.append(title, description, hint);
      box.append(wrap);
      els.nodes.append(box);
    } else if (document.body) {
      const banner = makeEl("p", "noscript-note", `${titleText}：${message}`);
      banner.dataset.riverError = "true";
      banner.setAttribute("role", "alert");
      document.body.append(banner);
    }
  }

  function handleRuntimeError(error) {
    if (window.console && typeof window.console.error === "function") {
      window.console.error("[时间长河] 运行异常", error);
    }
    if (!state.fatal) {
      showFatalError("页面初始化或重排时遇到问题，请刷新后重试。");
    }
  }

  /* ------------------------------------------------------------------ */
  /* River SVG                                                           */
  /* ------------------------------------------------------------------ */

  function buildRiverSvg() {
    const track = els.svg ? els.svg.parentElement : null;
    ["riverFlowSvg", "riverStrokesLayer", "riverMists", "riverOverlaySvg"].forEach((id) => {
      const stale = document.getElementById(id);
      if (stale) stale.remove();
    });

    els.svg.replaceChildren();
    Object.keys(riverPaths).forEach((key) => delete riverPaths[key]);

    const defs = document.createElementNS(SVG_NS, "defs");

    const depthGradient = document.createElementNS(SVG_NS, "linearGradient");
    depthGradient.setAttribute("id", "river-depth-gradient");
    depthGradient.setAttribute("x1", "0");
    depthGradient.setAttribute("y1", "0");
    depthGradient.setAttribute("x2", "0");
    depthGradient.setAttribute("y2", "1");
    [
      ["0%", "#f2efe0", "0.56"],
      ["34%", "#cbd9ce", "0.66"],
      ["70%", "#95b8ac", "0.68"],
      ["100%", "#5e8b81", "0.74"],
    ].forEach(([offset, color, opacity]) => {
      const stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", color);
      stop.setAttribute("stop-opacity", opacity);
      depthGradient.append(stop);
    });
    defs.append(depthGradient);

    const sheenGradient = document.createElementNS(SVG_NS, "linearGradient");
    sheenGradient.setAttribute("id", "river-sheen-gradient");
    sheenGradient.setAttribute("x1", "0");
    sheenGradient.setAttribute("y1", "0");
    sheenGradient.setAttribute("x2", "1");
    sheenGradient.setAttribute("y2", "0");
    [
      ["0%", "0.03"],
      ["18%", "0.13"],
      ["38%", "0.04"],
      ["62%", "0.11"],
      ["82%", "0.03"],
      ["100%", "0.09"],
    ].forEach(([offset, opacity]) => {
      const stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", "#fff8e7");
      stop.setAttribute("stop-opacity", opacity);
      sheenGradient.append(stop);
    });
    defs.append(sheenGradient);
    els.svg.append(defs);

    const addLayers = (svg, layers) => {
      layers.forEach(([key, tagName, className]) => {
        const element = document.createElementNS(SVG_NS, tagName);
        element.setAttribute("class", className);
        if (tagName === "path") element.setAttribute("d", "");
        svg.append(element);
        riverPaths[key] = element;
      });
    };

    const makeSvgLayer = (id, className) => {
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("id", id);
      svg.setAttribute("class", className);
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("aria-hidden", "true");
      return svg;
    };

    // 静态底层：只绘制一次，模糊滤镜不会被反复重算。
    addLayers(els.svg, [
      ["wash", "path", "river-path river-path--wash"],
      ["deep", "path", "river-deep"],
      ["channelGlow", "path", "river-channel-glow"],
    ]);

    // 运动层：只放无滤镜、由 JS 降频重绘的河道路径。
    els.flowSvg = makeSvgLayer("riverFlowSvg", "river-svg river-svg--flow");
    addLayers(els.flowSvg, [
      ["body", "path", "river-path river-path--body"],
      ["highlight", "path", "river-highlight"],
      ["channel", "path", "river-channel"],
      ["shoreTop", "path", "river-shore river-shore--top"],
      ["shoreBottom", "path", "river-shore river-shore--bottom"],
      ["flowA", "path", "river-flow river-flow--a"],
      ["flowB", "path", "river-flow river-flow--b"],
      ["flowC", "path", "river-flow river-flow--c"],
    ]);

    // 笔触纹理：整体平移交给独立合成层，内部路径保持静止。
    els.strokesLayer = makeEl("div", "river-strokes-layer");
    els.strokesLayer.id = "riverStrokesLayer";
    els.strokesLayer.setAttribute("aria-hidden", "true");
    els.strokesSvg = makeSvgLayer("riverStrokesSvg", "river-strokes-svg");
    const strokesGroup = document.createElementNS(SVG_NS, "g");
    strokesGroup.setAttribute("class", "river-strokes");
    els.strokesSvg.append(strokesGroup);
    els.strokesLayer.append(els.strokesSvg);
    riverPaths.strokes = strokesGroup;

    // 墨雾：HTML 图层 + 径向渐变，替代 SVG blur 滤镜。
    els.mists = makeEl("div", "river-mists");
    els.mists.id = "riverMists";
    els.mists.setAttribute("aria-hidden", "true");
    riverPaths.mist = els.mists;

    // 静态覆盖层：粒子、芦苇、岸线回声、细波与涌光，一次绘制。
    els.overlaySvg = makeSvgLayer("riverOverlaySvg", "river-svg river-svg--overlay");
    const overlayDefs = document.createElementNS(SVG_NS, "defs");
    const addGlow = (id, stops) => {
      const gradient = document.createElementNS(SVG_NS, "radialGradient");
      gradient.setAttribute("id", id);
      gradient.setAttribute("cx", "50%");
      gradient.setAttribute("cy", "50%");
      gradient.setAttribute("r", "50%");
      stops.forEach(([offset, color, opacity]) => {
        const stop = document.createElementNS(SVG_NS, "stop");
        stop.setAttribute("offset", offset);
        stop.setAttribute("stop-color", color);
        stop.setAttribute("stop-opacity", opacity);
        gradient.append(stop);
      });
      overlayDefs.append(gradient);
    };
    addGlow("river-particle-glow", [
      ["0%", "#ffecc0", "0.95"],
      ["24%", "#ffe8b6", "0.72"],
      ["58%", "#e2b877", "0.2"],
      ["100%", "#e2b877", "0"],
    ]);
    addGlow("river-particle-rose", [
      ["0%", "#f6d7bf", "0.95"],
      ["24%", "#ecb9a1", "0.7"],
      ["58%", "#c4735c", "0.18"],
      ["100%", "#c4735c", "0"],
    ]);
    addGlow("river-glint-glow", [
      ["0%", "#fff6dd", "0.92"],
      ["38%", "#ffe9bd", "0.5"],
      ["100%", "#ffe9bd", "0"],
    ]);
    els.overlaySvg.append(overlayDefs);
    addLayers(els.overlaySvg, [
      ["reeds", "g", "river-reeds"],
      ["rippleTop", "path", "river-ripple river-ripple--top"],
      ["rippleBottom", "path", "river-ripple river-ripple--bottom"],
      ["bankEchoTop", "path", "river-bank-echo river-bank-echo--top"],
      ["bankEchoBottom", "path", "river-bank-echo river-bank-echo--bottom"],
      ["surge", "path", "river-surge"],
      ["particles", "g", "river-particles"],
    ]);

    if (track) {
      let anchor = els.svg;
      [els.flowSvg, els.strokesLayer, els.mists, els.overlaySvg].forEach((layer) => {
        anchor.after(layer);
        anchor = layer;
      });
    }
  }

  /**
   * 河道中心线：横坐标即屏幕像素坐标，节点与 SVG 共用同一条曲线。
   */
  function riverCenterlineY(x, height) {
    const amplitude = clamp(height * 0.052, 15, 28);
    return (
      height * 0.495 +
      Math.sin(x * 0.0027 + 0.18) * amplitude * 0.52 +
      Math.sin(x * 0.0061 + 1.34) * amplitude * 0.3 +
      Math.sin(x * 0.0122 + 0.58) * amplitude * 0.18
    );
  }

  function riverHalfWidth(x, height) {
    const base = clamp(height * 0.118, 40, 62);
    const swell =
      1 +
      Math.sin(x * 0.00185 + 0.46) * 0.3 +
      Math.sin(x * 0.00435 + 1.72) * 0.14 +
      Math.sin(x * 0.0108 + 0.24) * 0.055;
    return base * clamp(swell, 0.58, 1.56);
  }

  function riverTopOffset(x, height, halfWidth) {
    return (
      -halfWidth * (0.84 + Math.sin(x * 0.0048 + 0.9) * 0.14) +
      Math.sin(x * 0.029 + 0.3) * 2.1 +
      Math.sin(x * 0.061 + 1.1) * 1.05
    );
  }

  function riverBottomOffset(x, height, halfWidth) {
    return (
      halfWidth * (0.88 + Math.sin(x * 0.0041 + 2.35) * 0.14) +
      Math.sin(x * 0.026 + 1.7) * 2.2 +
      Math.sin(x * 0.057 + 0.4) * 1.1
    );
  }

  function riverBankPoint(x, height, side) {
    const center = riverCenterlineY(x, height);
    const halfWidth = riverHalfWidth(x, height);
    return side === "top"
      ? center + riverTopOffset(x, height, halfWidth)
      : center + riverBottomOffset(x, height, halfWidth);
  }

  function riverWaveShift(x, time, phase, amplitude) {
    return (
      (Math.sin(x * 0.014 - time * 2.15 + phase) * 0.62 +
        Math.sin(x * 0.025 + time * 1.28 + phase * 0.73) * 0.38) *
      amplitude
    );
  }

  function sampleRiverX(width) {
    const limit = Math.max(1, width);
    const values = [];
    for (let x = 0; x < limit; x += RIVER_SAMPLE_STEP) values.push(x);
    values.push(limit);
    return values;
  }

  function buildRiverBand(width, height, topOffset, bottomOffset) {
    const xs = sampleRiverX(width);
    const top = [];
    const bottom = [];

    xs.forEach((x) => {
      const center = riverCenterlineY(x, height);
      const halfWidth = riverHalfWidth(x, height);
      top.push([x, center + topOffset(x, height, halfWidth)]);
      bottom.push([x, center + bottomOffset(x, height, halfWidth)]);
    });

    const topPath = top
      .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`)
      .join(" ");
    const bottomPath = bottom
      .slice()
      .reverse()
      .map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(2)}`)
      .join(" ");
    return `${topPath} ${bottomPath} Z`;
  }

  function buildRiverLine(width, height, offset) {
    const xs = sampleRiverX(width);
    return xs
      .map((x, index) => {
        const halfWidth = riverHalfWidth(x, height);
        const y = riverCenterlineY(x, height) + offset(x, height, halfWidth);
        return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`;
      })
      .join(" ");
  }

  function buildRiverParticles(width, height) {
    const group = riverPaths.particles;
    if (!group) return;
    group.replaceChildren();

    let index = 0;
    for (let x = 72; x < width - 60; x += 96) {
      const halfWidth = riverHalfWidth(x, height);
      const cx = x + ((index * 29) % 42);
      const lane = ((index * 37) % 9) / 8 - 0.5;
      const cy = riverCenterlineY(cx, height) + lane * halfWidth * 1.25;

      if (index % 6 === 0) {
        // 流光改用径向渐晕填充（无滤镜），ry 放大承载柔光范围。
        const glint = document.createElementNS(SVG_NS, "ellipse");
        glint.setAttribute("class", "river-data-glint");
        glint.setAttribute("cx", cx.toFixed(1));
        glint.setAttribute("cy", cy.toFixed(1));
        glint.setAttribute("rx", (8 + (index % 4) * 4).toFixed(1));
        glint.setAttribute("ry", "2.6");
        group.append(glint);
      } else {
        const particle = document.createElementNS(SVG_NS, "circle");
        particle.setAttribute("class", "river-particle");
        particle.setAttribute("cx", cx.toFixed(1));
        particle.setAttribute("cy", cy.toFixed(1));
        particle.setAttribute("r", (2.6 + (index % 4) * 0.85).toFixed(2));
        group.append(particle);
      }
      index += 1;
    }
  }

  function buildRiverMists(width, height) {
    const layer = riverPaths.mist;
    if (!layer) return;
    layer.replaceChildren();

    let index = 0;
    for (let x = 180; x < width - 100; x += 372) {
      const halfWidth = riverHalfWidth(x, height);
      const center = riverCenterlineY(x, height);
      const cx = x + ((index * 53) % 96);
      const cy = center + (((index * 31) % 7) / 6 - 0.5) * halfWidth * 1.15;
      const rx = 48 + (index % 5) * 15;
      const ry = 8 + (index % 4) * 3.2;
      const mist = makeEl("div", "river-mist");
      mist.style.left = `${(cx - rx).toFixed(1)}px`;
      mist.style.top = `${(cy - ry).toFixed(1)}px`;
      mist.style.width = `${(rx * 2).toFixed(1)}px`;
      mist.style.height = `${(ry * 2).toFixed(1)}px`;
      layer.append(mist);
      index += 1;
    }
  }

  function buildRiverStrokes(width, height) {
    const group = riverPaths.strokes;
    if (!group) return;
    group.replaceChildren();

    const step = 42;
    const patternLength = 12;
    const period = step * patternLength;
    const lanes = [-0.62, 0.36, -0.2, 0.64, -0.46, 0.1, 0.52, -0.32, 0.24, -0.68, 0.44, -0.04];
    const lengths = [18, 34, 24, 40, 20, 30, 16, 36, 26, 22, 38, 28];
    const waves = [1.4, 2.0, 1.1, 2.3, 1.6, 1.2, 2.1, 1.5, 1.3, 2.2, 1.7, 1.1];
    const opacities = [0.48, 0.62, 0.36, 0.66, 0.42, 0.56, 0.32, 0.6, 0.44, 0.64, 0.38, 0.54];

    let index = 0;
    for (let x = -period; x < width + period; x += step) {
      const slot = ((index % patternLength) + patternLength) % patternLength;
      const halfWidth = riverHalfWidth(x, height);
      const center = riverCenterlineY(x, height);
      const cy = center + lanes[slot] * halfWidth * 1.22;
      const length = lengths[slot];
      const wave = waves[slot];
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute(
        "d",
        `M${x.toFixed(1)} ${cy.toFixed(1)} Q${(x + length * 0.48).toFixed(1)} ${(cy - wave).toFixed(1)} ${(x + length).toFixed(1)} ${(cy - 0.2).toFixed(1)}`,
      );
      path.setAttribute(
        "class",
        `river-stroke${slot % 4 === 0 ? " river-stroke--light" : ""}${slot % 5 === 1 ? " river-stroke--strong" : ""}`,
      );
      path.style.opacity = opacities[slot].toFixed(2);
      group.append(path);
      index += 1;
    }
  }

  function buildRiverReeds(width, height) {
    const group = riverPaths.reeds;
    if (!group) return;
    group.replaceChildren();

    let index = 0;
    for (let x = 64; x < width - 50; x += 118) {
      const side = index % 2 === 0 ? "top" : "bottom";
      const baseX = x + ((index * 23) % 51);
      const baseY = riverBankPoint(baseX, height, side);
      const direction = side === "top" ? -1 : 1;

      if (index % 3 === 0) {
        const stone = document.createElementNS(SVG_NS, "ellipse");
        stone.setAttribute("class", "river-stone");
        stone.setAttribute("cx", (baseX + 8).toFixed(1));
        stone.setAttribute("cy", (baseY - direction * 2.5).toFixed(1));
        stone.setAttribute("rx", (3 + (index % 4) * 1.2).toFixed(1));
        stone.setAttribute("ry", (1.7 + (index % 3) * 0.45).toFixed(1));
        group.append(stone);
      }

      for (let blade = 0; blade < 3; blade += 1) {
        const startX = baseX + blade * 2.2;
        const length = 7 + ((index + blade * 3) % 8);
        const lean = (blade - 1) * 4 + (((index % 3) - 1) * 1.6);
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute(
          "d",
          `M${startX.toFixed(1)} ${baseY.toFixed(1)} Q${(startX + lean * 0.35).toFixed(1)} ${(baseY + direction * length * 0.55).toFixed(1)} ${(startX + lean).toFixed(1)} ${(baseY + direction * length).toFixed(1)}`,
        );
        path.setAttribute("class", "river-reed");
        group.append(path);
      }
      index += 1;
    }
  }

  function renderRiverComets(pathData) {
    const layer = els.riverComets;
    if (!layer) return;
    layer.replaceChildren();

    if (
      typeof CSS === "undefined" ||
      typeof CSS.supports !== "function" ||
      !CSS.supports("offset-path", 'path("M 0 0 L 10 0")')
    ) {
      layer.hidden = true;
      return;
    }

    layer.hidden = false;
    for (let index = 0; index < 10; index += 1) {
      const comet = makeEl(
        "span",
        `river-comet${index % 4 === 0 ? " river-comet--amber" : ""}`,
      );
      comet.style.offsetPath = `path("${pathData}")`;
      comet.style.animationDuration = `${7.2 + (index % 5) * 1.45}s`;
      comet.style.animationDelay = `-${(index * 1.67).toFixed(2)}s`;
      comet.style.setProperty("--comet-scale", `${0.78 + (index % 3) * 0.17}`);
      layer.append(comet);
    }
  }

  function drawRiverGeometry(metrics, time) {
    if (!riverPaths.body) return;

    const { width, height } = metrics;
    const waveTime = Number.isFinite(time) ? time : 0;

    riverPaths.body.setAttribute(
      "d",
      buildRiverBand(
        width,
        height,
        (x, h, w) =>
          riverTopOffset(x, h, w) + riverWaveShift(x, waveTime, 0.1, 5.5),
        (x, h, w) =>
          riverBottomOffset(x, h, w) + riverWaveShift(x, waveTime, 2.3, 5.2),
      ),
    );
    riverPaths.highlight.setAttribute(
      "d",
      buildRiverBand(
        width,
        height,
        (x, h, w) =>
          riverTopOffset(x, h, w) +
          w * 0.22 +
          Math.sin(x * 0.006 + 0.4) * w * 0.09 +
          riverWaveShift(x, waveTime, 0.72, 6.8),
        (x, h, w) =>
          -w * 0.04 +
          Math.sin(x * 0.008 + 1.2) * w * 0.1 +
          riverWaveShift(x, waveTime, 2.84, 6.5),
      ),
    );
    riverPaths.channel.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          Math.sin(x * 0.009 + 0.6) * w * 0.11 +
          riverWaveShift(x, waveTime, 0.45, 7.4),
      ),
    );
    riverPaths.shoreTop.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          riverTopOffset(x, h, w) + riverWaveShift(x, waveTime, 0.1, 5.5),
      ),
    );
    riverPaths.shoreBottom.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          riverBottomOffset(x, h, w) + riverWaveShift(x, waveTime, 2.3, 5.2),
      ),
    );
    riverPaths.flowA.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          -w * 0.38 +
          Math.sin(x * 0.019 + 0.4) * w * 0.08 +
          riverWaveShift(x, waveTime, 0.8, 9.2),
      ),
    );
    riverPaths.flowB.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          w * 0.04 +
          Math.sin(x * 0.017 + 1.2) * w * 0.1 +
          riverWaveShift(x, waveTime, 1.95, 10),
      ),
    );
    riverPaths.flowC.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) =>
          w * 0.5 +
          Math.sin(x * 0.024 + 2.1) * w * 0.07 +
          riverWaveShift(x, waveTime, 3.2, 9),
      ),
    );
  }

  // 静态底/覆层路径只在布局变化时计算一次（冻结波形相位），不参与逐帧重绘。
  function drawStaticRiverGeometry(metrics) {
    if (!riverPaths.wash) return;

    const { width, height } = metrics;

    riverPaths.wash.setAttribute(
      "d",
      buildRiverBand(
        width,
        height,
        (x, h, w) => riverTopOffset(x, h, w) - w * 0.18 - 3,
        (x, h, w) => riverBottomOffset(x, h, w) + w * 0.16 + 3,
      ),
    );
    riverPaths.deep.setAttribute(
      "d",
      buildRiverBand(
        width,
        height,
        (x, h, w) => w * 0.12 + Math.sin(x * 0.0085 + 0.7) * w * 0.08,
        (x, h, w) => riverBottomOffset(x, h, w) - w * 0.14,
      ),
    );
    riverPaths.channelGlow.setAttribute(
      "d",
      buildRiverLine(width, height, (x, h, w) => Math.sin(x * 0.009 + 0.6) * w * 0.11),
    );
    riverPaths.bankEchoTop.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) => riverTopOffset(x, h, w) - 6 - (Math.sin(x * 0.041 + 0.7) + 1) * 2.2,
      ),
    );
    riverPaths.bankEchoBottom.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) => riverBottomOffset(x, h, w) + 6 + (Math.sin(x * 0.037 + 2.1) + 1) * 2.2,
      ),
    );
    riverPaths.surge.setAttribute(
      "d",
      buildRiverLine(width, height, (x, h, w) => Math.sin(x * 0.009 + 0.6) * w * 0.11),
    );
    riverPaths.rippleTop.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) => riverTopOffset(x, h, w) * 0.72 + Math.sin(x * 0.04) * 1.6,
      ),
    );
    riverPaths.rippleBottom.setAttribute(
      "d",
      buildRiverLine(
        width,
        height,
        (x, h, w) => riverBottomOffset(x, h, w) * 0.78 + Math.sin(x * 0.036 + 1.8) * 1.6,
      ),
    );
  }

  function stopRiverWaveLoop() {
    if (state.riverWaveRaf) {
      window.cancelAnimationFrame(state.riverWaveRaf);
      state.riverWaveRaf = 0;
    }
  }

  function startRiverWaveLoop() {
    if (
      prefersReducedMotion() ||
      document.hidden ||
      !state.riverInView ||
      typeof window.requestAnimationFrame !== "function" ||
      state.riverWaveRaf
    ) {
      return;
    }

    let lastFrame = 0;
    const frame = (now) => {
      // 降频到约 11fps：缓慢波动无需 20fps 重绘整条河道。
      if (state.riverMetrics && now - lastFrame >= 90) {
        state.riverWaveTime = now / 1000;
        drawRiverGeometry(state.riverMetrics, state.riverWaveTime);
        lastFrame = now;
      }
      state.riverWaveRaf = window.requestAnimationFrame(frame);
    };
    state.riverWaveRaf = window.requestAnimationFrame(frame);
  }

  function syncRiverMotion() {
    const shouldRun =
      state.riverInView &&
      !document.hidden &&
      !prefersReducedMotion() &&
      Boolean(state.riverMetrics);
    if (els.viewport) {
      els.viewport.classList.toggle("is-motion-paused", !shouldRun);
    }
    if (els.mobileNavigator) {
      els.mobileNavigator.classList.toggle("is-visible", state.riverInView);
    }
    if (shouldRun) startRiverWaveLoop();
    else stopRiverWaveLoop();
  }

  function updateRiverPaths(metrics) {
    if (!riverPaths.body) return;

    state.riverMetrics = metrics;
    state.riverWaveTime = Number.isFinite(state.riverWaveTime) ? state.riverWaveTime : 0;
    const { width, height } = metrics;
    drawStaticRiverGeometry(metrics);
    drawRiverGeometry(metrics, state.riverWaveTime);

    buildRiverMists(width, height);
    buildRiverStrokes(width, height);
    buildRiverParticles(width, height);
    buildRiverReeds(width, height);
    const centerPath = buildRiverLine(
      width,
      height,
      (x, h, w) => Math.sin(x * 0.009 + 0.6) * w * 0.11,
    );
    renderRiverComets(centerPath);
    [els.svg, els.flowSvg, els.overlaySvg, els.strokesSvg].forEach((svg) => {
      if (svg) svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    });
    syncRiverMotion();
  }

  /* ------------------------------------------------------------------ */
  /* Nodes                                                               */
  /* ------------------------------------------------------------------ */

  function renderNodes() {
    const fragment = document.createDocumentFragment();
    state.nodes = [];
    state.modelById = new Map();
    state.mobileNavIndex = -1;

    state.dynasties.forEach((dynasty, index) => {
      const button = makeEl("button", "dynasty-node");
      button.type = "button";
      button.dataset.id = dynasty.id;
      button.dataset.index = String(index);
      button.style.setProperty("--node-index", String(index));
      button.dataset.lane = "below";
      button.setAttribute("aria-label", `${dynasty.name}，${dynasty.period}，都城：${dynasty.capital}。按回车或空格查看详情`);
      button.setAttribute("aria-controls", "detailPanel");
      button.setAttribute("aria-expanded", "false");

      const pin = makeEl("span", "dynasty-node__pin");
      pin.setAttribute("aria-hidden", "true");
      pin.append(makeEl("span", "dynasty-node__reticle"));

      const copy = makeEl("span", "dynasty-node__copy");
      const label = makeEl("span", "dynasty-node__label", dynasty.name);
      const years = makeEl("span", "dynasty-node__years", dynasty.period);
      copy.append(label, years);

      button.append(pin, copy);
      fragment.append(button);

      const model = {
        button,
        label,
        years,
        copy,
        dynasty,
        index,
        x: 0,
        y: 0,
        visualWidth: 0,
        height: 0,
        lane: "below",
        tier: 0,
      };

      state.nodes.push(model);
      state.modelById.set(dynasty.id, model);

      button.addEventListener("mouseenter", () => {
        if (state.fatal || state.dragging) return;
        showHoverCard(model, "hover");
      });
      button.addEventListener("mouseleave", () => {
        if (state.hoverId === dynasty.id) hideHoverCard();
      });
      button.addEventListener("focus", () => {
        if (state.fatal || state.suppressFocusHoverId === dynasty.id) return;
        showHoverCard(model, "focus");
      });
      button.addEventListener("blur", () => {
        if (state.hoverId === dynasty.id) hideHoverCard();
      });
      button.addEventListener("click", () => {
        if (state.fatal || isClickSuppressed()) return;
        openDetail(dynasty.id);
      });
    });

    els.nodes.replaceChildren(fragment);
  }

  function measureNode(model) {
    const buttonWidth = model.button.offsetWidth || 0;
    const labelWidth = model.label ? model.label.scrollWidth : 0;
    const yearsWidth = model.years ? model.years.scrollWidth : 0;
    return Math.max(buttonWidth, labelWidth + 20, yearsWidth + 20, 92);
  }

  function computeNodeCenterY(centerlineY, side, tier, nodeHeight, laneStep, viewportHeight) {
    let center;
    if (side === "above") {
      const bottom = centerlineY - BASE_LANE_GAP - tier * laneStep;
      center = bottom - nodeHeight / 2;
    } else {
      const top = centerlineY + BASE_LANE_GAP + tier * laneStep;
      center = top + nodeHeight / 2;
    }

    const minCenter = EDGE_INSET_Y + nodeHeight / 2;
    const maxCenter = viewportHeight - EDGE_INSET_Y - nodeHeight / 2;
    if (maxCenter < minCenter) return viewportHeight / 2;
    return clamp(center, minCenter, maxCenter);
  }

  function layoutNodes(metrics) {
    const nodes = state.nodes;
    if (nodes.length === 0) return;

    nodes.forEach((model) => {
      // 节点锚定在朝代起始年，按连续历史纪年投射到横轴。
      const ordinal = toOrdinal(model.dynasty.startYear);
      model.x = metrics.padX + ((ordinal - metrics.domainStart) / metrics.ordinalSpan) * metrics.contentWidth;
      model.button.style.left = `${model.x.toFixed(2)}px`;
    });

    // 先写入横坐标，再测量实际排版宽度，避免长标签在窄屏上互相压字。
    nodes.forEach((model) => {
      model.visualWidth = measureNode(model);
      model.height = model.button.offsetHeight || 86;
    });

    const tallest = nodes.reduce((max, model) => Math.max(max, model.height), 82);
    const laneStep = tallest + TIER_GAP;
    const lanes = new Map();

    nodes.forEach((model, index) => {
      const primary = index % 2 === 0 ? "above" : "below";
      const secondary = primary === "above" ? "below" : "above";
      const preferences = [
        { side: primary, tier: 0 },
        { side: secondary, tier: 0 },
        { side: primary, tier: 1 },
        { side: secondary, tier: 1 },
      ];

      let chosen = preferences[0];
      let bestPenalty = Infinity;

      for (let p = 0; p < preferences.length; p += 1) {
        const preference = preferences[p];
        const key = `${preference.side}:${preference.tier}`;
        const entries = lanes.get(key) || [];
        let penalty = 0;

        for (let e = 0; e < entries.length; e += 1) {
          const overlap =
            (model.visualWidth + entries[e].width) / 2 + NODE_COLLISION_GAP - Math.abs(model.x - entries[e].x);
          if (overlap > 0) penalty += overlap;
        }

        if (penalty === 0) {
          chosen = preference;
          bestPenalty = 0;
          break;
        }
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          chosen = preference;
        }
      }

      const chosenKey = `${chosen.side}:${chosen.tier}`;
      if (!lanes.has(chosenKey)) lanes.set(chosenKey, []);
      lanes.get(chosenKey).push({ x: model.x, width: model.visualWidth });

      model.lane = chosen.side;
      model.tier = chosen.tier;
      model.button.dataset.lane = chosen.side;
      model.button.dataset.tier = String(chosen.tier);
      model.button.classList.toggle("is-above", chosen.side === "above");

      const centerlineY = riverCenterlineY(model.x, metrics.height);
      const finebandReserve = metrics.landscapePhone ? 0 : RIVER_FINEBAND_HEIGHT;
      const usableHeight = Math.max(220, metrics.height - finebandReserve);
      const y = computeNodeCenterY(
        centerlineY,
        chosen.side,
        chosen.tier,
        model.height,
        laneStep,
        usableHeight,
      );
      model.y = y;
      model.button.style.top = `${y.toFixed(2)}px`;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Layout, resize and scrolling                                        */
  /* ------------------------------------------------------------------ */

  function computeLayoutMetrics() {
    const vw = Math.max(320, document.documentElement.clientWidth || window.innerWidth || 1280);
    const vh = Math.max(240, window.innerHeight || 800);
    const landscapePhone = vh <= 600 && vw > vh;
    const compact = vw <= 680 || landscapePhone;

    let pxPerYear;
    if (landscapePhone) {
      pxPerYear = 0.96;
    } else if (compact) {
      pxPerYear = 1.02 + clamp((vw - 320) / 360, 0, 1) * 0.18;
    } else {
      pxPerYear = 0.86 + clamp((vw - 900) / 1200, 0, 1) * 0.3;
    }

    const padX = landscapePhone
      ? clamp(vw * 0.09, 64, 88)
      : compact
        ? clamp(vw * 0.2, 58, 96)
        : clamp(vw * 0.09, 110, 160);
    const contentWidth = Math.round(state.ordinalSpan * pxPerYear);
    let width = Math.ceil(contentWidth + padX * 2);
    if (els.viewport && els.viewport.clientWidth > width) {
      width = els.viewport.clientWidth;
    }

    return {
      viewportWidth: vw,
      compact,
      landscapePhone,
      pxPerYear,
      padX,
      contentWidth,
      width,
      domainStart: state.domainStart,
      domainEnd: state.domainEnd,
      ordinalSpan: state.ordinalSpan,
      height: 480,
    };
  }

  function cancelScrollAnimation() {
    if (state.scrollAnimationRaf) {
      window.cancelAnimationFrame(state.scrollAnimationRaf);
      state.scrollAnimationRaf = 0;
    }
    state.scrollAnimationToken += 1;
    if (els.viewport && state.scrollAnimationPrevBehavior !== null) {
      els.viewport.style.scrollBehavior = state.scrollAnimationPrevBehavior;
      state.scrollAnimationPrevBehavior = null;
    }
  }

  function setScrollLeftImmediate(target) {
    if (!els.viewport) return;
    cancelScrollAnimation();
    const viewport = els.viewport;
    const previous = viewport.style.scrollBehavior;
    viewport.style.scrollBehavior = "auto";
    viewport.scrollLeft = target;
    // 读取布局属性，确保 auto 行为立即生效后再恢复 CSS 中的平滑滚动。
    void viewport.offsetWidth;
    viewport.style.scrollBehavior = previous;
  }

  function setScrollLeft(target, smooth) {
    if (!els.viewport) return;
    const viewport = els.viewport;
    const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const next = clamp(target, 0, maxScroll);

    if (!smooth || prefersReducedMotion() || typeof window.requestAnimationFrame !== "function") {
      setScrollLeftImmediate(next);
      return;
    }

    const start = viewport.scrollLeft;
    const distance = next - start;
    if (Math.abs(distance) < 1.5) {
      setScrollLeftImmediate(next);
      return;
    }

    cancelScrollAnimation();
    const token = state.scrollAnimationToken;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const duration = clamp(240 + Math.abs(distance) * 0.06, 260, 520);
    const previousBehavior = viewport.style.scrollBehavior;

    state.scrollAnimationPrevBehavior = previousBehavior;
    viewport.style.scrollBehavior = "auto";

    const finish = () => {
      if (token !== state.scrollAnimationToken) return;
      state.scrollAnimationRaf = 0;
      viewport.style.scrollBehavior = state.scrollAnimationPrevBehavior === null ? "" : state.scrollAnimationPrevBehavior;
      state.scrollAnimationPrevBehavior = null;
    };

    const step = (frameTime) => {
      if (token !== state.scrollAnimationToken) return;
      const current = typeof frameTime === "number" ? frameTime : Date.now();
      const progress = clamp((current - now) / duration, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      viewport.scrollLeft = start + distance * eased;

      if (progress < 1) {
        state.scrollAnimationRaf = window.requestAnimationFrame(step);
      } else {
        finish();
      }
    };

    state.scrollAnimationRaf = window.requestAnimationFrame(step);
  }

  function scrollNodeIntoView(model, smooth) {
    if (!model || !els.viewport || !state.metrics) return;
    const viewport = els.viewport;
    const viewportWidth = viewport.clientWidth;
    if (viewportWidth <= 0) return;

    const visualWidth = model.visualWidth || model.button.offsetWidth || 112;
    const leftEdge = model.x - visualWidth / 2;
    const rightEdge = model.x + visualWidth / 2;
    const current = viewport.scrollLeft;
    const maxScroll = Math.max(0, state.metrics.width - viewportWidth);
    const margin = Math.min(96, Math.max(28, viewportWidth * 0.18));

    let target = current;

    if (rightEdge - leftEdge >= viewportWidth - margin * 2) {
      target = model.x - viewportWidth / 2;
    } else if (leftEdge < current + margin) {
      target = leftEdge - margin;
    } else if (rightEdge > current + viewportWidth - margin) {
      target = rightEdge - viewportWidth + margin;
    }

    target = clamp(target, 0, maxScroll);
    if (Math.abs(target - current) > 1) {
      setScrollLeft(target, smooth);
    }
  }

  function relayout(options) {
    if (state.fatal || !els.viewport || !els.track || !els.svg) return;
    if (state.nodes.length === 0) return;

    const settings = options || {};
    const previous = state.metrics;
    const preserveScroll = settings.preserveScroll !== false && Boolean(previous);
    const viewport = els.viewport;

    let keepAtStart = false;
    let keepAtEnd = false;
    let anchorRatio = 0;

    if (preserveScroll) {
      // 窗口缩放时 CSS 已先一步改变视口宽度，这里用上一次记录的宽度还原缩放前的视觉中心。
      const previousViewportWidth =
        state.observedViewportWidth || (previous.viewportWidth ? previous.viewportWidth : viewport.clientWidth);
      const oldMax = Math.max(0, previous.width - previousViewportWidth);
      keepAtStart = viewport.scrollLeft <= 1;
      keepAtEnd = oldMax > 0 && viewport.scrollLeft >= oldMax - 1;
      const center = viewport.scrollLeft + previousViewportWidth / 2;
      anchorRatio = (center - previous.padX) / Math.max(1, previous.contentWidth);
    }

    const metrics = computeLayoutMetrics();
    metrics.viewportWidth = viewport.clientWidth;
    els.track.style.width = `${metrics.width}px`;

    // 轨道撑开后横向滚动条可能改变 clientHeight，此处读取最终可用高度。
    const measuredHeight = viewport.clientHeight || 0;
    metrics.height = Math.max(240, measuredHeight || 480);
    state.lastViewportHeight = measuredHeight;
    state.observedViewportWidth = viewport.clientWidth;

    const geometryChanged =
      !previous || previous.contentWidth !== metrics.contentWidth || previous.padX !== metrics.padX;
    state.metrics = metrics;

    updateRiverPaths(metrics);
    layoutNodes(metrics);

    if (preserveScroll && geometryChanged) {
      const newWidth = viewport.clientWidth;
      const maxScroll = Math.max(0, metrics.width - newWidth);
      let target;
      if (keepAtStart) {
        target = 0;
      } else if (keepAtEnd) {
        target = maxScroll;
      } else {
        target = metrics.padX + anchorRatio * metrics.contentWidth - newWidth / 2;
      }
      setScrollLeftImmediate(clamp(target, 0, maxScroll));
    }

    if (state.activeId && (settings.revealActive || isRevealActive())) {
      const active = state.modelById.get(state.activeId);
      if (active) scrollNodeIntoView(active, false);
    }

    if (state.hoverId && !state.hoverCardHidden) {
      const hovered = state.modelById.get(state.hoverId);
      if (hovered) positionHoverCard(hovered.button);
    }

    renderRiverFineTimeline(metrics);
    updateMobileNavigator();
  }

  function scheduleRelayout(options) {
    if (state.fatal) return;

    const next = Object.assign({}, state.pendingRelayout || {}, options || {});
    state.pendingRelayout = next;

    if (state.resizeRaf) return;
    state.resizeRaf = window.requestAnimationFrame(() => {
      state.resizeRaf = 0;
      const pending = state.pendingRelayout || {};
      state.pendingRelayout = null;
      try {
        relayout(pending);
      } catch (error) {
        handleRuntimeError(error);
      }
    });
  }

  function isRevealActive() {
    return state.revealUntil > 0 && (typeof performance !== "undefined" && performance.now() <= state.revealUntil);
  }

  /* ------------------------------------------------------------------ */
  /* Hover card                                                          */
  /* ------------------------------------------------------------------ */

  function renderHoverCard(model) {
    const dynasty = model.dynasty;
    const total = state.nodes.length;
    const fragment = document.createDocumentFragment();

    fragment.append(makeEl("p", "hover-card__eyebrow", `扫描回执 · 节点 ${padTwo(model.index + 1)} / ${padTwo(total)}`));
    fragment.append(makeEl("p", "hover-card__title", dynasty.name));

    const meta = makeEl("p", "hover-card__meta");
    meta.append(makeEl("span", "", `起止：${dynasty.period}`));
    meta.append(makeEl("span", "", `都城：${dynasty.capital}`));
    fragment.append(meta);

    fragment.append(makeEl("p", "hover-card__summary", dynasty.summary));
    fragment.append(makeEl("span", "hover-card__hint", "点击或按回车，锁定完整文明档案"));

    els.hoverCard.replaceChildren(fragment);
  }

  function showHoverCard(model, source) {
    if (state.fatal || !model || !els.hoverCard) return;

    if (state.hoverId && state.hoverId !== model.dynasty.id) {
      const previous = state.modelById.get(state.hoverId);
      if (previous) {
        previous.button.classList.remove("is-hovered");
        previous.button.removeAttribute("aria-describedby");
      }
    }

    state.hoverId = model.dynasty.id;
    state.hoverCardHidden = false;

    renderHoverCard(model);
    els.hoverCard.hidden = false;
    els.hoverCard.classList.remove("is-below");
    els.hoverCard.style.left = "0px";
    els.hoverCard.style.top = "0px";

    model.button.classList.add("is-hovered");
    // aria-describedby 只作为视觉提示的补充，不覆盖按钮自身的完整名称。
    if (source === "focus") {
      model.button.setAttribute("aria-describedby", "hoverCard");
    }

    positionHoverCard(model.button);
  }

  function hideHoverCard() {
    if (state.hoverId) {
      const previous = state.modelById.get(state.hoverId);
      if (previous) {
        previous.button.classList.remove("is-hovered");
        previous.button.removeAttribute("aria-describedby");
      }
    }

    state.hoverId = null;
    state.hoverCardHidden = true;

    if (els.hoverCard) {
      els.hoverCard.hidden = true;
      els.hoverCard.classList.remove("is-below");
      els.hoverCard.style.removeProperty("--arrow-x");
    }
  }

  function positionHoverCard(node) {
    if (!node || !els.hoverCard || els.hoverCard.hidden) return;

    const card = els.hoverCard;
    const rect = node.getBoundingClientRect();
    const pin = node.querySelector(".dynasty-node__pin");
    const pinRect = pin ? pin.getBoundingClientRect() : null;

    const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 1280;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 720;
    const cardWidth = card.offsetWidth;
    const cardHeight = card.offsetHeight;

    const margin = 12;
    const gap = 14;
    const targetX = pinRect && pinRect.width > 0 ? pinRect.left + pinRect.width / 2 : rect.left + rect.width / 2;

    const spaceAbove = rect.top - gap - margin;
    const spaceBelow = viewportHeight - rect.bottom - gap - margin;

    let below = false;
    if (spaceAbove < cardHeight) {
      if (spaceBelow >= cardHeight || spaceBelow > spaceAbove) {
        below = true;
      }
    }

    const maxLeft = Math.max(margin, viewportWidth - cardWidth - margin);
    const left = clamp(targetX - cardWidth / 2, margin, maxLeft);

    let top = below ? rect.bottom + gap : rect.top - gap - cardHeight;
    const maxTop = Math.max(margin, viewportHeight - cardHeight - margin);
    top = clamp(top, margin, maxTop);

    const arrowPadding = Math.min(18, Math.max(10, cardWidth / 4));
    const arrowX = clamp(targetX - left, arrowPadding, Math.max(arrowPadding, cardWidth - arrowPadding));

    card.classList.toggle("is-below", below);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
    card.style.setProperty("--arrow-x", `${Math.round(arrowX)}px`);
  }

  /* ------------------------------------------------------------------ */
  /* Detail panel                                                        */
  /* ------------------------------------------------------------------ */

  function buildDetailSection(titleId, titleText, items, asTags) {
    const section = makeEl("section", "detail-section");
    section.setAttribute("aria-labelledby", titleId);

    const title = makeEl("h3", "detail-section__title", titleText);
    title.id = titleId;

    const list = makeEl("ul", asTags ? "detail-tags" : "detail-list");
    items.forEach((entry) => {
      list.append(makeEl("li", asTags ? "detail-tag" : "", entry));
    });

    section.append(title, list);
    return section;
  }

  function buildDetailTimeline(titleId, titleText, timeline) {
    const section = makeEl("section", "detail-section");
    section.setAttribute("aria-labelledby", titleId);

    const title = makeEl("h3", "detail-section__title", titleText);
    title.id = titleId;

    const list = makeEl("ol", "detail-timeline");
    timeline.forEach((entry) => {
      const item = makeEl("li");
      const numericYear = historicalYearNumber(entry.year);
      if (numericYear !== null) item.dataset.year = String(numericYear);
      item.append(
        makeEl("span", "detail-timeline__year", entry.year || "—"),
        makeEl("span", "detail-timeline__event", entry.event || ""),
      );
      list.append(item);
    });

    section.append(title, list);
    return section;
  }

  function buildDetailMetrics(titleId, titleText, metrics) {
    const section = makeEl("section", "detail-section");
    section.setAttribute("aria-labelledby", titleId);

    const title = makeEl("h3", "detail-section__title", titleText);
    title.id = titleId;

    const grid = makeEl("div", "detail-grid");
    metrics
      .filter((entry) => entry && entry.value)
      .forEach((entry) => {
        const card = makeEl("article", "detail-metric");
        card.append(
          makeEl("span", "detail-metric__label", entry.label),
          makeEl("p", "detail-metric__value", entry.value),
        );
        grid.append(card);
      });

    section.append(title, grid);
    return section;
  }

  function buildDetailCopyStack(titleId, titleText, blocks) {
    const section = makeEl("section", "detail-section");
    section.setAttribute("aria-labelledby", titleId);

    const title = makeEl("h3", "detail-section__title", titleText);
    title.id = titleId;

    const stack = makeEl("div", "detail-copy-stack");
    blocks
      .filter((entry) => entry && entry.value)
      .forEach((entry) => {
        const block = makeEl("div", "detail-copy-block");
        block.append(
          makeEl("span", "detail-metric__label", entry.label),
          makeEl("p", "detail-copy", entry.value),
        );
        stack.append(block);
      });

    section.append(title, stack);
    return section;
  }

  function getRulersForDynasty(dynastyId) {
    const sources = [
      window.CHRONO_RULERS_EARLY,
      window.CHRONO_RULERS_MIDDLE,
      window.CHRONO_RULERS_LATE,
    ];
    return sources.flatMap((source) =>
      source && Array.isArray(source[dynastyId]) ? source[dynastyId] : [],
    );
  }

  function buildRulerSection(dynastyId, dynastyName) {
    const rulers = getRulersForDynasty(dynastyId);
    const section = makeEl("section", "detail-section ruler-section");
    section.id = "detail-rulers-section";
    section.setAttribute("aria-labelledby", "detail-rulers-title");

    const header = makeEl("div", "ruler-section__header");
    const heading = makeEl("h3", "detail-section__title", "帝王世系");
    heading.id = "detail-rulers-title";
    const count = makeEl("span", "ruler-count", `共 ${rulers.length} 条`);
    count.dataset.rulerCount = "";
    header.append(heading, count);
    section.append(header);

    if (rulers.length === 0) {
      section.append(
        makeEl("p", "ruler-empty", `${dynastyName}节点的帝王详细数据尚未接入。`),
      );
      return section;
    }

    const controls = makeEl("div", "ruler-controls");
    const expand = makeEl("button", "ruler-action", "展开全部");
    expand.type = "button";
    expand.dataset.rulerAction = "expand";
    const collapse = makeEl("button", "ruler-action", "收起明细");
    collapse.type = "button";
    collapse.dataset.rulerAction = "collapse";
    controls.append(expand, collapse);
    section.append(controls);

    const groups = new Map();
    rulers.forEach((ruler) => {
      const regime = ruler.regime || dynastyName;
      if (!groups.has(regime)) groups.set(regime, []);
      groups.get(regime).push(ruler);
    });

    if (groups.size > 1) {
      const filters = makeEl("div", "ruler-filters");
      filters.setAttribute("role", "group");
      filters.setAttribute("aria-label", "按政权筛选帝王");

      const allButton = makeEl("button", "ruler-filter is-active", `全部 ${rulers.length}`);
      allButton.type = "button";
      allButton.dataset.rulerFilter = "all";
      allButton.setAttribute("aria-pressed", "true");
      filters.append(allButton);

      groups.forEach((entries, regime) => {
        const button = makeEl("button", "ruler-filter", `${regime} ${entries.length}`);
        button.type = "button";
        button.dataset.rulerFilter = regime;
        button.setAttribute("aria-pressed", "false");
        filters.append(button);
      });
      section.append(filters);
    }

    const searchWrap = makeEl("div", "ruler-search-wrap");
    const searchLabel = makeEl("label", "sr-only", "在本朝搜索帝王");
    searchLabel.htmlFor = "rulerSearchInput";
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.id = "rulerSearchInput";
    searchInput.className = "ruler-search";
    searchInput.placeholder = "在本朝搜索庙号、姓名或事件…";
    searchInput.autocomplete = "off";
    searchInput.dataset.rulerSearch = "";
    searchWrap.append(searchLabel, searchInput);
    section.append(searchWrap);

    const groupList = makeEl("div", "ruler-groups");
    groups.forEach((entries, regime) => {
      const group = makeEl("div", "ruler-group");
      group.dataset.rulerGroup = regime;

      const groupHeader = makeEl("div", "ruler-group__header");
      groupHeader.append(
        makeEl("h4", "", regime),
        makeEl("span", "", `${entries.length} 位`),
      );
      group.append(groupHeader);

      const list = makeEl("div", "ruler-list");
      entries.forEach((ruler, index) => {
        const card = document.createElement("details");
        card.className = "ruler-card";
        const rulerId = `${dynastyId}|${regime}|${ruler.title || ""}|${ruler.name || ""}`;
        const events = Array.isArray(ruler.events) ? ruler.events : [];
        card.dataset.rulerId = rulerId;
        card.dataset.searchText = [
          ruler.title,
          ruler.name,
          ruler.regime,
          ruler.reign,
          ruler.summary,
          ...events,
          ruler.note,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        const firstRegime = groups.keys().next().value;
        if (rulers.length <= 6 || (index === 0 && regime === firstRegime)) card.open = true;

        const summary = document.createElement("summary");
        summary.className = "ruler-card__summary";

        const top = makeEl("span", "ruler-card__top");
        top.append(makeEl("span", "ruler-order", padTwo(index + 1)));

        const identity = makeEl("span", "ruler-identity");
        identity.append(
          makeEl("strong", "", ruler.title || ruler.name || "佚名君主"),
          makeEl("span", "", ruler.name && ruler.name !== ruler.title ? ruler.name : ""),
        );
        top.append(identity);
        top.append(makeEl("span", "ruler-reign", ruler.reign || "在位年不详"));
        const chevron = makeEl("span", "ruler-chevron", "＋");
        chevron.setAttribute("aria-hidden", "true");
        top.append(chevron);
        summary.append(top);

        if (ruler.summary) {
          summary.append(makeEl("span", "ruler-brief", ruler.summary));
        }
        card.append(summary);

        const body = makeEl("div", "ruler-card__body");
        const eventList = makeEl("ul", "ruler-events");
        events.forEach((entryText) => {
          eventList.append(makeEl("li", "", entryText));
        });
        if (events.length > 0) body.append(eventList);
        if (ruler.note) body.append(makeEl("p", "ruler-note", ruler.note));
        card.append(body);
        list.append(card);
      });
      group.append(list);
      groupList.append(group);
    });
    section.append(groupList);
    const noResults = makeEl("p", "ruler-no-results", "没有找到匹配的君主，试试庙号、姓名或事件关键词。");
    noResults.hidden = true;
    section.append(noResults);
    return section;
  }

  function scrollDetailToElement(target, extraOffset) {
    if (!target || !els.detailContent) return;
    const toc = els.detailContent.querySelector(".detail-toc");
    const offset = (toc ? toc.offsetHeight : 0) + (extraOffset || 12);
    const containerRect = els.detailContent.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = els.detailContent.scrollTop + targetRect.top - containerRect.top - offset;
    els.detailContent.scrollTo({
      top: Math.max(0, top),
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }

  function focusTimelineYear(year) {
    if (!els.detailContent) return false;
    const item = els.detailContent.querySelector(
      `.detail-timeline li[data-year="${Number(year)}"]`,
    );
    if (!item) return false;
    els.detailContent.querySelectorAll(".detail-timeline li.is-event-focus").forEach((entry) => {
      entry.classList.remove("is-event-focus");
    });
    item.classList.add("is-event-focus");
    scrollDetailToElement(item, 24);
    return true;
  }

  function applyRulerSearch() {
    if (!els.detailContent) return;
    const section = els.detailContent.querySelector(".ruler-section");
    if (!section) return;
    const input = section.querySelector("[data-ruler-search]");
    const query = input ? input.value.trim().toLowerCase() : "";
    const activeFilter = section.querySelector(".ruler-filter.is-active");
    const activeRegime = activeFilter ? activeFilter.dataset.rulerFilter : "all";
    let visibleTotal = 0;
    let total = 0;

    section.querySelectorAll(".ruler-group").forEach((group) => {
      const regimeMatches = activeRegime === "all" || group.dataset.rulerGroup === activeRegime;
      let groupVisible = 0;
      group.querySelectorAll(".ruler-card").forEach((card) => {
        total += 1;
        const queryMatches = !query || (card.dataset.searchText || "").includes(query);
        const show = regimeMatches && queryMatches;
        card.hidden = !show;
        if (show) {
          visibleTotal += 1;
          groupVisible += 1;
        }
      });
      group.hidden = groupVisible === 0;
    });

    const count = section.querySelector("[data-ruler-count]");
    if (count) {
      count.textContent =
        query || activeRegime !== "all"
          ? `显示 ${visibleTotal} / ${total} 条`
          : `共 ${total} 条`;
    }
    const empty = section.querySelector(".ruler-no-results");
    if (empty) empty.hidden = visibleTotal > 0;
  }

  function applyRulerFilter(regime) {
    if (!els.detailContent) return;
    els.detailContent.querySelectorAll(".ruler-filter").forEach((button) => {
      const active = button.dataset.rulerFilter === regime;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    applyRulerSearch();
  }

  function openRulerResult(regime, rulerId) {
    if (!els.detailContent) return false;
    const section = els.detailContent.querySelector(".ruler-section");
    if (!section) return false;
    const filterButton = [...section.querySelectorAll(".ruler-filter")].find(
      (button) => button.dataset.rulerFilter === (regime || "all"),
    );
    if (filterButton) applyRulerFilter(filterButton.dataset.rulerFilter);
    const input = section.querySelector("[data-ruler-search]");
    if (input && input.value) {
      input.value = "";
      applyRulerSearch();
    }

    const card = [...section.querySelectorAll(".ruler-card")].find(
      (entry) => entry.dataset.rulerId === rulerId,
    );
    if (!card) return false;
    card.hidden = false;
    card.open = true;
    card.classList.add("is-search-target");
    window.setTimeout(() => card.classList.remove("is-search-target"), 2400);
    scrollDetailToElement(card, 18);
    return true;
  }

  function buildDetailToc() {
    const items = [
      ["detail-overview", "概览"],
      ["detail-timeline-section", "年表"],
      ["detail-rulers-section", "帝王"],
      ["detail-metrics-section", "文明"],
      ["detail-society-section", "社会"],
      ["detail-culture-section", "文化"],
      ["detail-legacy-section", "遗产"],
      ["detail-note-section", "口径"],
    ];
    const nav = makeEl("nav", "detail-toc");
    nav.setAttribute("aria-label", "本卷目录");
    items.forEach(([targetId, label], index) => {
      const button = makeEl("button", `detail-toc__button${index === 0 ? " is-active" : ""}`, label);
      button.type = "button";
      button.dataset.detailJump = targetId;
      button.setAttribute("aria-controls", targetId);
      nav.append(button);
    });
    return nav;
  }

  function renderDetail(model) {
    const dynasty = model.dynasty;
    const total = state.dynasties.length;
    const previous = model.index > 0 ? state.dynasties[model.index - 1] : null;
    const next = model.index < total - 1 ? state.dynasties[model.index + 1] : null;

    const fragment = document.createDocumentFragment();
    fragment.append(buildDetailToc());

    const hero = makeEl("div", "detail-hero");
    hero.id = "detail-overview";
    const title = makeEl("h2", "detail-title", dynasty.name);
    title.tabIndex = -1;
    title.id = "detailTitle";
    hero.append(
      makeEl("p", "detail-index", `档案 ${padTwo(model.index + 1)} / ${padTwo(total)} · 时间坐标`),
      title,
      makeEl("p", "detail-period", dynasty.period),
      makeEl("p", "detail-capital", `都城：${dynasty.capital}`)
    );
    fragment.append(hero);

    fragment.append(makeEl("p", "detail-summary", dynasty.summary));

    let timelineSection;
    if (Array.isArray(dynasty.timeline) && dynasty.timeline.length > 0) {
      timelineSection = buildDetailTimeline("detail-timeline-title", "关键年表", dynasty.timeline);
    } else {
      timelineSection = buildDetailSection("detail-highlights-title", "大事记", dynasty.highlights, false);
    }
    timelineSection.id = "detail-timeline-section";
    fragment.append(timelineSection);

    fragment.append(buildRulerSection(dynasty.id, dynasty.name));

    const metricsSection = buildDetailMetrics("detail-metrics-title", "文明参数", [
        { label: "建立背景", value: dynasty.founder },
        { label: "治理结构", value: dynasty.government },
        { label: "疆域核心", value: dynasty.territory },
        { label: "对外格局", value: dynasty.foreignRelations },
      ]);
    metricsSection.id = "detail-metrics-section";
    fragment.append(metricsSection);

    const societySection = buildDetailCopyStack("detail-society-title", "社会与经济", [
        { label: "社会结构", value: dynasty.society },
        { label: "经济脉络", value: dynasty.economy },
      ]);
    societySection.id = "detail-society-section";
    fragment.append(societySection);

    const cultureSection = buildDetailCopyStack("detail-culture-title", "文化与科技", [
        { label: "文明成果", value: dynasty.cultureTech },
      ]);
    cultureSection.id = "detail-culture-section";
    fragment.append(cultureSection);

    const legacySection = buildDetailCopyStack("detail-legacy-title", "兴衰与遗产", [
        { label: "衰落与终结", value: dynasty.decline },
        { label: "历史影响", value: dynasty.legacy },
      ]);
    legacySection.id = "detail-legacy-section";
    fragment.append(legacySection);

    if (Array.isArray(dynasty.features) && dynasty.features.length > 0) {
      const featuresSection = buildDetailSection("detail-features-title", "时代特征", dynasty.features, true);
      featuresSection.id = "detail-features-section";
      fragment.append(featuresSection);
    }

    if (dynasty.note) {
      const note = makeEl("p", "detail-note", `口径说明：${dynasty.note}`);
      note.id = "detail-note-section";
      fragment.append(note);
    }

    const nav = makeEl("nav", "detail-nav");
    nav.setAttribute("aria-label", "朝代切换");

    const previousButton = makeEl("button", "", previous ? `上一朝代 · ${previous.name}` : "上一朝代 · 已至起点");
    previousButton.type = "button";
    previousButton.dataset.nav = "prev";
    previousButton.disabled = !previous;
    previousButton.setAttribute("aria-label", previous ? `上一朝代：${previous.name}` : "上一朝代：已至起点");

    const nextButton = makeEl("button", "", next ? `下一朝代 · ${next.name}` : "下一朝代 · 已至终点");
    nextButton.type = "button";
    nextButton.dataset.nav = "next";
    nextButton.disabled = !next;
    nextButton.setAttribute("aria-label", next ? `下一朝代：${next.name}` : "下一朝代：已至终点");

    nav.append(previousButton, nextButton);
    fragment.append(nav);

    els.detailContent.replaceChildren(fragment);
  }

  function buildSearchIndex() {
    if (state.searchIndex) return state.searchIndex;
    const entries = [];
    const gap = " ";

    state.dynasties.forEach((dynasty) => {
      const text = [
        dynasty.name,
        dynasty.period,
        dynasty.capital,
        dynasty.summary,
        dynasty.founder,
        dynasty.government,
        dynasty.territory,
        dynasty.society,
        dynasty.economy,
        dynasty.cultureTech,
        dynasty.foreignRelations,
        dynasty.decline,
        dynasty.legacy,
        dynasty.note,
        ...dynasty.highlights,
        ...dynasty.features,
        ...dynasty.timeline.map((entry) => `${entry.year} ${entry.event}`),
      ].filter(Boolean);
      entries.push({
        type: "dynasty",
        title: dynasty.name,
        subtitle: dynasty.period,
        meta: `都城：${dynasty.capital}`,
        snippet: dynasty.summary,
        dynastyId: dynasty.id,
        searchText: text.join(gap).toLowerCase(),
      });
    });

    const seenEvents = new Set();
    const detail = window.CHRONO_DETAIL || {};
    (Array.isArray(detail.events) ? detail.events : []).forEach((event) => {
      const dynasty = state.modelById.get(event.dynastyId)?.dynasty;
      if (!dynasty || !Number.isFinite(event.year)) return;
      seenEvents.add(`${event.dynastyId}|${event.year}`);
      entries.push({
        type: "event",
        title: event.title,
        subtitle: `${event.approximate ? "约" : ""}${formatTimelineYear(event.year)}`,
        meta: dynasty.name,
        snippet: `打开${dynasty.name}档案并定位关键年表`,
        dynastyId: event.dynastyId,
        eventYear: event.year,
        searchText: [
          event.title,
          formatTimelineYear(event.year),
          dynasty.name,
          dynasty.period,
          ...(dynasty.timeline || []).map((entry) => entry.event),
        ]
          .filter(Boolean)
          .join(gap)
          .toLowerCase(),
      });
    });

    state.dynasties.forEach((dynasty) => {
      (dynasty.timeline || []).forEach((entry) => {
        const numericYear = historicalYearNumber(entry.year);
        if (numericYear === null) return;
        const key = `${dynasty.id}|${numericYear}`;
        if (seenEvents.has(key)) return;
        seenEvents.add(key);
        const title = entry.event.length > 24 ? `${entry.event.slice(0, 24)}…` : entry.event;
        entries.push({
          type: "event",
          title,
          subtitle: entry.year || formatTimelineYear(numericYear),
          meta: dynasty.name,
          snippet: entry.event,
          dynastyId: dynasty.id,
          eventYear: numericYear,
          searchText: [entry.year, entry.event, dynasty.name, dynasty.period]
            .filter(Boolean)
            .join(gap)
            .toLowerCase(),
        });
      });
    });

    state.dynasties.forEach((dynasty) => {
      getRulersForDynasty(dynasty.id).forEach((ruler) => {
        const regime = ruler.regime || dynasty.name;
        const events = Array.isArray(ruler.events) ? ruler.events : [];
        const rulerId = `${dynasty.id}|${regime}|${ruler.title || ""}|${ruler.name || ""}`;
        const aliases =
          RULER_SEARCH_ALIASES[ruler.name] || RULER_SEARCH_ALIASES[ruler.title] || [];
        entries.push({
          type: "ruler",
          title: ruler.title || ruler.name || "佚名君主",
          subtitle: [ruler.name, ruler.reign].filter(Boolean).join(" · "),
          meta: `${dynasty.name}${regime && regime !== dynasty.name ? ` · ${regime}` : ""}`,
          snippet: ruler.summary || "",
          dynastyId: dynasty.id,
          regime,
          rulerId,
          aliases,
          searchText: [
            ruler.title,
            ruler.name,
            ...aliases,
            regime,
            ruler.reign,
            ruler.summary,
            ruler.note,
            ...events,
            dynasty.name,
          ]
            .filter(Boolean)
            .join(gap)
            .toLowerCase(),
        });
      });
    });

    state.searchIndex = entries;
    return entries;
  }

  function searchScore(entry, query) {
    const title = entry.title.toLowerCase();
    const aliases = (entry.aliases || []).join(" ").toLowerCase();
    let score = 0;
    if (title === query) score += 100;
    else if (title.startsWith(query)) score += 60;
    else if (title.includes(query)) score += 40;
    if (aliases === query) score += 90;
    else if (aliases.includes(query)) score += 55;
    if ((entry.subtitle || "").toLowerCase().includes(query)) score += 12;
    if ((entry.meta || "").toLowerCase().includes(query)) score += 8;
    if (entry.type === "dynasty") score += 5;
    else if (entry.type === "event") score += 3;
    return score;
  }

  function getSearchResults() {
    const query = els.searchInput.value.trim().toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    const entries = buildSearchIndex();
    const labels = { dynasty: "朝代", event: "事件", ruler: "君主" };
    if (!query) {
      const types = state.searchScope === "all" ? ["dynasty"] : [state.searchScope];
      const groups = types
        .map((type) => ({
          type,
          label: labels[type],
          items: entries.filter((entry) => entry.type === type),
        }))
        .filter((group) => group.items.length > 0);
      return {
        query,
        groups,
        total: groups.reduce((total, group) => total + group.items.length, 0),
      };
    }

    const matched = entries.filter(
      (entry) =>
        (state.searchScope === "all" || entry.type === state.searchScope) &&
        tokens.every((token) => entry.searchText.includes(token)),
    );
    matched.sort(
      (a, b) =>
        searchScore(b, query) - searchScore(a, query) ||
        a.title.localeCompare(b.title, "zh-CN"),
    );
    const types =
      state.searchScope === "all"
        ? ["dynasty", "event", "ruler"]
        : [state.searchScope];
    return {
      query,
      total: matched.length,
      groups: types
        .map((type) => ({
          type,
          label: labels[type],
          items: matched
            .filter((entry) => entry.type === type)
            .slice(0, state.searchScope === "all" ? 8 : 60),
        }))
        .filter((group) => group.items.length > 0),
    };
  }

  function makeSearchResultButton(entry, index) {
    const button = makeEl("button", "search-result");
    button.type = "button";
    button.dataset.resultIndex = String(index);
    const badge = makeEl(
      "span",
      `search-result__badge search-result__badge--${entry.type}`,
      entry.type === "dynasty" ? "朝代" : entry.type === "event" ? "事件" : "君主",
    );
    const body = makeEl("span", "search-result__body");
    const heading = makeEl("span", "search-result__heading");
    heading.append(
      makeEl("strong", "", entry.title),
      makeEl("span", "search-result__meta", [entry.subtitle, entry.meta].filter(Boolean).join(" · ")),
    );
    body.append(heading);
    if (entry.snippet) body.append(makeEl("span", "search-result__snippet", entry.snippet));
    button.append(badge, body);
    button.setAttribute(
      "aria-label",
      `${badge.textContent}：${entry.title}，${[entry.subtitle, entry.meta].filter(Boolean).join("，")}`,
    );
    return button;
  }

  function renderSearchResults() {
    if (!els.searchResults || !els.searchInput) return;
    const result = getSearchResults();
    state.searchResultItems = [];
    els.searchResults.replaceChildren();

    if (!result.query) {
      const quick = makeEl("div", "search-suggestions");
      quick.append(makeEl("span", "search-suggestions__label", "快捷检索"));
      ["唐", "武则天", "安史之乱", "五代十国", "康熙", "孔子"].forEach((term) => {
        const chip = makeEl("button", "search-suggestion", term);
        chip.type = "button";
        chip.dataset.searchSuggestion = term;
        quick.append(chip);
      });
      els.searchResults.append(quick);
    }

    if (result.groups.length === 0) {
      const empty = makeEl(
        "div",
        "search-empty",
        "没有找到匹配内容。可以尝试朝代名、君主庙号或姓名、年号、都城和事件关键词。",
      );
      els.searchResults.append(empty);
      els.searchStatus.textContent = "未找到结果";
      return;
    }

    result.groups.forEach((group) => {
      const section = makeEl("section", "search-group");
      const heading = makeEl("div", "search-group__heading");
      heading.append(
        makeEl("span", "", group.label),
        makeEl("span", "", `${group.items.length}${result.total > group.items.length ? "+" : ""} 条`),
      );
      section.append(heading);

      group.items.forEach((entry) => {
        const index = state.searchResultItems.length;
        state.searchResultItems.push(entry);
        section.append(makeSearchResultButton(entry, index));
      });
      els.searchResults.append(section);
    });

    els.searchStatus.textContent = result.query
      ? `找到 ${result.total} 条与“${els.searchInput.value.trim()}”相关的内容`
      : `共收录 ${state.dynasties.length} 个朝代、${buildSearchIndex().filter((entry) => entry.type === "ruler").length} 条君主记录与 ${buildSearchIndex().filter((entry) => entry.type === "event").length} 条事件`;
  }

  function openSearch(initialQuery, initialScope) {
    if (!els.searchDialog || state.fatal) return;
    state.searchOpen = true;
    state.searchLastFocus = document.activeElement;
    state.searchScope = ["all", "dynasty", "ruler", "event"].includes(initialScope)
      ? initialScope
      : "all";
    els.searchDialog.hidden = false;
    if (els.detailPanel && state.activeId && "inert" in els.detailPanel) {
      els.detailPanel.inert = true;
    }
    document.body.classList.add("search-open");
    if (els.openSearch) els.openSearch.setAttribute("aria-expanded", "true");
    if (els.searchScopes) {
      els.searchScopes.querySelectorAll("[data-search-scope]").forEach((button) => {
        const active = button.dataset.searchScope === state.searchScope;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }
    els.searchInput.value = initialQuery || "";
    renderSearchResults();
    window.requestAnimationFrame(() => {
      if (els.searchInput) {
        els.searchInput.focus();
        els.searchInput.select();
      }
    });
  }

  function closeSearch(options) {
    if (!state.searchOpen || !els.searchDialog) return;
    const settings = options || {};
    state.searchOpen = false;
    els.searchDialog.hidden = true;
    document.body.classList.remove("search-open");
    if (els.openSearch) els.openSearch.setAttribute("aria-expanded", "false");
    syncDetailPresentation();
    const previous = state.searchLastFocus;
    state.searchLastFocus = null;
    if (
      settings.restoreFocus !== false &&
      previous &&
      typeof previous.focus === "function" &&
      document.contains(previous)
    ) {
      previous.focus({ preventScroll: true });
    }
  }

  function activateSearchEntry(entry) {
    if (!entry) return;
    closeSearch({ restoreFocus: false });
    openDetail(entry.dynastyId);
    const model = state.modelById.get(entry.dynastyId);
    if (model) scrollNodeIntoView(model, true);
    if (entry.type === "event" && Number.isFinite(entry.eventYear)) {
      focusTimelineYear(entry.eventYear);
    } else if (entry.type === "ruler") {
      openRulerResult(entry.regime, entry.rulerId);
    }
  }

  function assignChronologyLanes(items, gap) {
    const sorted = items.slice().sort((a, b) => a.x - b.x);
    const laneEnds = [];

    sorted.forEach((item) => {
      let lane = laneEnds.findIndex((last) => {
        if (!last) return true;
        return item.x - last.x >= (item.width + last.width) / 2 + gap;
      });
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(null);
      }
      item.lane = lane;
      laneEnds[lane] = item;
    });

    return Math.max(0, laneEnds.length - 1);
  }

  function formatTimelineYear(year) {
    if (year === 1) return "公元元年";
    return year < 0 ? `前${Math.abs(year)}` : String(year);
  }

  function historicalYearNumber(text) {
    const match = String(text || "").match(/(前)?\s*(\d+)/);
    if (!match) return null;
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value === 0) return null;
    return match[1] ? -value : value;
  }

  function syncRiverEventSelection() {
    if (!els.riverFineEvents) return;
    els.riverFineEvents.querySelectorAll(".river-event").forEach((eventButton) => {
      const current = eventButton.dataset.dynastyId === state.activeId;
      eventButton.classList.toggle("is-current", current);
      eventButton.classList.toggle("is-dimmed", Boolean(state.activeId) && !current);
    });
  }

  function renderRiverFineTimeline(metrics) {
    if (!els.riverFineBand || !els.riverFineAxis || !els.riverFineTicks || !els.riverFineEvents) {
      return;
    }

    els.riverFineTicks.replaceChildren();
    els.riverFineEvents.replaceChildren();
    els.riverFineAxis.style.left = `${metrics.padX.toFixed(1)}px`;
    els.riverFineAxis.style.width = `${metrics.contentWidth.toFixed(1)}px`;

    const detail = window.CHRONO_DETAIL;
    const tickScale = detail?.tickScale || {};
    const minorStep = Number.isFinite(tickScale.minorStep) ? tickScale.minorStep : 50;
    const mediumStep = Number.isFinite(tickScale.mediumStep) ? tickScale.mediumStep : 100;
    const majorStep = Number.isFinite(tickScale.majorStep) ? tickScale.majorStep : 500;
    const tickYears = new Set([state.rangeStart, state.rangeEnd]);

    if (state.rangeStart <= 1 && state.rangeEnd >= 1) tickYears.add(1);
    for (
      let year = Math.ceil(state.rangeStart / minorStep) * minorStep;
      year <= state.rangeEnd;
      year += minorStep
    ) {
      if (year !== 0) tickYears.add(year);
    }

    const xForOrdinal = (ordinal) =>
      metrics.padX +
      ((ordinal - metrics.domainStart) / Math.max(1, metrics.ordinalSpan)) * metrics.contentWidth;
    const xForYear = (year) => xForOrdinal(toOrdinal(year));

    Array.from(tickYears)
      .filter((year) => year >= state.rangeStart && year <= state.rangeEnd)
      .sort((a, b) => toOrdinal(a) - toOrdinal(b))
      .forEach((year) => {
        let kind = "minor";
        const absYear = Math.abs(year);
        if (year === state.rangeStart || year === state.rangeEnd) kind = "edge";
        else if (year === 1) kind = "era";
        else if (absYear % majorStep === 0) kind = "major";
        else if (absYear % mediumStep === 0) kind = "medium";

        const tick = makeEl("span", `river-tick river-tick--${kind}`);
        tick.style.left = `${xForYear(year).toFixed(1)}px`;
        const nearEdge =
          Math.abs(year - state.rangeStart) < 30 || Math.abs(state.rangeEnd - year) < 30;
        if (kind === "edge" || kind === "era" || (kind === "major" && !nearEdge)) {
          tick.append(makeEl("span", "river-tick__label", formatTimelineYear(year)));
        }
        els.riverFineTicks.append(tick);
      });

    const events = Array.isArray(detail?.events)
      ? detail.events
          .filter(
            (item) =>
              item &&
              Number.isFinite(item.year) &&
              item.year >= state.rangeStart &&
              item.year <= state.rangeEnd &&
              item.title,
          )
          .slice()
          .sort((a, b) => toOrdinal(a.year) - toOrdinal(b.year))
      : [];

    const eventItems = events.map((item) => {
      const button = makeEl("button", "river-event");
      button.type = "button";
      button.dataset.dynastyId = item.dynastyId || "";
      button.dataset.year = String(item.year);
      button.style.left = "0px";
      button.style.top = "0px";
      button.append(makeEl("span", "river-event__title", item.title));
      const dynasty = state.modelById.get(item.dynastyId)?.dynasty;
      const yearLabel = `${item.approximate ? "约" : ""}${formatTimelineYear(item.year)}`;
      button.title = `${yearLabel} · ${item.title}`;
      button.setAttribute(
        "aria-label",
        `${yearLabel}，${item.title}${dynasty ? `，点击查看${dynasty.name}` : ""}`,
      );
      els.riverFineEvents.append(button);

      const width = button.offsetWidth || 86;
      const rawX = xForYear(item.year);
      return {
        element: button,
        x: clamp(rawX, metrics.padX + width / 2, metrics.padX + metrics.contentWidth - width / 2),
        width,
        lane: 0,
      };
    });

    assignChronologyLanes(eventItems, 4);
    const compactLanes = Boolean(metrics.compact);
    const laneStep = compactLanes ? 17 : 20;
    const laneTop = compactLanes ? 2 : 3;
    const maxLane = compactLanes ? 6 : 5;
    eventItems.forEach((item) => {
      const lane = Math.min(item.lane, maxLane);
      const top = laneTop + lane * laneStep;
      const height = item.element.offsetHeight || 16;
      item.element.style.left = `${item.x.toFixed(1)}px`;
      item.element.style.top = `${top}px`;
      item.element.style.setProperty(
        "--river-event-stem",
        `${Math.max(3, 124 - (top + height)).toFixed(1)}px`,
      );
    });

    syncRiverEventSelection();
  }

  function handleRiverEventClick(event) {
    const trigger = event.target && event.target.nodeType === 1
      ? event.target.closest(".river-event")
      : null;
    if (!trigger || !els.riverFineEvents.contains(trigger)) return;

    event.stopPropagation();
    const id = trigger.dataset.dynastyId;
    const year = Number(trigger.dataset.year);
    if (!id || !state.modelById.has(id)) return;

    openDetail(id);
    const model = state.modelById.get(id);
    if (model) scrollNodeIntoView(model, true);

    if (Number.isFinite(year)) focusTimelineYear(year);
  }

  function revealActiveWhenSettled() {
    const model = state.modelById.get(state.activeId);
    if (!model) return;

    state.revealUntil = (typeof performance !== "undefined" ? performance.now() : Date.now()) + REVEAL_WINDOW_MS;

    if (state.revealTimer) window.clearTimeout(state.revealTimer);

    window.requestAnimationFrame(() => {
      if (state.fatal || state.activeId !== model.dynasty.id) return;
      const current = state.modelById.get(state.activeId);
      if (current) scrollNodeIntoView(current, true);
    });

    // 桌面端详情打开时右侧留白有 320ms 过渡，过渡结束后再校准一次可见区域。
    state.revealTimer = window.setTimeout(() => {
      state.revealTimer = 0;
      if (state.fatal || !state.activeId) return;
      const current = state.modelById.get(state.activeId);
      if (current) scrollNodeIntoView(current, false);
    }, REVEAL_SETTLE_MS);
  }

  function isMobileDetailLayout() {
    return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1050px)").matches;
  }

  function syncDetailPresentation() {
    const isOpen =
      els.detailPanel && els.detailPanel.getAttribute("aria-hidden") === "false";
    const modal = Boolean(isOpen && isMobileDetailLayout());
    if (els.detailBackdrop) {
      els.detailBackdrop.hidden = !modal;
    }
    document.body.classList.toggle("detail-open", modal);
    if (els.detailPanel && "inert" in els.detailPanel) {
      els.detailPanel.inert = !isOpen;
      els.detailPanel.setAttribute("aria-modal", modal ? "true" : "false");
    }
    if (els.scrollFrame && "inert" in els.scrollFrame) {
      els.scrollFrame.inert = modal;
    }
    if (els.mobileNavigator && "inert" in els.mobileNavigator) {
      els.mobileNavigator.inert = modal;
    }
    const skipLink = document.querySelector(".skip-link");
    if (skipLink && "inert" in skipLink) {
      skipLink.inert = modal;
    }
  }

  function triggerNodeBurst(model) {
    if (!model || prefersReducedMotion()) return;
    const pin = model.button.querySelector(".dynasty-node__pin");
    if (!pin) return;
    const previous = pin.querySelector(".node-burst");
    if (previous) previous.remove();
    const burst = makeEl("span", "node-burst");
    pin.append(burst);
    window.setTimeout(() => burst.remove(), 900);
  }

  function openDetail(id, options) {
    if (state.fatal) return;
    const model = state.modelById.get(id);
    if (!model) return;

    const settings = options || {};
    hideHoverCard();
    state.activeId = id;
    updateMobileNavigator(model.index);

    state.nodes.forEach((item) => {
      const isActive = item === model;
      item.button.classList.toggle("is-active", isActive);
      item.button.setAttribute("aria-expanded", isActive ? "true" : "false");
    });
    syncRiverEventSelection();
    triggerNodeBurst(model);

    renderDetail(model);

    if (els.app) els.app.classList.add("has-detail");
    if (els.detailPanel) els.detailPanel.setAttribute("aria-hidden", "false");
    if (els.detailContent) els.detailContent.scrollTop = 0;
    syncDetailPresentation();

    if (els.detailAnnounce) {
      const count = getRulersForDynasty(id).length;
      els.detailAnnounce.textContent = `已打开${model.dynasty.name}档案，${model.dynasty.period}，共 ${count} 条君主记录。`;
    }

    if (settings.focusNav) {
      const requested = els.detailContent.querySelector(`[data-nav="${settings.focusNav}"]`);
      const fallbackSelector = settings.focusNav === "prev" ? '[data-nav="next"]' : '[data-nav="prev"]';
      const fallback = els.detailContent.querySelector(fallbackSelector);
      const focusTarget = requested && !requested.disabled ? requested : fallback && !fallback.disabled ? fallback : els.closeDetail;
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    } else {
      const heading = els.detailContent.querySelector(".detail-title");
      if (heading) heading.focus({ preventScroll: true });
    }

    revealActiveWhenSettled();
  }

  function closeDetail(options) {
    const settings = options || {};
    const previousId = state.activeId;
    const previousModel = previousId ? state.modelById.get(previousId) : null;

    state.activeId = null;
    updateMobileNavigator();
    state.revealUntil = 0;
    if (state.revealTimer) {
      window.clearTimeout(state.revealTimer);
      state.revealTimer = 0;
    }

    state.nodes.forEach((model) => {
      model.button.classList.remove("is-active");
      model.button.setAttribute("aria-expanded", "false");
    });
    syncRiverEventSelection();

    if (els.app) els.app.classList.remove("has-detail");
    if (els.detailPanel) els.detailPanel.setAttribute("aria-hidden", "true");
    syncDetailPresentation();
    if (els.detailAnnounce) els.detailAnnounce.textContent = "";

    hideHoverCard();

    if (settings.restoreFocus && previousModel) {
      // 键盘焦点回到触发节点，但不因此弹出悬停卡，避免关闭面板后突兀遮挡。
      state.suppressFocusHoverId = previousModel.dynasty.id;
      previousModel.button.focus({ preventScroll: true });
      state.suppressFocusHoverId = null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Event handlers                                                      */
  /* ------------------------------------------------------------------ */

  function handleReset() {
    hideHoverCard();

    if (state.activeId) {
      closeDetail({ restoreFocus: false });
    }
    if (els.detailPanel && els.detailPanel.contains(document.activeElement) && els.resetView) {
      els.resetView.focus({ preventScroll: true });
    }

    state.nodes.forEach((model) => model.button.classList.remove("is-hovered"));
    state.hoverId = null;
    state.hoverCardHidden = true;
    if (els.hoverCard) {
      els.hoverCard.hidden = true;
      els.hoverCard.classList.remove("is-below");
      els.hoverCard.style.removeProperty("--arrow-x");
    }

    state.revealUntil = 0;
    if (state.revealTimer) {
      window.clearTimeout(state.revealTimer);
      state.revealTimer = 0;
    }

    setScrollLeftImmediate(0);
    updateMobileNavigator(0);
  }

  function nearestNodeIndex() {
    if (!els.viewport) return 0;
    if (state.activeId) {
      const active = state.modelById.get(state.activeId);
      if (active) return active.index;
    }
    const left = els.viewport.scrollLeft;
    const right = left + els.viewport.clientWidth;
    const center = (left + right) / 2;
    let bestIndex = 0;
    let bestDistance = Infinity;

    state.nodes.forEach((model, index) => {
      const distance = Math.abs(model.x - center);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    });

    return bestIndex;
  }

  function updateMobileNavigator(forcedIndex) {
    if (!els.mobileCurrent || state.nodes.length === 0) return;
    const index = Number.isInteger(forcedIndex) ? forcedIndex : nearestNodeIndex();
    // 索引未变时不写 DOM：滚动事件每帧触发，重复写 textContent / 属性会持续制造样式与布局脏标记。
    if (index === state.mobileNavIndex) return;
    const model = state.nodes[index];
    if (!model) return;
    state.mobileNavIndex = index;
    els.mobileCurrent.textContent = `${padTwo(index + 1)} / ${padTwo(state.nodes.length)} · ${model.dynasty.name}`;
    els.mobileCurrent.setAttribute(
      "aria-label",
      `当前朝代：${model.dynasty.name}，${model.dynasty.period}，点击启阅档案`,
    );
    if (els.mobilePrev) els.mobilePrev.disabled = index === 0;
    if (els.mobileNext) els.mobileNext.disabled = index === state.nodes.length - 1;
  }

  function focusMobileNode(index, open) {
    const model = state.nodes[index];
    if (!model) return;
    scrollNodeIntoView(model, true);
    updateMobileNavigator(index);
    if (open) openDetail(model.dynasty.id);
  }

  function navigateMobileDynasty(direction) {
    if (state.nodes.length === 0) return;
    const currentIndex = state.activeId
      ? state.modelById.get(state.activeId)?.index
      : nearestNodeIndex();
    const nextIndex = clamp(
      (Number.isInteger(currentIndex) ? currentIndex : 0) + direction,
      0,
      state.nodes.length - 1,
    );
    if (nextIndex === currentIndex && state.activeId) return;
    focusMobileNode(nextIndex, true);
  }

  function handleMobileCurrent() {
    const index = nearestNodeIndex();
    const model = state.nodes[index];
    if (model) openDetail(model.dynasty.id);
  }

  function handleViewportTouchStart(event) {
    if (!event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    state.touchStart = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      index: nearestNodeIndex(),
    };
  }

  function handleViewportTouchEnd(event) {
    const start = state.touchStart;
    state.touchStart = null;
    if (!start || !event.changedTouches || !event.changedTouches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > 800 || Math.abs(dx) < 48 || Math.abs(dy) > Math.abs(dx) * 0.75) return;
    const direction = dx < 0 ? 1 : -1;
    const nextIndex = clamp(start.index + direction, 0, state.nodes.length - 1);
    if (nextIndex !== start.index) {
      scrollNodeIntoView(state.nodes[nextIndex], true);
      updateMobileNavigator(nextIndex);
    }
  }

  function handleRiverKeydown(event) {
    if (state.fatal || state.nodes.length === 0) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;

    const key = event.key;
    if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return;

    const target = event.target && event.target.nodeType === 1 ? event.target : null;
    if (!target) return;

    const nodeElement = target.closest(".dynasty-node");
    const lastIndex = state.nodes.length - 1;
    let nextIndex = null;

    if (nodeElement && els.viewport.contains(nodeElement)) {
      let currentIndex = Number(nodeElement.dataset.index);
      if (!Number.isInteger(currentIndex) || currentIndex < 0 || currentIndex > lastIndex) {
        currentIndex = state.nodes.findIndex((model) => model.button === nodeElement);
      }
      if (currentIndex < 0) return;

      if (key === "ArrowRight") nextIndex = Math.min(lastIndex, currentIndex + 1);
      else if (key === "ArrowLeft") nextIndex = Math.max(0, currentIndex - 1);
      else if (key === "Home") nextIndex = 0;
      else nextIndex = lastIndex;
    } else if (target === els.viewport) {
      if (key === "Home") {
        nextIndex = 0;
      } else if (key === "End") {
        nextIndex = lastIndex;
      } else {
        const viewport = els.viewport;
        const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
        const atStart = viewport.scrollLeft <= 1;
        const atEnd = maxScroll > 0 && viewport.scrollLeft >= maxScroll - 1;
        const active = state.activeId ? state.modelById.get(state.activeId) : null;

        if (key === "ArrowRight" && !active && atStart) {
          nextIndex = 0;
        } else if (key === "ArrowLeft" && !active && atEnd) {
          nextIndex = lastIndex;
        } else {
          const base = active ? active.index : nearestNodeIndex();
          nextIndex = key === "ArrowRight" ? Math.min(lastIndex, base + 1) : Math.max(0, base - 1);
        }
      }
    } else {
      return;
    }

    if (nextIndex === null || nextIndex < 0) return;

    event.preventDefault();
    const nextModel = state.nodes[nextIndex];
    if (!nextModel) return;

    if (nextModel.button !== document.activeElement) {
      nextModel.button.focus({ preventScroll: true });
    }
    scrollNodeIntoView(nextModel, true);
  }

  function handleDocumentKeydown(event) {
    if (state.searchOpen) {
      if (event.key === "Escape" || event.key === "Esc") {
        event.preventDefault();
        closeSearch();
      }
      return;
    }

    const target = event.target;
    const isEditable =
      target &&
      (target.isContentEditable ||
        (target.tagName && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)));
    if (
      !isEditable &&
      (event.key === "/" ||
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k"))
    ) {
      event.preventDefault();
      openSearch();
      return;
    }

    if (event.key !== "Escape" && event.key !== "Esc") return;

    if (state.activeId) {
      event.preventDefault();
      closeDetail({ restoreFocus: true });
      return;
    }

    if (state.hoverId) {
      event.preventDefault();
      hideHoverCard();
    }
  }

  function handleDetailClick(event) {
    if (!event.target || event.target.nodeType !== 1 || !els.detailContent) return;

    const jumpTarget = event.target.closest("[data-detail-jump]");
    if (jumpTarget && els.detailContent.contains(jumpTarget)) {
      const section = document.getElementById(jumpTarget.dataset.detailJump || "");
      if (section) {
        els.detailContent.querySelectorAll(".detail-toc__button").forEach((button) => {
          button.classList.toggle("is-active", button === jumpTarget);
        });
        scrollDetailToElement(section, 10);
      }
      return;
    }

    const actionTarget = event.target.closest("[data-ruler-action]");
    if (actionTarget && els.detailContent.contains(actionTarget)) {
      const cards = els.detailContent.querySelectorAll(".ruler-card");
      const shouldOpen = actionTarget.dataset.rulerAction === "expand";
      cards.forEach((card) => {
        if (!card.closest(".ruler-group[hidden]")) card.open = shouldOpen;
      });
      return;
    }

    const filterTarget = event.target.closest("[data-ruler-filter]");
    if (filterTarget && els.detailContent.contains(filterTarget)) {
      applyRulerFilter(filterTarget.dataset.rulerFilter || "all");
      return;
    }

    const target = event.target.closest("[data-nav]");
    if (!target || !els.detailContent.contains(target)) return;
    if (!state.activeId) return;

    const current = state.modelById.get(state.activeId);
    if (!current) return;

    const action = target.dataset.nav;
    const nextIndex = action === "prev" ? current.index - 1 : action === "next" ? current.index + 1 : -1;
    const nextModel = state.nodes[nextIndex];
    if (!nextModel) return;

    openDetail(nextModel.dynasty.id, { focusNav: action });
  }

  function handleDetailInput(event) {
    if (event.target && event.target.matches && event.target.matches("[data-ruler-search]")) {
      applyRulerSearch();
    }
  }

  function isClickSuppressed() {
    return state.suppressClickUntil > 0 && Date.now() < state.suppressClickUntil;
  }

  function handleViewportClick(event) {
    if (state.fatal || isClickSuppressed()) return;

    const target = event.target && event.target.nodeType === 1 ? event.target : null;
    if (target && target.closest(".dynasty-node, .river-event")) return;

    if (state.activeId) closeDetail({ restoreFocus: false });
  }

  // 滚动能量只改高光层自身的 opacity（独立合成层），不向祖先写 CSS 变量，避免整棵子树重算样式与重绘。
  function applyRiverEnergy(value) {
    if (!els.energyVeil) return;
    const amount = clamp(Number(value) || 0, 0, 1);
    els.energyVeil.style.opacity = (amount * 0.85).toFixed(3);
  }

  function boostRiverEnergy(amount) {
    if (prefersReducedMotion()) return;
    state.riverEnergy = Math.max(state.riverEnergy, clamp(amount, 0, 1));
    if (state.riverEnergyRaf) return;
    let lastTick = 0;
    const step = (now) => {
      // 能量高光只是氛围反馈，降到约 14fps 更新，避免滚动期间每帧写样式。
      if (now - lastTick < 70) {
        state.riverEnergyRaf = window.requestAnimationFrame(step);
        return;
      }
      lastTick = now;
      state.riverEnergy *= 0.72;
      applyRiverEnergy(state.riverEnergy.toFixed(3));
      if (state.riverEnergy > 0.02) {
        state.riverEnergyRaf = window.requestAnimationFrame(step);
      } else {
        state.riverEnergy = 0;
        state.riverEnergyRaf = 0;
        applyRiverEnergy(0);
      }
    };
    state.riverEnergyRaf = window.requestAnimationFrame(step);
  }

  function handleViewportScroll() {
    const current = els.viewport ? els.viewport.scrollLeft : 0;
    if (state.lastRiverScrollLeft !== null) {
      const delta = Math.abs(current - state.lastRiverScrollLeft);
      if (delta > 0.5) boostRiverEnergy(delta / 48);
    }
    state.lastRiverScrollLeft = current;
    updateMobileNavigator();

    if (!state.hoverId || state.dragging) return;
    const model = state.modelById.get(state.hoverId);
    if (model) positionHoverCard(model.button);
  }

  function handleWindowScroll() {
    if (!state.hoverId) return;
    const model = state.modelById.get(state.hoverId);
    if (model) positionHoverCard(model.button);
  }

  function handleWindowResize() {
    if (state.fatal) return;
    if (els.rotateHint && window.innerWidth > window.innerHeight) {
      els.rotateHint.hidden = true;
    }
    syncDetailPresentation();
    scheduleRelayout({ preserveScroll: true });
  }

  function handlePointerDown(event) {
    cancelScrollAnimation();
    if (state.fatal || state.dragging) return;
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    if (
      event.target &&
      event.target.nodeType === 1 &&
      event.target.closest(".dynasty-node, .river-event")
    ) {
      return;
    }
    if (!els.viewport) return;

    state.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: els.viewport.scrollLeft,
      moved: false,
    };
  }

  function updatePointerDepth(event) {
    if (prefersReducedMotion() || event.pointerType === "touch") return;
    const clientX = event.clientX;
    const clientY = event.clientY;
    if (state.pointerRaf) return;
    state.pointerRaf = window.requestAnimationFrame(() => {
      state.pointerRaf = 0;
      const width = Math.max(1, window.innerWidth || 1);
      const height = Math.max(1, window.innerHeight || 1);
      const x = clamp(clientX / width, 0, 1);
      const y = clamp(clientY / height, 0, 1);
      const root = document.documentElement;
      root.style.setProperty("--pointer-x", `${(x * 100).toFixed(2)}%`);
      root.style.setProperty("--pointer-y", `${(y * 100).toFixed(2)}%`);
      root.style.setProperty("--parallax-x", ((x - 0.5) * 2).toFixed(3));
      root.style.setProperty("--parallax-y", ((y - 0.5) * 2).toFixed(3));
    });
  }

  function handlePointerMove(event) {
    updatePointerDepth(event);
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;

    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true;
      state.dragging = true;
      hideHoverCard();
      els.viewport.style.scrollBehavior = "auto";
      els.viewport.style.cursor = "grabbing";
      if (document.body) document.body.style.userSelect = "none";
    }

    els.viewport.scrollLeft = drag.startScroll - dx;
    if (event.cancelable) event.preventDefault();
  }

  function endDrag(event) {
    const drag = state.drag;
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;

    const moved = drag.moved;
    state.drag = null;
    state.dragging = false;

    if (!moved) return;

    els.viewport.style.scrollBehavior = "";
    els.viewport.style.cursor = "";
    if (document.body) document.body.style.userSelect = "";

    // 拖动结束后浏览器仍可能补发一次 click，短暂忽略以免误关详情。
    state.suppressClickUntil = Date.now() + 180;
  }

  function handleViewportResize() {
    if (state.fatal || !els.viewport || !state.metrics) return;
    const width = els.viewport.clientWidth;
    if (width > 0) state.observedViewportWidth = width;
    const height = els.viewport.clientHeight;
    if (height > 0 && Math.abs(height - state.lastViewportHeight) > 0.5) {
      scheduleRelayout({ preserveScroll: true });
    }
  }

  function handleSearchResultsKeydown(event) {
    if (!event.target || event.target.nodeType !== 1) return;
    const buttons = [...els.searchResults.querySelectorAll(".search-result")];
    const currentIndex = buttons.indexOf(document.activeElement);
    if (currentIndex === -1) return;
    let nextIndex = null;
    if (event.key === "ArrowDown") nextIndex = Math.min(buttons.length - 1, currentIndex + 1);
    else if (event.key === "ArrowUp") nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = buttons.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    buttons[nextIndex].focus();
  }

  function handleSearchResultsClick(event) {
    if (!event.target || event.target.nodeType !== 1) return;
    const suggestion = event.target.closest("[data-search-suggestion]");
    if (suggestion) {
      els.searchInput.value = suggestion.dataset.searchSuggestion || "";
      renderSearchResults();
      els.searchInput.focus();
      return;
    }
    const resultButton = event.target.closest("[data-result-index]");
    if (!resultButton) return;
    const index = Number(resultButton.dataset.resultIndex);
    activateSearchEntry(state.searchResultItems[index]);
  }

  function handleSearchDialogKeydown(event) {
    if (event.key === "Tab") {
      const focusable = [
        ...els.searchDialog.querySelectorAll(
          'button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((element) => !element.hidden && element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  function handleDetailDragStart(event) {
    if (!isMobileDetailLayout() || !els.detailHandle || !els.detailPanel) return;
    state.detailDrag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      delta: 0,
    };
    els.detailPanel.style.transition = "none";
    if (typeof els.detailHandle.setPointerCapture === "function") {
      try {
        els.detailHandle.setPointerCapture(event.pointerId);
      } catch (error) {
        // Pointer capture is optional.
      }
    }
  }

  function handleDetailDragMove(event) {
    const drag = state.detailDrag;
    if (!drag || drag.pointerId !== event.pointerId || !els.detailPanel) return;
    drag.delta = Math.max(0, event.clientY - drag.startY);
    els.detailPanel.style.transform = `translateY(${drag.delta}px)`;
    if (event.cancelable) event.preventDefault();
  }

  function handleDetailDragEnd(event) {
    const drag = state.detailDrag;
    if (!drag || drag.pointerId !== event.pointerId || !els.detailPanel) return;
    const delta = drag.delta;
    state.detailDrag = null;
    els.detailPanel.style.transition = "";
    els.detailPanel.style.transform = "";
    if (delta > 80) closeDetail({ restoreFocus: true });
  }

  function handleDetailPanelKeydown(event) {
    if (event.key !== "Tab" || !isMobileDetailLayout() || !state.activeId || !els.detailPanel) {
      return;
    }
    const focusable = [
      ...els.detailPanel.querySelectorAll(
        'button:not([disabled]), summary, input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter(
      (element) =>
        !element.hidden &&
        element.offsetParent !== null &&
        !element.closest("[hidden]"),
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !els.detailPanel.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !els.detailPanel.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  async function requestLandscapeView() {
    const root = document.documentElement;
    try {
      if (!document.fullscreenElement && typeof root.requestFullscreen === "function") {
        await root.requestFullscreen();
      }
    } catch (error) {
      // Fullscreen is optional; orientation fallback is handled below.
    }
    try {
      if (screen.orientation && typeof screen.orientation.lock === "function") {
        await screen.orientation.lock("landscape");
        return;
      }
    } catch (error) {
      // iOS Safari does not expose orientation locking for regular web pages.
    }
    if (window.innerHeight > window.innerWidth && els.rotateHint) {
      els.rotateHint.hidden = false;
      window.setTimeout(() => {
        if (els.rotateHint && window.innerHeight > window.innerWidth) {
          els.rotateHint.hidden = true;
        }
      }, 4500);
    }
  }

  function bindEvents() {
    els.closeDetail.addEventListener("click", () => closeDetail({ restoreFocus: true }));
    els.resetView.addEventListener("click", handleReset);
    els.detailContent.addEventListener("click", handleDetailClick);
    els.detailContent.addEventListener("input", handleDetailInput);
    els.detailPanel.addEventListener("keydown", handleDetailPanelKeydown);
    els.riverFineEvents.addEventListener("click", handleRiverEventClick);
    if (els.detailBackdrop) {
      els.detailBackdrop.addEventListener("click", () => closeDetail({ restoreFocus: true }));
    }
    if (els.detailHandle) {
      els.detailHandle.addEventListener("pointerdown", handleDetailDragStart);
      els.detailHandle.addEventListener("pointermove", handleDetailDragMove);
      els.detailHandle.addEventListener("pointerup", handleDetailDragEnd);
      els.detailHandle.addEventListener("pointercancel", handleDetailDragEnd);
    }
    if (els.openSearch) els.openSearch.addEventListener("click", () => openSearch());
    if (els.mobilePrev) {
      els.mobilePrev.addEventListener("click", () => navigateMobileDynasty(-1));
    }
    if (els.mobileNext) {
      els.mobileNext.addEventListener("click", () => navigateMobileDynasty(1));
    }
    if (els.mobileCurrent) {
      els.mobileCurrent.addEventListener("click", handleMobileCurrent);
    }
    if (els.mobileIndex) {
      els.mobileIndex.addEventListener("click", () => openSearch("", "dynasty"));
    }
    if (els.landscapeMode) {
      els.landscapeMode.addEventListener("click", requestLandscapeView);
    }
    if (els.closeSearch) els.closeSearch.addEventListener("click", () => closeSearch());
    if (els.searchDialog) {
      els.searchDialog.addEventListener("keydown", handleSearchDialogKeydown);
      els.searchDialog.addEventListener("click", (event) => {
        if (event.target && event.target.closest && event.target.closest("[data-search-close]")) {
          closeSearch();
        }
      });
    }
    if (els.searchInput) {
      els.searchInput.addEventListener("input", renderSearchResults);
      els.searchInput.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
          const first = els.searchResults.querySelector(".search-result");
          if (first) {
            event.preventDefault();
            first.focus();
          }
        } else if (event.key === "Enter") {
          const first = state.searchResultItems[0];
          if (first) {
            event.preventDefault();
            activateSearchEntry(first);
          }
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        }
      });
    }
    if (els.searchScopes) {
      els.searchScopes.addEventListener("click", (event) => {
        const button =
          event.target && event.target.nodeType === 1
            ? event.target.closest("[data-search-scope]")
            : null;
        if (!button) return;
        state.searchScope = button.dataset.searchScope || "all";
        els.searchScopes.querySelectorAll("[data-search-scope]").forEach((entry) => {
          const active = entry === button;
          entry.classList.toggle("is-active", active);
          entry.setAttribute("aria-pressed", active ? "true" : "false");
        });
        renderSearchResults();
      });
    }
    if (els.searchResults) {
      els.searchResults.addEventListener("click", handleSearchResultsClick);
      els.searchResults.addEventListener("keydown", handleSearchResultsKeydown);
    }

    els.viewport.addEventListener("keydown", handleRiverKeydown);
    els.viewport.addEventListener("click", handleViewportClick);
    els.viewport.addEventListener("scroll", handleViewportScroll, { passive: true });
    els.viewport.addEventListener("pointerdown", handlePointerDown);
    els.viewport.addEventListener("wheel", cancelScrollAnimation, { passive: true });
    els.viewport.addEventListener("touchstart", handleViewportTouchStart, { passive: true });
    els.viewport.addEventListener("touchend", handleViewportTouchEnd, { passive: true });
    els.viewport.addEventListener(
      "touchcancel",
      () => {
        state.touchStart = null;
      },
      { passive: true },
    );

    document.addEventListener("keydown", handleDocumentKeydown);
    window.addEventListener("resize", handleWindowResize, { passive: true });
    window.addEventListener("scroll", handleWindowScroll, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    document.addEventListener("visibilitychange", syncRiverMotion);

    if (typeof ResizeObserver === "function") {
      try {
        state.resizeObserver = new ResizeObserver(handleViewportResize);
        state.resizeObserver.observe(els.viewport);
      } catch (error) {
        state.resizeObserver = null;
      }
    }

    if (typeof IntersectionObserver === "function") {
      try {
        state.intersectionObserver = new IntersectionObserver(
          (entries) => {
            state.riverInView = entries.some((entry) => entry.isIntersecting);
            syncRiverMotion();
          },
          { threshold: 0.04 },
        );
        state.intersectionObserver.observe(els.viewport);
      } catch (error) {
        state.intersectionObserver = null;
      }
    }

    if (typeof window.matchMedia === "function") {
      state.reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (typeof state.reducedMotionQuery.addEventListener === "function") {
        state.reducedMotionQuery.addEventListener("change", syncRiverMotion);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function init() {
    els.app = document.getElementById("app");
    els.scrollFrame = document.getElementById("scrollFrame");
    els.viewport = document.getElementById("riverViewport");
    els.track = document.getElementById("riverTrack");
    els.svg = document.getElementById("riverSvg");
    els.nodes = document.getElementById("riverNodes");
    els.riverComets = document.getElementById("riverComets");
    els.hoverCard = document.getElementById("hoverCard");
    els.detailPanel = document.getElementById("detailPanel");
    els.detailContent = document.getElementById("detailContent");
    els.closeDetail = document.getElementById("closeDetail");
    els.detailBackdrop = document.getElementById("detailBackdrop");
    els.detailHandle = document.getElementById("detailHandle");
    els.detailAnnounce = document.getElementById("detailAnnounce");
    els.resetView = document.getElementById("resetView");
    els.dynastyCount = document.getElementById("dynastyCount");
    els.rulerCount = document.getElementById("rulerCount");
    els.landscapeMode = document.getElementById("landscapeMode");
    els.rotateHint = document.getElementById("rotateHint");
    els.mobileNavigator = document.getElementById("mobileNavigator");
    els.mobilePrev = document.getElementById("mobilePrev");
    els.mobileCurrent = document.getElementById("mobileCurrent");
    els.mobileNext = document.getElementById("mobileNext");
    els.mobileIndex = document.getElementById("mobileIndex");
    els.openSearch = document.getElementById("openSearch");
    els.searchDialog = document.getElementById("searchDialog");
    els.closeSearch = document.getElementById("closeSearch");
    els.searchInput = document.getElementById("searchInput");
    els.searchScopes = els.searchDialog ? els.searchDialog.querySelector(".search-scopes") : null;
    els.searchStatus = document.getElementById("searchStatus");
    els.searchResults = document.getElementById("searchResults");
    els.riverFineBand = document.getElementById("riverFineband");
    els.riverFineAxis = document.getElementById("riverFineAxis");
    els.riverFineTicks = document.getElementById("riverFineTicks");
    els.riverFineEvents = document.getElementById("riverFineEvents");
    els.energyVeil = document.querySelector(".river-energy-veil");

    const requiredKeys = [
      "app",
      "scrollFrame",
      "viewport",
      "track",
      "svg",
      "nodes",
      "riverComets",
      "hoverCard",
      "detailPanel",
      "detailContent",
      "closeDetail",
      "detailBackdrop",
      "detailHandle",
      "detailAnnounce",
      "resetView",
      "dynastyCount",
      "rulerCount",
      "landscapeMode",
      "rotateHint",
      "mobileNavigator",
      "mobilePrev",
      "mobileCurrent",
      "mobileNext",
      "mobileIndex",
      "openSearch",
      "searchDialog",
      "closeSearch",
      "searchInput",
      "searchScopes",
      "searchStatus",
      "searchResults",
      "riverFineBand",
      "riverFineAxis",
      "riverFineTicks",
      "riverFineEvents",
    ];
    const missing = requiredKeys.filter((key) => !els[key]);

    if (missing.length > 0) {
      showFatalError("页面结构不完整，缺少时间长河所需的基础容器，无法完成初始化。");
      return;
    }

    const checked = validateDynastyData(window.DYNASTY_DATA);
    if (!checked.ok) {
      showFatalError(checked.message);
      return;
    }

    state.dynasties = checked.dynasties;
    state.rangeStart = checked.rangeStart;
    state.rangeEnd = checked.rangeEnd;
    state.domainStart = toOrdinal(state.rangeStart);
    state.domainEnd = toOrdinal(state.rangeEnd);
    state.ordinalSpan = state.domainEnd - state.domainStart;
    const totalRulers = state.dynasties.reduce(
      (total, dynasty) => total + getRulersForDynasty(dynasty.id).length,
      0,
    );
    if (els.dynastyCount) els.dynastyCount.textContent = String(state.dynasties.length);
    if (els.rulerCount) els.rulerCount.textContent = String(totalRulers);
    if (els.detailPanel && "inert" in els.detailPanel) els.detailPanel.inert = true;
    syncDetailPresentation();

    // 入卷揭卷动画结束后释放 clip-path 合成层。
    const scrollSheet = document.getElementById("scrollSheet");
    if (scrollSheet) {
      scrollSheet.addEventListener("animationend", (event) => {
        if (event.target === scrollSheet && event.animationName === "scroll-unroll") {
          scrollSheet.classList.add("is-unrolled");
        }
      });
    }

    buildRiverSvg();
    renderNodes();
    bindEvents();
    relayout({ preserveScroll: false });
    state.ready = true;
  }

  function boot() {
    try {
      init();
    } catch (error) {
      handleRuntimeError(error);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
