// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

const panzoomApi = {
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  zoom: vi.fn(),
  pan: vi.fn(),
  reset: vi.fn(),
  zoomWithWheel: vi.fn(),
  destroy: vi.fn()
};

vi.mock("@panzoom/panzoom", () => ({
  default: vi.fn(() => panzoomApi)
}));

import { attachDiagramZoom } from "./zoom.js";

describe("attachDiagramZoom", () => {
  function waitForScheduledFit() {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
  });

  it("adds zoom, fit, comment, and fullscreen controls to rendered visual content", async () => {
    document.body.innerHTML = `
      <main>
        <div class="diagram-frame"><svg viewBox="0 0 100 100"></svg></div>
      </main>
    `;
    const frame = document.querySelector(".diagram-frame");
    const svg = frame.querySelector("svg");
    Object.defineProperty(frame, "clientWidth", { configurable: true, value: 500 });
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(svg, "clientWidth", { configurable: true, value: 100 });
    Object.defineProperty(svg, "clientHeight", { configurable: true, value: 100 });

    const cleanup = attachDiagramZoom(document.body);
    const shell = document.querySelector(".diagram-shell");
    shell.requestFullscreen = vi.fn();

    shell.querySelector('[aria-label="Zoom in"]').click();
    shell.querySelector('[aria-label="Zoom out"]').click();
    shell.querySelector('[aria-label="Zoom to fit"]').click();
    shell.querySelector('[aria-label="Fullscreen"]').click();
    await waitForScheduledFit();

    expect(panzoomApi.zoomIn).toHaveBeenCalled();
    expect(panzoomApi.zoomOut).toHaveBeenCalled();
    expect(panzoomApi.zoom).toHaveBeenCalled();
    expect(panzoomApi.pan).toHaveBeenCalled();
    expect(shell.requestFullscreen).toHaveBeenCalled();
    expect(shell.querySelector('[aria-label="Comment on visual region"]')).toBeInTheDocument();
    expect(frame.querySelector(".zoom-controls")).not.toBeInTheDocument();

    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: shell
    });
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(shell).toHaveClass("is-fullscreen");

    cleanup();
    expect(panzoomApi.destroy).toHaveBeenCalled();
    expect(document.querySelector(".diagram-shell")).not.toBeInTheDocument();
  });

  it("dispatches a visual comment event from an img diagram frame", () => {
    document.body.innerHTML = `
      <main>
        <div class="diagram-frame"><img src="file:///tmp/diagram.png" alt="diagram" /></div>
      </main>
    `;
    const handler = vi.fn();
    document.body.addEventListener("viewer:visual-comment", handler);

    attachDiagramZoom(document.body);
    document.querySelector('[aria-label="Comment on visual region"]').click();

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].detail.source).toBe("file:///tmp/diagram.png");
    expect(handler.mock.calls[0][0].detail.markup).toBe(""); // img, no SVG markup
  });

  it("dispatches a visual comment event from an svg diagram frame with cloned markup", () => {
    document.body.innerHTML = `
      <main>
        <div class="diagram-frame"><svg viewBox="0 0 100 100" style="transform: scale(2)"><circle cx="50" cy="50" r="40"/></svg></div>
      </main>
    `;
    const handler = vi.fn();
    document.body.addEventListener("viewer:visual-comment", handler);

    attachDiagramZoom(document.body);
    document.querySelector('[aria-label="Comment on visual region"]').click();

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].detail.markup).toContain("<circle");
    // The clone should not have the transform style
    expect(handler.mock.calls[0][0].detail.markup).not.toContain("transform");
  });
});
