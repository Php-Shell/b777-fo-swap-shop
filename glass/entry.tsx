import { Component, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { GlassTabs, type GlassTabOption } from "./liquid-glass/glass-tabs";

type NativeTab = { value: string; label: string; iconHtml: string; hidden: boolean };

function tabLabel(tab: Element): string {
  const short = tab.querySelector(".tab-label.tab-short")?.textContent;
  const plain = tab.querySelector(".tab-label:not(.tab-long):not(.tab-short)")?.textContent;
  const long = tab.querySelector(".tab-label.tab-long")?.textContent;
  return (short || plain || long || tab.textContent || "").trim();
}

function readNativeTabs(): NativeTab[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>(".tabs .tab"))
    .filter((tab) => Boolean(tab.dataset.view))
    .map((tab) => ({
      value: tab.dataset.view as string,
      label: tabLabel(tab),
      iconHtml: tab.querySelector(".tab-icon")?.innerHTML || "",
      hidden: Boolean(tab.hidden)
    }));
}

function currentView(): string | null {
  const active = document.querySelector<HTMLElement>('.tabs .tab[aria-current="page"]');
  return active?.dataset.view || null;
}

function TabsIsland({ onEmpty }: { onEmpty: () => void }) {
  const [tabs, setTabs] = useState<NativeTab[]>(() => readNativeTabs());
  const [active, setActive] = useState<string | null>(() => currentView());

  useEffect(() => {
    const nav = document.querySelector(".tabs");
    if (!nav) return;
    const syncTabs = () => setTabs(readNativeTabs());
    const syncActive = () => setActive(currentView());
    const observer = new MutationObserver(() => {
      syncTabs();
      syncActive();
    });
    nav.querySelectorAll(".tab").forEach((tab) => {
      observer.observe(tab, { attributes: true, attributeFilter: ["hidden", "aria-current"] });
    });
    nav.addEventListener("click", syncActive, true);
    return () => {
      observer.disconnect();
      nav.removeEventListener("click", syncActive, true);
    };
  }, []);

  const options = useMemo<GlassTabOption<string>[]>(
    () =>
      tabs
        .filter((tab) => !tab.hidden && tab.value)
        .map((tab) => ({
          value: tab.value,
          label: tab.label || tab.value,
          icon: tab.iconHtml ? <span dangerouslySetInnerHTML={{ __html: tab.iconHtml }} /> : undefined
        })),
    [tabs]
  );

  useEffect(() => {
    if (options.length === 0) onEmpty();
  }, [options.length, onEmpty]);

  if (options.length === 0) return null;
  const value = options.some((option) => option.value === active) ? active : null;

  return (
    <GlassTabs
      aria-label="Sections"
      value={value}
      onValueChange={(next) => {
        setActive(next);
        document.querySelector<HTMLButtonElement>(`.tabs .tab[data-view="${next}"]`)?.click();
      }}
      options={options}
      size="lg"
    />
  );
}

class GlassBoundary extends Component<{ onError: () => void; children?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function mountTabs() {
  const nav = document.querySelector<HTMLElement>(".tabs");
  if (!nav || nav.dataset.glassMounted === "true") return;
  nav.dataset.glassMounted = "true";

  const overlay = document.createElement("div");
  overlay.className = "glass-tabs-overlay";
  nav.appendChild(overlay);

  const restore = () => {
    nav.classList.remove("glass-tabs-native");
    overlay.remove();
  };

  nav.classList.add("glass-tabs-native");
  try {
    createRoot(overlay).render(
      <GlassBoundary onError={restore}>
        <TabsIsland onEmpty={restore} />
      </GlassBoundary>
    );
  } catch {
    restore();
  }
}

function injectStyles() {
  if (document.getElementById("glass-island-styles")) return;
  const style = document.createElement("style");
  style.id = "glass-island-styles";
  style.textContent = `
    .glass-tabs-native {
      background: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
      -webkit-backdrop-filter: none !important;
      backdrop-filter: none !important;
    }
    .glass-tabs-native .tab-indicator { display: none !important; }
    .glass-tabs-native .tab {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    .glass-tabs-overlay {
      position: absolute;
      inset: 0;
      z-index: 3;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .glass-tabs-overlay > * { pointer-events: auto; }
  `;
  document.head.appendChild(style);
}

function start() {
  injectStyles();
  mountTabs();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
