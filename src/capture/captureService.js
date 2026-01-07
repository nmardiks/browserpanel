class CaptureService {
  constructor({ cdpClient, captureIntervalMs, viewportRefreshMs, onFrame, onStatus }) {
    this.cdpClient = cdpClient;
    this.captureIntervalMs = captureIntervalMs;
    this.viewportRefreshMs = viewportRefreshMs;
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.captureInterval = null;
    this.captureInFlight = false;
    this.viewportSize = null;
    this.lastViewportUpdate = 0;
    this.reconnectInFlight = false;
    this.lastReconnectAt = 0;
  }

  async start() {
    if (this.captureInterval) {
      return;
    }

    await this.cdpClient.connect();
    await this.cdpClient.sendCommand("Page.enable");
    await this.updateViewport(true);
    this.captureInterval = setInterval(() => {
      this.captureFrame();
    }, this.captureIntervalMs);
  }

  stop() {
    if (this.captureInterval) {
      clearInterval(this.captureInterval);
      this.captureInterval = null;
    }
    this.captureInFlight = false;
  }

  getViewportSize() {
    return this.viewportSize;
  }

  async updateViewport(force) {
    const now = Date.now();
    if (!force && now - this.lastViewportUpdate < this.viewportRefreshMs) {
      return;
    }

    const evalResult = await this.cdpClient.sendCommand("Runtime.evaluate", {
      expression: "({ width: window.innerWidth, height: window.innerHeight })",
      returnByValue: true
    });
    if (evalResult && evalResult.result && evalResult.result.value) {
      const { width, height } = evalResult.result.value;
      if (typeof width === "number" && typeof height === "number") {
        this.viewportSize = { width, height };
        this.lastViewportUpdate = now;
        return;
      }
    }

    const result = await this.cdpClient.sendCommand("Page.getLayoutMetrics");
    if (result && result.layoutViewport) {
      this.viewportSize = {
        width: result.layoutViewport.clientWidth,
        height: result.layoutViewport.clientHeight
      };
      this.lastViewportUpdate = now;
    }
  }

  async captureFrame() {
    if (this.captureInFlight) {
      return;
    }

    this.captureInFlight = true;
    try {
      await this.updateViewport(false);
      const result = await this.cdpClient.sendCommand("Page.captureScreenshot", {
        format: "png"
      });
      this.onFrame(result.data);
    } catch (error) {
      this.onStatus(`Capture failed: ${error.message}`);
      await this.tryReconnect(error);
    } finally {
      this.captureInFlight = false;
    }
  }

  async tryReconnect(error) {
    if (this.reconnectInFlight) {
      return;
    }
    const message = error && error.message ? error.message : "";
    const shouldReconnect =
      message.includes("not connected") ||
      message.includes("WebSocket") ||
      message.includes("socket") ||
      message.includes("closed");
    if (!shouldReconnect) {
      return;
    }

    const now = Date.now();
    if (now - this.lastReconnectAt < 2000) {
      return;
    }

    this.reconnectInFlight = true;
    this.lastReconnectAt = now;
    this.stop();
    try {
      await this.start();
    } catch {
      // ignore; next tick will retry
    } finally {
      this.reconnectInFlight = false;
    }
  }
}

module.exports = {
  CaptureService
};
