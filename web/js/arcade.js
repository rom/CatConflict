// Integration with the Arcade launcher (github.com/rom/arcadelauncher).
//
// Inside the arcade the game runs in an <iframe> on its own origin and the
// launcher injects its bridge script (hold Esc to leave, key remapping,
// boss key, score detection). The game only needs to know that it is
// framed, offer "Back to the arcade", and ask the launcher to close it with
// the same message the bridge itself sends.

export const framed = (() => {
  try { return window.self !== window.top; } catch { return true; }
})();

/** True when the arcade's bridge script was injected into the page. */
export function hasBridge() {
  return !!document.querySelector('script[src*="__arcade/bridge.js"]');
}

/** Leave the game: back to the launcher, or to exitUrl when standalone. */
export function exitGame(exitUrl) {
  if (framed) {
    try {
      window.parent.postMessage({ source: 'arcade-bridge', type: 'exit', reason: 'menu' }, '*');
      return true;
    } catch { /* fall through */ }
  }
  if (exitUrl) {
    window.location.href = exitUrl;
    return true;
  }
  return false;
}

export function canExit(exitUrl) {
  return framed || !!exitUrl;
}
