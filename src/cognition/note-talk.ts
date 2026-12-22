/** Phrases for the owner's notes: save this, open that, undo. Pure. */
export interface CapabilityCall {
  id: string;
  input?: unknown;
}

const CAPTURE = [
  /^(note|idea)\s*[:–—-]\s*(.+)$/i,
  /^(?:please\s+)?(?:take|make|save|add)\s+(?:a|an|this)?\s*(note|idea)(?:\s+(?:that|of|to)\b|\s*[:,–—-])\s*(.+)$/i,
  /^(note)\s+to\s+self\s*[:,–—-]?\s+(.+)$/i,
  /^(?:please\s+)?(?:jot|write)\s+(?:this\s+|that\s+)?down\s*[:,–—-]?\s+(.+)$/i,
  /^(?:please\s+)?remember\s+(?:that\s+|this\s*[:,–—-]\s*)(.+)$/i,
];

/** `raw` is the owner's text as given (its case and punctuation are kept in the note). */
export function noteCall(raw: string): CapabilityCall | null {
  const text = raw.trim();
  for (const re of CAPTURE) {
    const m = re.exec(text);
    if (!m) continue;
    const words = m[m.length - 1]!.trim();
    // "Remember that song?" asks something; it isn't a note.
    if (/^(?:please\s+)?remember\b/i.test(text) && words.endsWith('?')) return null;
    return { id: 'note.capture', input: { text: words, kind: m.length > 2 && m[1]!.toLowerCase() === 'idea' ? 'idea' : 'note' } };
  }
  const p = text.toLowerCase().replace(/[.!]+$/, '');
  if (/^(?:undo(?: that| it| the last note)?|(?:delete|remove) (?:that|the last) note)$/.test(p)) return { id: 'note.undo' };
  if (/^open (?:it|this|that|the note|this note|that note)(?: in obsidian)?$/.test(p)) return { id: 'note.open' };
  const named = /^open (?:my |the )?notes? (?:about|on|for|called|named) (.+?)(?: in obsidian)?$/.exec(p);
  if (named) return { id: 'note.open', input: { query: named[1] } };
  if (/^(?:show (?:me )?(?:the |your )?action log|what (?:have|did) you (?:done|do)(?: today| lately)?\??)$/.test(p)) return { id: 'log.show' };
  if (/^clear (?:the |your )?action log$/.test(p)) return { id: 'log.clear' };
  return null;
}
