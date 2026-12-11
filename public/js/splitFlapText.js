// Vanilla-JS adaptation of the React Bits <SplitFlapText /> component.
// The original is React; CrewSouk is plain DOM, so this reproduces the same
// markup, CSS variables and flip cascade without React.
//
//   import { createSplitFlapText } from "./splitFlapText.js";
//   const board = createSplitFlapText({ text: "14:20", fontSize: 22, padTo: 5 });
//   container.appendChild(board);

const CHARSETS = {
  alpha: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  alphanumeric: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  numeric: "0123456789"
};

const toCssUnit = (value) => (typeof value === "number" ? `${value}px` : value);
const round = (value) => Number(value.toFixed(3));
const clampUnit = (value) => Math.min(1, Math.max(0, Number(value) || 0));
const toGlyph = (char) => (char === " " ? "\u00a0" : char);

function resolveCharset(charset) {
  if (CHARSETS[charset]) return CHARSETS[charset];
  return typeof charset === "string" && charset.length > 0 ? charset : CHARSETS.alphanumeric;
}

function normalizePhrase(phrase, width, align = "left") {
  const safe = String(phrase ?? "").slice(0, width);
  if (align === "right") return safe.padStart(width, " ");
  if (align === "center") {
    return safe
      .padStart(safe.length + Math.floor((width - safe.length) / 2), " ")
      .padEnd(width, " ");
  }
  return safe.padEnd(width, " ");
}

function sampleChar(charset) {
  return charset.charAt(Math.floor(Math.random() * charset.length)) || " ";
}

function buildSequence(target, flips, charset) {
  const steps = [];
  for (let index = 0; index < flips; index += 1) steps.push(sampleChar(charset));
  steps.push(target);
  return steps;
}

function shuffleIndices(count) {
  const list = Array.from({ length: count }, (_, index) => index);
  for (let i = count - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function cascadeStep(index, width, order, randomOrder) {
  if (order === "right") return width - 1 - index;
  if (order === "center") return Math.floor(Math.abs(index - (width - 1) / 2));
  if (order === "random" && randomOrder) return randomOrder[index];
  return index;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

function span(className, text) {
  const node = document.createElement("span");
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildTileInner(tile, { minimal, shaded }) {
  const nodes = [];
  const top = span("split-flap-text__half split-flap-text__half--top");
  top.appendChild(span("split-flap-text__char", toGlyph(tile.flipping ? tile.next : tile.current)));
  const bottom = span("split-flap-text__half split-flap-text__half--bottom");
  bottom.appendChild(span("split-flap-text__char", toGlyph(tile.current)));
  nodes.push(top, bottom);
  if (tile.flipping) {
    if (shaded) {
      nodes.push(span("split-flap-text__shade split-flap-text__shade--top"));
      nodes.push(span("split-flap-text__shade split-flap-text__shade--bottom"));
    }
    const front = span("split-flap-text__flap split-flap-text__flap--front");
    front.appendChild(span("split-flap-text__char", toGlyph(tile.current)));
    const back = span("split-flap-text__flap split-flap-text__flap--back");
    back.appendChild(span("split-flap-text__char", toGlyph(tile.next)));
    nodes.push(front, back);
  }
  return nodes;
}

export function createSplitFlapText(options = {}) {
  const opts = {
    text: undefined,
    words: undefined,
    flipDuration: 0.12,
    stagger: 0.06,
    cycleDelay: 2400,
    charset: "alphanumeric",
    flipsPerChar: 8,
    align: "left",
    tileColor: "#111827",
    textColor: "#f8fafc",
    tileRadius: 8,
    gap: 6,
    fontSize: 52,
    loop: true,
    padTo: 12,
    intro: true,
    glare: 0,
    depth: 0.5,
    order: "left",
    tileStyle: "board",
    className: "",
    style: {},
    ...options
  };
  const rawPhrase =
    typeof opts.text === "string"
      ? opts.text
      : Array.isArray(opts.words) && opts.words.length
        ? String(opts.words[0] ?? "")
        : "";
  const width = Math.max(1, Math.ceil(Number(opts.padTo) || 0), rawPhrase.length);
  const target = normalizePhrase(rawPhrase, width, opts.align);
  const minimal = opts.tileStyle === "minimal";
  const level = clampUnit(opts.depth);
  const flat = Math.min(1, level * 2);
  const deep = Math.max(0, level - 0.5) * 2;
  const sheen = minimal ? 0 : clampUnit(opts.glare);
  const shaded = !minimal && deep > 0;

  const root = document.createElement("div");
  root.className = [
    "split-flap-text",
    minimal && "split-flap-text--minimal",
    sheen > 0 && "split-flap-text--glare",
    opts.className
  ]
    .filter(Boolean)
    .join(" ");
  const glyphs = resolveCharset(opts.charset);
  const componentStyle = {
    "--split-flap-tile-color": opts.tileColor,
    "--split-flap-text-color": opts.textColor,
    "--split-flap-radius": toCssUnit(opts.tileRadius),
    "--split-flap-gap": toCssUnit(opts.gap),
    "--split-flap-font-size": toCssUnit(opts.fontSize),
    "--split-flap-flip-duration": `${Math.max(0.04, Number(opts.flipDuration) || 0.12)}s`,
    "--split-flap-front-from": round(1 + 0.08 * flat),
    "--split-flap-front-to": round(1 - 0.48 * flat - 0.3 * deep),
    "--split-flap-back-from": round(1 - 0.42 * flat - 0.3 * deep),
    "--split-flap-hinge": `calc(1px + ${round(deep * 0.05)}em)`,
    "--split-flap-hinge-shade": round(0.25 + 0.39 * flat + 0.21 * deep),
    "--split-flap-drop": round(0.28 * flat + 0.2 * deep),
    "--split-flap-lift": round(0.4 + 0.6 * flat + 0.7 * deep),
    "--split-flap-cast": round(deep * 0.62),
    "--split-flap-edge": `${round(deep * 0.035)}em`,
    "--split-flap-split": `${round(0.015 + level * 0.06)}em`,
    "--split-flap-glare": round(sheen * 0.55),
    ...opts.style
  };
  // CSS custom properties cannot be set through direct style assignment
  // (Object.assign silently drops "--x"); they must go through setProperty,
  // otherwise every size/colour falls back to the stylesheet defaults.
  for (const [property, value] of Object.entries(componentStyle)) {
    if (property.startsWith("--")) root.style.setProperty(property, String(value));
    else root.style[property] = value;
  }

  const sr = span("split-flap-text__sr", rawPhrase.trim());
  root.appendChild(sr);

  const tiles = Array.from({ length: width }, () => ({
    current: " ",
    next: " ",
    flipping: false,
    tick: 0
  }));
  const tileEls = [];
  for (let index = 0; index < width; index += 1) {
    const tileEl = span("split-flap-text__tile");
    tileEl.setAttribute("aria-hidden", "true");
    root.appendChild(tileEl);
    tileEls.push(tileEl);
  }

  const renderTile = (index) => {
    const tile = tiles[index];
    const tileEl = tileEls[index];
    tileEl.className = `split-flap-text__tile${tile.flipping ? " is-flipping" : ""}`;
    tileEl.replaceChildren(...buildTileInner(tile, { minimal, shaded }));
  };

  // Draw the blank board (or first phrase) immediately.
  for (let index = 0; index < width; index += 1) renderTile(index);

  let raf = 0;
  let cancelled = false;

  const animateTo = (phrase) => {
    const { flipDuration, stagger, flipsPerChar, order } = opts;
    const flipMs = Math.max(40, (Number(flipDuration) || 0.12) * 1000);
    const staggerMs = Math.max(0, (Number(stagger) || 0) * 1000);
    const flips = Math.max(0, Math.floor(Number(flipsPerChar) || 0));
    const from = target.length === phrase.length ? target : phrase;
    const randomOrder = order === "random" ? shuffleIndices(phrase.length) : null;

    const plans = [];
    if (!prefersReducedMotion()) {
      for (let index = 0; index < phrase.length; index += 1) {
        if (from[index] === phrase[index]) continue;
        plans.push({
          index,
          from: from[index],
          target: phrase[index],
          sequence: buildSequence(phrase[index], flips, glyphs),
          start: cascadeStep(index, phrase.length, order, randomOrder) * staggerMs,
          step: -1,
          done: false
        });
      }
    }

    if (!plans.length) {
      for (let index = 0; index < width; index += 1) {
        tiles[index] = { current: phrase[index] ?? " ", next: phrase[index] ?? " ", flipping: false, tick: tiles[index].tick + 1 };
        renderTile(index);
      }
      return;
    }

    for (let index = 0; index < width; index += 1) {
      tiles[index] = {
        current: from[index] ?? " ",
        next: from[index] ?? " ",
        flipping: false,
        tick: tiles[index].tick + 1
      };
      renderTile(index);
    }

    const startedAt = performance.now();
    const tick = (now) => {
      if (cancelled) return;
      const elapsed = now - startedAt;
      let running = false;
      for (const plan of plans) {
        const local = elapsed - plan.start;
        if (local < 0) {
          running = true;
          continue;
        }
        const step = Math.floor(local / flipMs);
        if (step < plan.sequence.length) {
          running = true;
          if (step !== plan.step) {
            plan.step = step;
            const current = step === 0 ? plan.from : plan.sequence[step - 1];
            const next = plan.sequence[step];
            const tile = tiles[plan.index];
            tiles[plan.index] = { current, next, flipping: true, tick: tile.tick + 1 };
            renderTile(plan.index);
          }
        } else if (!plan.done) {
          plan.done = true;
          const tile = tiles[plan.index];
          tiles[plan.index] = {
            current: plan.target,
            next: plan.target,
            flipping: false,
            tick: tile.tick + 1
          };
          renderTile(plan.index);
        }
      }
      if (running) raf = requestAnimationFrame(tick);
      else raf = 0;
    };
    raf = requestAnimationFrame(tick);
  };

  if (!opts.intro) {
    for (let index = 0; index < width; index += 1) {
      tiles[index] = { current: target[index], next: target[index], flipping: false, tick: 1 };
      renderTile(index);
    }
  } else {
    animateTo(target);
  }

  root.destroy = () => {
    cancelled = true;
    if (raf) cancelAnimationFrame(raf);
  };
  root.setText = (next) => {
    const phrase = normalizePhrase(String(next ?? ""), width, opts.align);
    for (let index = 0; index < width; index += 1) {
      tiles[index] = { current: phrase[index], next: phrase[index], flipping: false, tick: tiles[index].tick };
    }
    animateTo(phrase);
  };
  return root;
}
