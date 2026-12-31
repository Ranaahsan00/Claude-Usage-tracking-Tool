'use strict';
// API-equivalent USD prices per 1M tokens. Mirrors public.model_prices in
// supabase/schema.sql (the server copy is the one the dashboard uses).
// Longest matching prefix wins.
const PRICES = [
  ['claude-fable-5-2', 'Fable 5.2', 8, 40, 16, 0.2],
  ['claude-fable-5-1', 'Fable 5.1', 10, 50, 20, 0.25],
  ['claude-fable', 'Fable', 10, 50, 20, 1.0],
  ['claude-mythos', 'Mythos', 8, 40, 16, 0.2],
  ['claude-opus-5-6', 'Opus 5.6', 4, 20, 8, 0.2],
  ['claude-opus-5-5', 'Opus 5.5', 4, 20, 8, 0.2],
  ['claude-opus-5', 'Opus 5', 5, 25, 10, 0.5],
  ['claude-opus', 'Opus', 5, 25, 10, 0.5],
  ['claude-sonnet-5-6', 'Sonnet 5.6', 2, 10, 4, 0.1],
  ['claude-sonnet-5-5', 'Sonnet 5.5', 2, 10, 4, 0.1],
  ['claude-sonnet', 'Sonnet', 2, 10, 4, 0.2],
  ['claude-haiku-5-5', 'Haiku 5.5', 0.1, 0.5, 0.2, 0.01],
  ['claude-haiku', 'Haiku', 1, 5, 2, 0.1],
  ['', 'Other', 4, 20, 8, 0.4],
].sort((a, b) => b[0].length - a[0].length);

function priceFor(model) {
  const m = String(model || '');
  return PRICES.find((p) => m.startsWith(p[0]));
}

function costOf(model, u) {
  const p = priceFor(model);
  return ((u.i || 0) * p[2] + (u.o || 0) * p[3] + ((u.cw || 0) - 0.375 * (u.c5 || 0)) * p[4] + (u.cr || 0) * p[5]) / 1e6;
}

function modelLabel(model) {
  const m = String(model || '');
  // claude-opus-5-5 -> Opus 5.5, claude-fable-5-2 -> Fable 5.2
  const mm = m.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (mm) return mm[1][0].toUpperCase() + mm[1].slice(1) + ' ' + mm[2] + (mm[3] ? '.' + mm[3] : '');
  return m || 'unknown';
}

module.exports = { PRICES, priceFor, costOf, modelLabel };
