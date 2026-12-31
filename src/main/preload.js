'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a).then((r) => {
  if (!r.ok) throw new Error(r.error);
  return r.data;
});

contextBridge.exposeInMainWorld('api', {
  state: () => call('state'),
  applySetupCode: (code) => call('apply-setup-code', code),
  adminSignIn: (p) => call('admin-sign-in', p),
  adminSignOut: () => call('admin-sign-out'),
  overview: (p) => call('overview', p),
  prompts: (p) => call('prompts', p),
  setSetting: (key, value) => call('set-setting', { key, value }),
  checkUpdate: () => call('check-update'),
  installUpdate: () => call('install-update'),
  sessionDetail: (id, tz) => call('session-detail', { id, tz }),
  createDevice: (name) => call('create-device', name),
  rotateDevice: (id) => call('rotate-device', id),
  updateDevice: (p) => call('update-device', p),
  deleteDevice: (id) => call('delete-device', id),
  deleteAccount: (uuid) => call('delete-account', uuid),
  trackThisComputer: (name) => call('track-this-computer', name),
  forgetDevice: () => call('forget-device'),
  syncNow: () => call('sync-now'),
  setOauthLimits: (on) => call('set-oauth-limits', on),
  setAutoStart: (on) => call('set-auto-start', on),
  copy: (t) => call('copy', t),
  quit: () => call('quit'),
  onAgentStatus: (cb) => ipcRenderer.on('agent-status', (_e, s) => cb(s)),
  onStateChanged: (cb) => ipcRenderer.on('state-changed', () => cb()),
  setTeamCode: (c) => call('set-team-code', c),
  requestJoin: (name) => call('request-join', name),
  cancelJoin: () => call('cancel-join'),
  checkJoin: () => call('check-join'),
  requests: () => call('requests'),
  decideRequest: (p) => call('decide-request', p),
  setJoinOpen: (on) => call('set-join-open', on),
  teamCode: () => call('team-code'),
});
