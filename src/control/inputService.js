class InputService {
  constructor({ cdpClient, viewportProvider, onStatus }) {
    this.cdpClient = cdpClient;
    this.viewportProvider = viewportProvider;
    this.onStatus = onStatus;
  }

  async handleInputMessage(message) {
    const { kind, payload } = message;
    if (!kind || !payload) {
      return;
    }

    const viewport = this.viewportProvider();
    if (!viewport) {
      this.onStatus("Input ignored: viewport not ready.");
      return;
    }

    if (kind === "mouse" || kind === "wheel") {
      const x = clamp(payload.xRatio, 0, 1) * viewport.width;
      const y = clamp(payload.yRatio, 0, 1) * viewport.height;
      const params = {
        type: payload.type,
        x,
        y,
        modifiers: payload.modifiers || 0
      };

      if (payload.button) {
        params.button = payload.button;
      }
      if (typeof payload.buttons === "number") {
        params.buttons = payload.buttons;
      }
      if (typeof payload.clickCount === "number") {
        params.clickCount = payload.clickCount;
      }
      if (kind === "wheel") {
        params.deltaX = payload.deltaX || 0;
        params.deltaY = payload.deltaY || 0;
      }

      await this.cdpClient.sendCommand("Input.dispatchMouseEvent", params);
      return;
    }

    if (kind === "key") {
      const params = {
        type: payload.type,
        modifiers: payload.modifiers || 0
      };

      if (payload.text) {
        params.text = payload.text;
        params.unmodifiedText = payload.text;
      }
      if (payload.key) {
        params.key = payload.key;
      }
      if (payload.code) {
        params.code = payload.code;
      }
      if (typeof payload.windowsVirtualKeyCode === "number") {
        params.windowsVirtualKeyCode = payload.windowsVirtualKeyCode;
        params.nativeVirtualKeyCode = payload.windowsVirtualKeyCode;
      }

      await this.cdpClient.sendCommand("Input.dispatchKeyEvent", params);
    }
  }
}

function clamp(value, min, max) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

module.exports = {
  InputService
};
