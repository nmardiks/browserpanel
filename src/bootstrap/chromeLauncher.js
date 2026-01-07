const cp = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

function isProcessRunning(processHandle) {
  return processHandle && processHandle.exitCode === null;
}

function findChromeExecutable() {
  if (process.platform === "win32") {
    const candidates = [
      process.env.LOCALAPPDATA &&
        path.join(
          process.env.LOCALAPPDATA,
          "Google",
          "Chrome",
          "Application",
          "chrome.exe"
        ),
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
    ].filter(Boolean);

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    return null;
  }

  return "google-chrome";
}

function launchChrome({ port, existingProcess, onStatus }) {
  if (isProcessRunning(existingProcess)) {
    onStatus("Chrome is already running.");
    return existingProcess;
  }

  const chromePath = findChromeExecutable();
  if (!chromePath) {
    onStatus("Chrome executable not found.");
    throw new Error("Chrome not found. Install Chrome or set the path.");
  }

  const userDataDir = path.join(
    os.tmpdir(),
    "vscode-browser-panel-profile"
  );
  fs.mkdirSync(userDataDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank"
  ];

  const chromeProcess = cp.spawn(chromePath, args, {
    detached: true,
    stdio: "ignore",
    shell: process.platform !== "win32"
  });
  chromeProcess.unref();

  onStatus("Launching Chrome with remote debugging...");
  return chromeProcess;
}

module.exports = {
  launchChrome,
  findChromeExecutable,
  isProcessRunning
};
