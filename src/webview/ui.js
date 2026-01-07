const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vscode = require("vscode");

function getWebviewContent(webview, extensionUri) {
  const htmlPath = path.join(extensionUri.fsPath, "src", "webview", "index.html");

  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "src", "webview", "main.js")
  );
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "src", "webview", "styles.css")
  );
  const nonce = crypto.randomBytes(16).toString("base64");

  return html
    .replace(/{{SCRIPT_URI}}/g, String(scriptUri))
    .replace(/{{STYLE_URI}}/g, String(styleUri))
    .replace(/{{NONCE}}/g, nonce)
    .replace(/{{CSP_SOURCE}}/g, webview.cspSource);
}

module.exports = {
  getWebviewContent
};
