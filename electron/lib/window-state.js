const fs = require("fs");
const path = require("path");

function createWindowStateStore({ app, screen }) {
  const filePath = path.join(app.getPath("userData"), "window-state.json");
  let timer = null;
  let normalBounds = null;
  let maximized = false;
  let lastUrl = null;

  function defaults() {
    return { width: 1400, height: 900, isMaximized: false, lastUrl: null };
  }

  function load() {
    try {
      if (!fs.existsSync(filePath)) return defaults();
      const state = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (typeof state.width !== "number" || typeof state.height !== "number") return defaults();
      if (typeof state.x === "number" && typeof state.y === "number") {
        const visible = screen.getAllDisplays().some(({ bounds }) =>
          state.x >= bounds.x - 100 &&
          state.y >= bounds.y - 100 &&
          state.x < bounds.x + bounds.width - 50 &&
          state.y < bounds.y + bounds.height - 50,
        );
        if (!visible) return defaults();
      }
      normalBounds = {
        x: state.x,
        y: state.y,
        width: state.width,
        height: state.height,
      };
      maximized = Boolean(state.isMaximized);
      lastUrl = typeof state.lastUrl === "string" ? state.lastUrl : null;
      return { ...state, lastUrl };
    } catch {
      return defaults();
    }
  }

  function persist() {
    if (!normalBounds) return;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      JSON.stringify({ ...normalBounds, isMaximized: maximized, lastUrl }, null, 2),
    );
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      persist();
    }, 500);
  }

  function attach(window) {
    const captureBounds = () => {
      if (window.isDestroyed() || window.isMaximized()) return;
      normalBounds = window.getBounds();
      schedule();
    };
    window.on("resize", captureBounds);
    window.on("move", captureBounds);
    window.on("maximize", () => {
      maximized = true;
      schedule();
    });
    window.on("unmaximize", () => {
      maximized = false;
      captureBounds();
    });
    captureBounds();
  }

  function setLastUrl(url) {
    if (typeof url !== "string" || !url) return;
    lastUrl = url;
    schedule();
  }

  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    persist();
  }

  return { attach, flush, load, setLastUrl };
}

module.exports = { createWindowStateStore };
