const vscode = acquireVsCodeApi();
const frameEl = document.getElementById("frame");
const viewerEl = document.getElementById("viewer");
const backBtn = document.getElementById("backBtn");
const forwardBtn = document.getElementById("forwardBtn");
const refreshBtn = document.getElementById("refreshBtn");
const tabToggle = document.getElementById("tabToggle");
const tabIcon = document.getElementById("tabIcon");
const tabMenu = document.getElementById("tabMenu");
const urlInput = document.getElementById("urlInput");
let controlEnabled = false;
let lastPointer = { xRatio: 0.5, yRatio: 0.5 };
let pointerDown = false;
let activeButton = "left";
let tabs = [];
let resizeTimer = null;
let pendingViewport = null;

const resizeObserver = new ResizeObserver(() => {
  scheduleViewportPost();
});

resizeObserver.observe(viewerEl);
window.addEventListener("resize", () => {
  scheduleViewportPost();
});

backBtn.addEventListener("click", () => {
  vscode.postMessage({ type: "navigateBack" });
});

forwardBtn.addEventListener("click", () => {
  vscode.postMessage({ type: "navigateForward" });
});

refreshBtn.addEventListener("click", () => {
  vscode.postMessage({ type: "navigateRefresh" });
});

tabToggle.addEventListener("click", (event) => {
  event.preventDefault();
  tabMenu.classList.toggle("hidden");
  if (!tabMenu.classList.contains("hidden")) {
    vscode.postMessage({ type: "requestTargets" });
  }
});

document.addEventListener("click", (event) => {
  if (!tabToggle.contains(event.target) && !tabMenu.contains(event.target)) {
    tabMenu.classList.add("hidden");
  }
});

urlInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") {
    return;
  }
  const url = urlInput.value.trim();
  if (!url) {
    return;
  }
  vscode.postMessage({ type: "navigate", url });
});

viewerEl.addEventListener("contextmenu", (event) => {
  if (controlEnabled) {
    event.preventDefault();
  }
});

viewerEl.addEventListener("pointerdown", (event) => {
  if (!controlEnabled) {
    return;
  }
  const point = getNormalizedPoint(event);
  if (!point) {
    return;
  }
  lastPointer = point;
  viewerEl.setPointerCapture(event.pointerId);
  viewerEl.focus();
  event.preventDefault();
  pointerDown = true;
  activeButton = mapButton(event.button);
  sendMouse("mousePressed", event, point, 1, activeButton, 1);
});

viewerEl.addEventListener("pointermove", (event) => {
  if (!controlEnabled) {
    return;
  }
  const point = getNormalizedPoint(event);
  if (!point) {
    return;
  }
  lastPointer = point;
  const buttons = pointerDown ? 1 : (typeof event.buttons === "number" ? event.buttons : 0);
  sendMouse("mouseMoved", event, point, 0, activeButton, buttons);
});

viewerEl.addEventListener("pointerup", (event) => {
  if (!controlEnabled) {
    return;
  }
  const point = getNormalizedPoint(event);
  if (!point) {
    return;
  }
  lastPointer = point;
  sendMouse("mouseReleased", event, point, 1, activeButton, 0);
  pointerDown = false;
  viewerEl.releasePointerCapture(event.pointerId);
});

viewerEl.addEventListener("dragstart", (event) => {
  if (controlEnabled) {
    event.preventDefault();
  }
});

viewerEl.addEventListener("wheel", (event) => {
  if (!controlEnabled) {
    return;
  }
  const point = getNormalizedPoint(event) || lastPointer;
  if (!point) {
    return;
  }
  event.preventDefault();
  vscode.postMessage({
    type: "input",
    kind: "wheel",
    payload: {
      type: "mouseWheel",
      xRatio: point.xRatio,
      yRatio: point.yRatio,
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      modifiers: getModifiers(event)
    }
  });
}, { passive: false });

viewerEl.addEventListener("keydown", (event) => {
  if (!controlEnabled) {
    return;
  }
  vscode.postMessage({
    type: "input",
    kind: "key",
    payload: {
      type: "keyDown",
      key: event.key,
      code: event.code,
      text: event.key && event.key.length === 1 ? event.key : "",
      windowsVirtualKeyCode: event.keyCode,
      modifiers: getModifiers(event)
    }
  });
});

viewerEl.addEventListener("keyup", (event) => {
  if (!controlEnabled) {
    return;
  }
  vscode.postMessage({
    type: "input",
    kind: "key",
    payload: {
      type: "keyUp",
      key: event.key,
      code: event.code,
      windowsVirtualKeyCode: event.keyCode,
      modifiers: getModifiers(event)
    }
  });
});

window.addEventListener("message", (event) => {
  const message = event.data;
  if (message.type === "frame") {
    frameEl.src = "data:image/png;base64," + message.data;
  }
  if (message.type === "controlReady") {
    controlEnabled = true;
    viewerEl.classList.add("control-enabled");
    viewerEl.focus();
    backBtn.disabled = false;
    forwardBtn.disabled = false;
    refreshBtn.disabled = false;
  }
  if (message.type === "targets") {
    tabs = message.tabs || [];
    renderTabMenu();
  }
  if (message.type === "url") {
    urlInput.value = message.url;
  }
});

function renderTabMenu() {
  tabMenu.innerHTML = "";
  const selected = tabs.find((tab) => tab.selected) || tabs[0];
  if (selected) {
    setTabIcon(selected.faviconUrl);
  }

  const newOption = document.createElement("button");
  newOption.type = "button";
  newOption.className = "tab-option";
  const newLabel = document.createElement("span");
  newLabel.textContent = "<< new >>";
  newOption.appendChild(newLabel);
  newOption.addEventListener("click", () => {
    tabMenu.classList.add("hidden");
    vscode.postMessage({ type: "newTab" });
  });
  tabMenu.appendChild(newOption);

  tabs.forEach((tab) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "tab-option";

    const icon = document.createElement("img");
    icon.alt = "";
    icon.src = tab.faviconUrl || "";
    icon.onerror = () => {
      icon.src =
        "data:image/svg+xml;utf8," +
        encodeURIComponent(
          "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'>" +
            "<rect width='16' height='16' rx='3' ry='3' fill='%23cfc7ba'/>" +
            "<path d='M4 6h8M4 10h6' stroke='%23524f48' stroke-width='1.4' stroke-linecap='round'/>" +
          "</svg>"
        );
    };

    const label = document.createElement("span");
    label.textContent = tab.title;

    option.appendChild(icon);
    option.appendChild(label);

    option.addEventListener("click", () => {
      tabMenu.classList.add("hidden");
      vscode.postMessage({
        type: "selectTarget",
        webSocketUrl: tab.webSocketUrl,
        targetId: tab.id
      });
    });

    tabMenu.appendChild(option);
  });
}

vscode.postMessage({ type: "requestTargets" });
scheduleViewportPost();

function setTabIcon(url) {
  if (!url) {
    tabIcon.src =
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'>" +
          "<rect width='16' height='16' rx='3' ry='3' fill='%23cfc7ba'/>" +
          "<path d='M4 6h8M4 10h6' stroke='%23524f48' stroke-width='1.4' stroke-linecap='round'/>" +
        "</svg>"
      );
    return;
  }
  tabIcon.src = url;
  tabIcon.onerror = () => {
    tabIcon.src =
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        "<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16'>" +
          "<rect width='16' height='16' rx='3' ry='3' fill='%23cfc7ba'/>" +
          "<path d='M4 6h8M4 10h6' stroke='%23524f48' stroke-width='1.4' stroke-linecap='round'/>" +
        "</svg>"
      );
  };
}

function scheduleViewportPost() {
  const rect = viewerEl.getBoundingClientRect();
  pendingViewport = {
    width: Math.max(1, Math.floor(rect.width)),
    height: Math.max(1, Math.floor(rect.height)),
    dpr: window.devicePixelRatio || 1
  };
  if (resizeTimer) {
    return;
  }
  resizeTimer = setTimeout(() => {
    const payload = pendingViewport;
    pendingViewport = null;
    resizeTimer = null;
    if (!payload) {
      return;
    }
    vscode.postMessage({
      type: "viewport",
      width: payload.width,
      height: payload.height,
      dpr: payload.dpr
    });
  }, 80);
}

function getNormalizedPoint(event) {
  const rect = frameEl.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return null;
  }
  const x = (event.clientX - rect.left) / rect.width;
  const y = (event.clientY - rect.top) / rect.height;
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return null;
  }
  return { xRatio: x, yRatio: y };
}

function sendMouse(type, event, point, clickCount, buttonOverride, buttonsOverride) {
  const button = buttonOverride || mapButton(event.button);
  const buttons =
    typeof buttonsOverride === "number"
      ? buttonsOverride
      : (typeof event.buttons === "number" ? event.buttons : 0);
  vscode.postMessage({
    type: "input",
    kind: "mouse",
    payload: {
      type,
      xRatio: point.xRatio,
      yRatio: point.yRatio,
      button,
      buttons,
      clickCount: clickCount || 0,
      modifiers: getModifiers(event)
    }
  });
}

function mapButton(button) {
  switch (button) {
    case 0:
      return "left";
    case 1:
      return "middle";
    case 2:
      return "right";
    case 3:
      return "back";
    case 4:
      return "forward";
    default:
      return "none";
  }
}

function getModifiers(event) {
  let modifiers = 0;
  if (event.altKey) modifiers |= 1;
  if (event.ctrlKey) modifiers |= 2;
  if (event.metaKey) modifiers |= 4;
  if (event.shiftKey) modifiers |= 8;
  return modifiers;
}
