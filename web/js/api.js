// Talking to the game server: client configuration and the Top 10.

export async function getConfig() {
  try {
    const r = await fetch('/api/config', { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch {
    // opened from a plain static server: run with defaults
    return { title: 'Cat Conflict', version: 'dev', defaultDifficulty: 'normal', demoIdle: 45, unlockAllLevels: false, musicVolume: 70, sfxVolume: 80, defaultTheme: 'classic', exitUrl: '', allowScores: false, motd: '' };
  }
}

export async function getScores(difficulty = 'all', limit = 10) {
  const r = await fetch(`/api/scores?difficulty=${encodeURIComponent(difficulty)}&limit=${limit}`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('scores ' + r.status);
  const j = await r.json();
  return j.entries || [];
}

/**
 * Submit a finished run. The body is a JSON string with a top-level
 * "score", which is what the arcade launcher's bridge reads to show its
 * round-over panel.
 */
export async function submitScore(entry) {
  const r = await fetch('/api/scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(entry),
  });
  let j = {};
  try { j = await r.json(); } catch { /* ignore */ }
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
