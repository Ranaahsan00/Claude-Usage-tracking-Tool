'use strict';
// Claude's apps put notes of their own around what a person types (what is open on
// screen, reminders, events). This keeps only the person's words. Used on the laptop
// before the text is saved, and on the dashboard for text saved by older versions.
(function (root) {
  const ATTR = '(?:\\s[^>]*)?';
  // names only Claude's apps use: removed wherever they are
  const OWN = '(?:system-reminder|local-command-[a-z]+|ide_[a-z_]+|command-message|artifact-[a-z-]+|task-notification|side-sessions-event|ci-monitor-event|desktop-app-[a-z-]+|user-prompt-submit-hook|tools-used-before-summary|untrusted-document-[a-z0-9-]+)';
  // other notes of the same kind: only before or after the person's text, so that
  // code somebody pastes into the middle of a question stays
  const LIKE = '(?:[a-z]+[-_])+(?:context|reminder|event|notification)';
  const own = new RegExp(`<(${OWN})${ATTR}(?<!/)>[\\s\\S]*?</\\1>`, 'g');
  const single = new RegExp(`<${OWN}${ATTR}/>`, 'g');
  const head = new RegExp(`^\\s*<(${LIKE})${ATTR}(?<!/)>[\\s\\S]*?</\\1>`);
  const tail = new RegExp(`<(${LIKE})${ATTR}(?<!/)>(?:(?!<\\1[\\s>])[\\s\\S])*</\\1>\\s*$`);
  const cutOff = new RegExp(`^\\s*<(?:${OWN}|${LIKE})${ATTR}>[\\s\\S]*…\\[\\d+ more characters\\]$`);   // a note so long that its end was not saved

  function cleanPrompt(text) {
    let t = String(text || ''), before;
    t = t.replace(own, '').replace(single, '');
    do { before = t; t = t.replace(head, ''); } while (t !== before);
    do { before = t; t = t.replace(tail, ''); } while (t !== before);
    return t.replace(cutOff, '').replace(/<\/?pasted_content[^>]*>/g, '').replace(/\[Image: (?:source|original)[^\]]*\]/g, '')
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  if (typeof module === 'object' && module.exports) module.exports = { cleanPrompt };
  else root.cleanPrompt = cleanPrompt;
})(typeof window === 'object' ? window : globalThis);
