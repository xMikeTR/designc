'use strict';
// Only designc's own top-level page may call main-process handlers. A mockup: frame, a webview or any
// other page that ends up in the window has no business here (security-trust.md, "Page policy and IPC sender").
const { pathToFileURL } = require('url');

function ownIndexUrl(indexPath) { return pathToFileURL(indexPath).href; }

// One spelling per file: Chromium and pathToFileURL may percent-encode a path differently, and Windows drive
// letters and paths are case-insensitive. Without this the real window could be refused on a work laptop.
function key(href, win32) {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.protocol !== 'file:') return null;
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { return null; }
  const k = '//' + u.host + p; // a UNC install keeps its host
  return win32 ? k.toLowerCase() : k;
}

// frame: { url, parent } as Electron's event.senderFrame (null when the frame is gone).
function isOwnSender(frame, indexUrl, win32 = process.platform === 'win32') {
  if (!frame || typeof frame.url !== 'string') return false;
  if (frame.parent) return false; // sub-frames (mockup previews, embedded pages) are never ours
  const k = key(frame.url, win32); // hash and query are not part of the pathname
  return k !== null && k === key(indexUrl, win32);
}

module.exports = { isOwnSender, ownIndexUrl };
