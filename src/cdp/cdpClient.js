const http = require("http");
const WebSocket = require("ws");

class CdpClient {
  constructor({ port, onStatus }) {
    this.port = port;
    this.onStatus = onStatus;
    this.ws = null;
    this.targetWebSocketUrl = null;
    this.currentWebSocketUrl = null;
    this.pendingRequests = new Map();
    this.nextMessageId = 1;
    this.onCloseHandlers = new Set();
    this.eventHandlers = new Map();
  }

  async connect(options = {}) {
    if (options.webSocketUrl) {
      this.targetWebSocketUrl = options.webSocketUrl;
    }

    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      (!this.targetWebSocketUrl ||
        this.currentWebSocketUrl === this.targetWebSocketUrl)
    ) {
      return;
    }

    if (this.ws) {
      this.disconnect();
    }

    const target = this.targetWebSocketUrl
      ? { webSocketDebuggerUrl: this.targetWebSocketUrl }
      : await this.waitForTarget();
    this.currentWebSocketUrl = target.webSocketDebuggerUrl;
    this.ws = new WebSocket(target.webSocketDebuggerUrl);

    this.ws.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (!message.id && message.method) {
        const handlers = this.eventHandlers.get(message.method);
        if (handlers) {
          for (const handler of handlers) {
            handler(message.params);
          }
        }
        return;
      }
      if (message.id && this.pendingRequests.has(message.id)) {
        const { resolve, reject } = this.pendingRequests.get(message.id);
        this.pendingRequests.delete(message.id);
        if (message.error) {
          reject(new Error(message.error.message || "CDP error"));
        } else {
          resolve(message.result);
        }
      }
    });

    this.ws.on("close", () => {
      for (const handler of this.onCloseHandlers) {
        handler();
      }
      if (this.onStatus) {
        this.onStatus("Chrome connection closed.");
      }
    });

    await new Promise((resolve, reject) => {
      this.ws.on("open", resolve);
      this.ws.on("error", reject);
    });
  }

  onClose(handler) {
    this.onCloseHandlers.add(handler);
  }

  onEvent(method, handler) {
    if (!this.eventHandlers.has(method)) {
      this.eventHandlers.set(method, new Set());
    }
    this.eventHandlers.get(method).add(handler);
    return () => {
      const handlers = this.eventHandlers.get(method);
      if (handlers) {
        handlers.delete(handler);
      }
    };
  }

  getCurrentWebSocketUrl() {
    return this.currentWebSocketUrl;
  }

  setTargetWebSocketUrl(webSocketUrl) {
    this.targetWebSocketUrl = webSocketUrl;
  }

  async sendCommand(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("Chrome is not connected.");
    }

    const id = this.nextMessageId++;
    const payload = { id, method, params };

    return new Promise((resolve, reject) => {
      this.pendingRequests.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async waitForTarget() {
    const maxAttempts = 20;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const targets = await getJson(
          `http://localhost:${this.port}/json/list`
        );
        if (Array.isArray(targets)) {
          const pageTarget =
            targets.find((t) => t.type === "page") || targets[0];
          if (pageTarget && pageTarget.webSocketDebuggerUrl) {
            return pageTarget;
          }
        }

        const created = await getJson(
          `http://localhost:${this.port}/json/new?about:blank`,
          "PUT"
        );
        if (created && created.webSocketDebuggerUrl) {
          return created;
        }
      } catch {
        // retry while Chrome boots
      }
      await delay(500);
    }

    throw new Error("Chrome debugging endpoint not reachable.");
  }

  dispose() {
    this.disconnect();
    this.eventHandlers.clear();
  }

  disconnect() {
    if (!this.ws) {
      return;
    }

    try {
      this.ws.removeAllListeners();
      this.ws.close();
    } catch {
      // ignore
    }

    this.ws = null;
    this.currentWebSocketUrl = null;
    this.pendingRequests.clear();
  }
}

function getJson(url, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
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
    });
    req.on("error", reject);
    req.end();
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  CdpClient
};
