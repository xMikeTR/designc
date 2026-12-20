'use strict';
// Only designc's own top-level page may call main-process handlers. A mockup: frame, a webview or any
// other page that ends up in the window has no business here (security-trust.md, "Page policy and IPC sender").
const { pathToFileURL } = require('url');

function ownIndexUrl(indexPath) { return pathToFileURL(indexPath).href; }

// frame: { url, parent } as Electron's event.senderFrame (null when the frame is gone).
function isOwnSender(frame, indexUrl) {
  if (!frame || typeof frame.url !== 'string') return false;
  if (frame.parent) return false; // sub-frames (mockup previews, embedded pages) are never ours
  let u;
  try { u = new URL(frame.url); } catch { return false; }
  u.hash = ''; u.search = '';
  return u.href === indexUrl;
}

module.exports = { isOwnSender, ownIndexUrl };
