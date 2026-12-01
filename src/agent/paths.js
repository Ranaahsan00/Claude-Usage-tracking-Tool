'use strict';
// Where Claude Code and the Claude desktop app keep their local data.
const fs = require('fs');
const os = require('os');
const path = require('path');

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function claudeHome() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function claudeJsonPath() {
  if (process.env.CLAUDE_CONFIG_DIR) return path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
  return path.join(os.homedir(), '.claude.json');
}

function credentialsPath() {
  return path.join(claudeHome(), '.credentials.json');
}

function projectsDir() {
  return path.join(claudeHome(), 'projects');
}

function listDirs(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(p, d.name));
  } catch { return []; }
}

// Desktop app data roots. Several install types exist (MSIX, Squirrel, mac, linux).
function desktopRoots() {
  const home = os.homedir();
  const c = [];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    c.push(...listDirs(path.join(local, 'Claude-Data')));
    c.push(path.join(roaming, 'Claude'));
    for (const pkg of listDirs(path.join(local, 'Packages'))) {
      if (/^Claude_/i.test(path.basename(pkg))) c.push(path.join(pkg, 'LocalCache', 'Roaming', 'Claude'));
    }
  } else if (process.platform === 'darwin') {
    c.push(path.join(home, 'Library', 'Application Support', 'Claude'));
  } else {
    c.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude'));
  }
  return [...new Set(c)].filter((r) =>
    exists(path.join(r, 'claude-code-sessions')) || exists(path.join(r, 'plan-usage-history.json')));
}

module.exports = { claudeHome, claudeJsonPath, credentialsPath, projectsDir, desktopRoots, exists };
