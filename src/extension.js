const vscode = require("vscode");
const http = require("http");
const { launchChrome, isProcessRunning } = require("./bootstrap/chromeLauncher");
const { CdpClient } = require("./cdp/cdpClient");
const { CaptureService } = require("./capture/captureService");
const { InputService } = require("./control/inputService");
const { getWebviewContent } = require("./webview/ui");
const {
  REMOTE_DEBUG_PORT,
  CAPTURE_INTERVAL_MS,
  VIEWPORT_REFRESH_MS
} = require("./shared/constants");

let chromeProcess = null;

function activate(context) {
  const disposable = vscode.commands.registerCommand(
    "browserPanel.open",
    () => {
      const panel = vscode.window.createWebviewPanel(
        "helloWorldPanel",
        "Browser Capture",
        vscode.ViewColumn.One,
        {
          enableScripts: true,
          localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "src", "webview")]
        }
      );
      let panelDisposed = false;

      panel.webview.html = getWebviewContent(panel.webview, context.extensionUri);

      const cdpClient = new CdpClient({
        port: REMOTE_DEBUG_PORT,
        onStatus: (text) => postStatus(panel, text, () => panelDisposed)
      });

      const captureService = new CaptureService({
        cdpClient,
        captureIntervalMs: CAPTURE_INTERVAL_MS,
        viewportRefreshMs: VIEWPORT_REFRESH_MS,
        onFrame: (data) => panel.webview.postMessage({ type: "frame", data }),
        onStatus: (text) => postStatus(panel, text, () => panelDisposed)
      });

      const inputService = new InputService({
        cdpClient,
        viewportProvider: () => captureService.getViewportSize(),
        onStatus: (text) => postStatus(panel, text, () => panelDisposed)
      });
      let lastViewport = { width: 0, height: 0 };

      const disposeFrameNavigated = cdpClient.onEvent(
        "Page.frameNavigated",
        (params) => {
          if (!params || !params.frame || !params.frame.url) {
            return;
          }
          if (!params.frame.parentId) {
            panel.webview.postMessage({ type: "url", url: params.frame.url });
            postTargets(panel, cdpClient).catch(() => {});
          }
        }
      );

      cdpClient.onClose(() => {
        captureService.stop();
      });

      panel.webview.onDidReceiveMessage(async (message) => {
        if (!message || !message.type) {
          return;
        }

        if (message.type === "input") {
          try {
            await inputService.handleInputMessage(message);
          } catch (error) {
            postStatus(panel, `Input failed: ${error.message}`);
          }
          return;
        }

        if (message.type === "navigate") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await navigateToUrl(cdpClient, message.url);
          } catch (error) {
            postStatus(panel, `Navigation failed: ${error.message}`);
          }
          return;
        }

        if (message.type === "navigateBack") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await navigateHistory(cdpClient, -1);
          } catch (error) {
            postStatus(panel, `Navigation failed: ${error.message}`);
          }
          return;
        }

        if (message.type === "navigateForward") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await navigateHistory(cdpClient, 1);
          } catch (error) {
            postStatus(panel, `Navigation failed: ${error.message}`);
          }
          return;
        }

        if (message.type === "navigateRefresh") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await cdpClient.sendCommand("Page.reload");
          } catch (error) {
            postStatus(panel, `Navigation failed: ${error.message}`);
          }
          return;
        }

        if (message.type === "requestTargets") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await postTargets(panel, cdpClient);
          } catch (error) {
            postStatus(panel, `Failed to load tabs: ${error.message}`);
          }
          return;
        }

        if (message.type === "viewport") {
          try {
            const width = Number.isFinite(message.width) ? Math.max(1, message.width) : 1;
            const height = Number.isFinite(message.height) ? Math.max(1, message.height) : 1;
            if (
              width === lastViewport.width &&
              height === lastViewport.height
            ) {
              return;
            }
            lastViewport = { width, height };
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            await updateViewportSize(cdpClient, width, height);
          } catch (error) {
            postStatus(panel, `Failed to resize: ${error.message}`);
          }
          return;
        }

        if (message.type === "selectTarget") {
          try {
            captureService.stop();
            if (message.targetId) {
              await activateTarget(message.targetId);
            }
            await cdpClient.connect({ webSocketUrl: message.webSocketUrl });
            await cdpClient.sendCommand("Page.bringToFront");
            await captureService.start();
            panel.webview.postMessage({ type: "controlReady" });
            await postTargets(panel, cdpClient);
            await postCurrentUrl(panel, cdpClient);
          } catch (error) {
            postStatus(panel, `Failed to switch tab: ${error.message}`);
          }
          return;
        }

        if (message.type === "newTab") {
          try {
            await ensureChromeAndCapture(panel, captureService, cdpClient);
            const newTarget = await createNewTarget();
            const resolvedTarget = await resolveTarget(newTarget);
            if (resolvedTarget && resolvedTarget.id) {
              await activateTarget(resolvedTarget.id);
            }
            if (resolvedTarget && resolvedTarget.webSocketDebuggerUrl) {
              await cdpClient.connect({
                webSocketUrl: resolvedTarget.webSocketDebuggerUrl
              });
            }
            await cdpClient.sendCommand("Page.bringToFront");
            await captureService.start();
            panel.webview.postMessage({ type: "controlReady" });
            await postTargets(panel, cdpClient);
            await postCurrentUrl(panel, cdpClient);
          } catch (error) {
            postStatus(panel, `Failed to open tab: ${error.message}`);
          }
          return;
        }
      });

      panel.onDidDispose(() => {
        panelDisposed = true;
        disposeFrameNavigated();
        captureService.stop();
        cdpClient.dispose();
      });

      ensureChromeAndCapture(panel, captureService, cdpClient).catch((error) => {
        postStatus(panel, `Failed to connect: ${error.message}`, () => panelDisposed);
      });
    }
  );

  context.subscriptions.push(disposable);
}

function deactivate() {
  if (isProcessRunning(chromeProcess)) {
    chromeProcess = null;
  }
}

function postStatus(panel, text, isDisposed = () => false) {
  if (isDisposed()) {
    return;
  }
  try {
    panel.webview.postMessage({ type: "status", text });
  } catch {
    // ignore disposed webview errors
  }
}

async function ensureChromeAndCapture(panel, captureService, cdpClient) {
  const isAvailable = await isDebugPortAvailable(REMOTE_DEBUG_PORT);
  if (!isAvailable) {
    chromeProcess = launchChrome({
      port: REMOTE_DEBUG_PORT,
      existingProcess: chromeProcess,
      onStatus: (text) => postStatus(panel, text)
    });
  }

  await captureService.start();
  panel.webview.postMessage({ type: "controlReady" });
  await postCurrentUrl(panel, cdpClient);
  await postTargets(panel, cdpClient);
}

async function navigateToUrl(cdpClient, url) {
  let targetUrl = url.trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }
  await cdpClient.connect();
  await cdpClient.sendCommand("Page.navigate", { url: targetUrl });
}

async function navigateHistory(cdpClient, offset) {
  await cdpClient.connect();
  const history = await cdpClient.sendCommand("Page.getNavigationHistory");
  const entries = history.entries || [];
  const targetIndex = history.currentIndex + offset;
  if (targetIndex < 0 || targetIndex >= entries.length) {
    return;
  }
  await cdpClient.sendCommand("Page.navigateToHistoryEntry", {
    entryId: entries[targetIndex].id
  });
}

async function updateViewportSize(cdpClient, width, height) {
  const safeWidth = Number.isFinite(width) ? Math.max(1, width) : 1;
  const safeHeight = Number.isFinite(height) ? Math.max(1, height) : 1;
  await cdpClient.connect();
  await resizeChromeWindow(cdpClient, safeWidth, safeHeight);
}

async function resizeChromeWindow(cdpClient, viewportWidth, viewportHeight) {
  try {
    const windowInfo = await cdpClient.sendCommand("Browser.getWindowForTarget");
    if (!windowInfo || !windowInfo.bounds) {
      return;
    }
    const metrics = await cdpClient.sendCommand("Page.getLayoutMetrics");
    const layout = metrics && metrics.layoutViewport;
    if (!layout) {
      return;
    }
    const widthInset = Math.max(0, windowInfo.bounds.width - layout.clientWidth);
    const heightInset = Math.max(0, windowInfo.bounds.height - layout.clientHeight);
    await cdpClient.sendCommand("Browser.setWindowBounds", {
      windowId: windowInfo.windowId,
      bounds: {
        width: Math.max(1, Math.floor(viewportWidth + widthInset)),
        height: Math.max(1, Math.floor(viewportHeight + heightInset))
      }
    });
  } catch {
    // ignore resize failures
  }
}

async function postCurrentUrl(panel, cdpClient) {
  try {
    await cdpClient.connect();
    const history = await cdpClient.sendCommand("Page.getNavigationHistory");
    if (history && Array.isArray(history.entries)) {
      const entry = history.entries[history.currentIndex];
      if (entry && entry.url) {
        panel.webview.postMessage({ type: "url", url: entry.url });
      }
    }
  } catch {
    // ignore
  }
}

async function postTargets(panel, cdpClient) {
  try {
    const targets = await fetchTargets();
    const currentWebSocketUrl = cdpClient.getCurrentWebSocketUrl();
    const tabs = targets
      .filter((target) => target.type === "page")
      .map((target) => ({
        id: target.id,
        title: target.title || target.url || "New Tab",
        url: target.url,
        faviconUrl: target.faviconUrl,
        webSocketUrl: target.webSocketDebuggerUrl,
        selected: target.webSocketDebuggerUrl === currentWebSocketUrl
      }));
    panel.webview.postMessage({ type: "targets", tabs });
    updatePanelTitle(panel, tabs);
  } catch (error) {
    postStatus(panel, `Failed to load tabs: ${error.message}`);
  }
}

function fetchTargets() {
  return new Promise((resolve, reject) => {
    http
      .get(`http://localhost:${REMOTE_DEBUG_PORT}/json/list`, (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        });
      })
      .on("error", reject);
  });
}

function activateTarget(targetId) {
  return new Promise((resolve, reject) => {
    http
      .get(
        `http://localhost:${REMOTE_DEBUG_PORT}/json/activate/${targetId}`,
        (res) => {
          res.resume();
          resolve(res.statusCode === 200 || res.statusCode === 204);
        }
      )
      .on("error", reject);
  });
}

function createNewTarget() {
  return new Promise((resolve, reject) => {
    http
      .request(
        `http://localhost:${REMOTE_DEBUG_PORT}/json/new?about:blank`,
        { method: "PUT" },
        (res) => {
          let data = "";
          res.on("data", (chunk) => {
            data += chunk;
          });
          res.on("end", () => {
            try {
              resolve(JSON.parse(data));
            } catch (error) {
              reject(error);
            }
          });
        }
      )
      .on("error", reject)
      .end();
  });
}

async function resolveTarget(newTarget) {
  if (newTarget && newTarget.webSocketDebuggerUrl) {
    return newTarget;
  }
  const targets = await fetchTargets();
  if (!targets || !Array.isArray(targets)) {
    return newTarget;
  }
  if (newTarget && newTarget.id) {
    const match = targets.find((target) => target.id === newTarget.id);
    if (match) {
      return match;
    }
  }
  return targets.find((target) => target.type === "page") || newTarget;
}

function updatePanelTitle(panel, tabs) {
  const selected = tabs.find((tab) => tab.selected) || tabs[0];
  if (!selected) {
    panel.title = "Browser Capture Panel";
    return;
  }
  const shortTitle = truncateTitle(selected.title || "", 20);
  panel.title = shortTitle || "Browser Capture";
}

function truncateTitle(text, maxLength) {
  if (!text) {
    return "";
  }
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return trimmed.slice(0, maxLength);
}

function isDebugPortAvailable(port) {
  return new Promise((resolve) => {
    const req = http.request(
      `http://localhost:${port}/json/version`,
      { method: "GET", timeout: 500 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
    req.end();
  });
}

module.exports = {
  activate,
  deactivate
};
