import "@testing-library/jest-dom/vitest";

// JSDOM 补充 matchMedia 与 ResizeObserver，供 vaul / 响应式组件稳定测试
if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof window !== "undefined" && !window.HTMLElement.prototype.setPointerCapture) {
  window.HTMLElement.prototype.setPointerCapture = () => {};
  window.HTMLElement.prototype.releasePointerCapture = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
}

if (typeof window !== "undefined") {
  window.scrollTo = () => {};

  const nativeGetComputedStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
    const style = nativeGetComputedStyle(el, pseudo);
    if (!style.transform) {
      Object.defineProperty(style, "transform", { value: "none", configurable: true });
    }
    // JSDOM 31 resolves CSS animation-name rules (e.g. Vaul's slideToBottom)
    // but never runs CSS animations or fires animationend, leaving Radix Presence stuck.
    if (style.animationName && style.animationName !== "none") {
      Object.defineProperty(style, "animationName", { value: "none", configurable: true });
    }
    return style;
  }) as typeof window.getComputedStyle;
}
