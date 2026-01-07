# Browser Capture Panel

Remote-control a Chrome tab from VS Code using a live capture panel. The extension launches Chrome (if needed), connects via the DevTools protocol, and streams screenshots into a webview. Mouse/keyboard input, navigation, and tab switching are supported.

## Features

- Live capture of the current Chrome tab
- Back/Forward/Refresh controls and URL bar
- Tab picker with favicons and a "new tab" option
- Click, drag, scroll, and keyboard input forwarding
- Automatic connection and Chrome launch on open

## Run (Dev)

1. Open this folder in VS Code.
2. Run `npm install`.
3. Press `F5` to launch an Extension Development Host.
4. Run `Browser Capture Panel` from the Command Palette.

## Usage

- Resize the panel to resize the connected Chrome window.
- Use the URL bar to navigate.
- Open the tab picker to switch or create tabs.

## Notes

- Chrome must be installed locally.
- Remote debugging uses port `9222`.
