import Panzoom from "@panzoom/panzoom";

export function attachDiagramZoom(rootElement) {
  const frames = [...rootElement.querySelectorAll(".diagram-frame")];
  for (const image of rootElement.querySelectorAll("img:not(.plantuml-image)")) {
    if (image.closest(".diagram-frame")) continue;
    const wrapper = document.createElement("div");
    wrapper.className = "diagram-frame";
    image.parentNode.insertBefore(wrapper, image);
    wrapper.appendChild(image);
    frames.push(wrapper);
  }
  const cleanups = [];

  for (const frame of frames) {
    // Skip frames already wrapped by a previous attachDiagramZoom call
    if (frame.parentNode?.classList.contains("diagram-shell")) continue;

    const target = frame.querySelector("svg, img");
    const initialRawSource = frame.querySelector(".diagram-raw-source");

    // Error-state frames (no SVG): add a minimal control bar with just Raw
    if (!target) {
      if (!initialRawSource) continue;
      frame.querySelector(".diagram-raw-toggle")?.remove();

      const shell = document.createElement("div");
      shell.className = "diagram-shell";
      frame.parentNode.insertBefore(shell, frame);
      shell.appendChild(frame);

      const controls = document.createElement("div");
      controls.className = "zoom-controls";
      controls.innerHTML = '<button type="button" data-zoom="raw" aria-label="Toggle raw source" title="Toggle raw source">Raw</button>';
      shell.insertBefore(controls, frame);

      const errorClickHandler = (event) => {
        if (event.target.closest("button")?.getAttribute("data-zoom") !== "raw") return;
        const rawSrc = frame.querySelector(".diagram-raw-source");
        if (!rawSrc) return;
        const wasShowingRaw = !rawSrc.hidden;
        rawSrc.hidden = wasShowingRaw;
        event.target.textContent = wasShowingRaw ? "Raw" : "Diagram";
        for (const child of frame.children) {
          if (child !== rawSrc) child.hidden = !wasShowingRaw;
        }
      };
      controls.addEventListener("click", errorClickHandler);

      cleanups.push(() => {
        controls.removeEventListener("click", errorClickHandler);
        controls.remove();
        shell.parentNode?.insertBefore(frame, shell);
        shell.remove();
      });

      continue;
    }

    // Raw source toggle is handled by the control bar; remove any floating button
    frame.querySelector(".diagram-raw-toggle")?.remove();

    const shell = document.createElement("div");
    shell.className = "diagram-shell";
    frame.parentNode.insertBefore(shell, frame);
    shell.appendChild(frame);

    const panzoom = Panzoom(target, {
      maxScale: 6,
      minScale: 0.05,
      step: 0.2,
      contain: false
    });

    let fitRequest = null;

    const fitToFrame = () => {
      const margin = 16;
      if (typeof panzoom.reset !== "function") return; // destroyed after cleanup
      // Reset to natural position/scale so clientWidth reflects actual rendered pixels,
      // not viewBox internal units which can differ wildly from DOM pixels.
      panzoom.reset({ animate: false });
      const tw = target.clientWidth;
      const th = target.clientHeight;
      const fw = frame.clientWidth;
      const fh = frame.clientHeight;
      if (!tw || !th || !fw || !fh) return;
      const scale = Math.max(0.05, Math.min(6,
        Math.min(
          (fw - margin * 2) / tw,
          (fh - margin * 2) / th
        )
      ));
      panzoom.zoom(scale, { animate: false });
      panzoom.pan(
        Math.round((fw - tw * scale) / 2),
        Math.round((fh - th * scale) / 2),
        { animate: false }
      );
      frame.scrollLeft = 0;
      frame.scrollTop = 0;
    };

    const scheduleFit = () => {
      if (fitRequest !== null) return;
      fitRequest = requestAnimationFrame(() => {
        fitRequest = requestAnimationFrame(() => {
          fitRequest = null;
          fitToFrame();
        });
      });
    };

    scheduleFit();

    const wheelHandler = (event) => {
      const rawSrc = frame.querySelector(".diagram-raw-source");
      if (rawSrc && !rawSrc.hidden) return;
      // In fullscreen: all wheel events zoom the diagram.
      // Outside fullscreen: Ctrl+scroll zooms, normal scroll passes through
      // so the document scrolls naturally.
      const isFullscreen = document.fullscreenElement === shell;
      if (!isFullscreen && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      panzoom.zoomWithWheel(event);
    };
    frame.addEventListener("wheel", wheelHandler, { passive: false });

    const controls = document.createElement("div");
    controls.className = "zoom-controls";
    controls.innerHTML = `
      <button type="button" data-zoom="in" aria-label="Zoom in" title="Zoom in">+</button>
      <button type="button" data-zoom="out" aria-label="Zoom out" title="Zoom out">-</button>
      <button type="button" data-zoom="fit" aria-label="Zoom to fit" title="Zoom to fit">Fit</button>
      <button type="button" data-zoom="fullscreen" aria-label="Fullscreen" title="Fullscreen">Fullscreen</button>
      <button type="button" data-zoom="comment" aria-label="Comment on visual region" title="Comment on visual region">Comment</button>
      <button type="button" data-zoom="raw" aria-label="Toggle raw source" title="Toggle raw source">Raw</button>
    `;
    shell.insertBefore(controls, frame);

    const clickHandler = (event) => {
      const action = event.target.closest("button")?.getAttribute("data-zoom");
      if (action === "in") panzoom.zoomIn();
      if (action === "out") panzoom.zoomOut();
      // Fit button: immediate, not debounced
      if (action === "fit") fitToFrame();
      if (action === "fullscreen") {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen();
        } else if (shell.requestFullscreen) {
          shell.requestFullscreen();
        }
      }
      if (action === "raw") {
        const rawSrc = frame.querySelector(".diagram-raw-source");
        if (!rawSrc) return;
        const wasShowingRaw = !rawSrc.hidden;
        rawSrc.hidden = wasShowingRaw;
        target.hidden = !wasShowingRaw;
        event.target.textContent = wasShowingRaw ? "Raw" : "Diagram";
        if (wasShowingRaw) scheduleFit();
        return;
      }
      if (action === "comment") {
        frame.dispatchEvent(
          new CustomEvent("viewer:visual-comment", {
            bubbles: true,
            detail: {
              source: target.currentSrc || target.src || "",
              markup: (() => {
                if (target.tagName.toLowerCase() !== "svg") return "";
                // Clone without panzoom's CSS transform so the static preview
                // renders in natural position/scale, not offset outside the viewBox.
                const clone = target.cloneNode(true);
                clone.removeAttribute("style");
                return clone.outerHTML;
              })(),
              alt: target.getAttribute("alt") || "",
              selection: {
                x: 0,
                y: 0,
                width: target.clientWidth || target.getBoundingClientRect().width,
                height: target.clientHeight || target.getBoundingClientRect().height
              }
            }
          })
        );
      }
    };
    controls.addEventListener("click", clickHandler);

    const fullscreenHandler = () => {
      shell.classList.toggle("is-fullscreen", document.fullscreenElement === shell);
      scheduleFit();
    };
    document.addEventListener("fullscreenchange", fullscreenHandler);

    const resizeObserver =
      typeof ResizeObserver === "function" ? new ResizeObserver(scheduleFit) : null;
    if (resizeObserver) {
      resizeObserver.observe(frame);
      resizeObserver.observe(target);
    } else {
      window.addEventListener("resize", scheduleFit);
    }

    const keyHandler = (event) => {
      if (event.key === "+" || event.key === "=") panzoom.zoomIn();
      if (event.key === "-") panzoom.zoomOut();
      if (event.key === "0") fitToFrame();
      if (event.key === "Escape" && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen();
      }
    };
    shell.tabIndex = shell.tabIndex >= 0 ? shell.tabIndex : 0;
    shell.addEventListener("keydown", keyHandler);

    cleanups.push(() => {
      controls.removeEventListener("click", clickHandler);
      document.removeEventListener("fullscreenchange", fullscreenHandler);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener("resize", scheduleFit);
      }
      if (fitRequest !== null) {
        cancelAnimationFrame(fitRequest);
      }
      shell.removeEventListener("keydown", keyHandler);
      frame.removeEventListener("wheel", wheelHandler);
      controls.remove();
      shell.parentNode?.insertBefore(frame, shell);
      shell.remove();
      panzoom.destroy();
    });
  }

  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
