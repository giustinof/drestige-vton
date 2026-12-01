/**
 * Utility condivise per formattare e integrare Vestibilità, Composizione e Made in
 * nella descrizione prodotto, esattamente sotto "Modello <codice>.".
 */

export function normalizeComposition(value) {
  if (!value || typeof value !== 'string') return '';
  return value
    .replace(/^\s*composizione\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeMadeIn(value) {
  if (!value || typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const withoutPrefix = cleaned
    .replace(/^(?:made\s+in|prodotto\s+in|fabbricato\s+in)\s*:?\s*/i, '')
    .trim();
  if (!withoutPrefix) return '';
  return `Made in ${withoutPrefix}`;
}

export function normalizeFit(value) {
  if (!value || typeof value !== 'string') return '';
  const cleaned = value
    .replace(/^\s*(?:vestibilit[aà]|fit|calzata)\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (/^(?:n\/a|non\s+applicabile|nessuna|null|none|-)$/i.test(cleaned)) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function formatCompositionLines(composition, madeIn, fit = '') {
  const lines = [];
  const cleanFit = normalizeFit(fit);
  const cleanComp = normalizeComposition(composition);
  const cleanMadeIn = normalizeMadeIn(madeIn);

  if (cleanFit) {
    lines.push(`Vestibilità: ${cleanFit}`);
  }
  if (cleanComp) {
    lines.push(`Composizione: ${cleanComp}`);
  }
  if (cleanMadeIn) {
    lines.push(cleanMadeIn);
  }
  return lines.join('\n');
}

export function stripTrailingComposition(description) {
  if (!description || typeof description !== 'string') return '';
  const lines = description.replace(/\r\n/g, '\n').split('\n');

  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }

  while (
    lines.length > 0 &&
    /^(?:vestibilit[aà]\s*:|composizione\s*:|made\s+in\b)/i.test(lines[lines.length - 1].trim())
  ) {
    lines.pop();
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
      lines.pop();
    }
  }

  return lines.join('\n').trim();
}

export function appendCompositionToDescription(description, composition, madeIn, fit = '') {
  const base = stripTrailingComposition(description || '');
  const block = formatCompositionLines(composition, madeIn, fit);

  if (!block) return base;
  if (!base) return block;
  return `${base}\n${block}`;
}
