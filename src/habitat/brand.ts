import { h } from '../hosts/browser/dom';

/**
 * Mote's visual identity (director-supplied guidelines, 2026-12-08):
 * a rounded geometric wordmark with detached particle detail, and a
 * detached-particle ring symbol. Decorative: the accessible name is "mote".
 */
export function wordmark(size: 'sm' | 'lg' = 'sm'): HTMLElement {
  return h(
    'span',
    { class: `wordmark ${size}`, role: 'img', 'aria-label': 'mote' },
    h('span', { 'aria-hidden': 'true' }, 'm', h('span', { class: 'o' }, 'o', h('i', { class: 'dot d1' }), h('i', { class: 'dot d2' })), 'te'),
  );
}

const SVG = 'http://www.w3.org/2000/svg';

/** The ring symbol (favicon / micro-mark). */
export function symbolMark(px = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', String(px));
  svg.setAttribute('height', String(px));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('symbol-mark');
  const ring = document.createElementNS(SVG, 'circle');
  for (const [k, v] of Object.entries({ cx: '15.5', cy: '16.5', r: '9', fill: 'none', stroke: 'currentColor', 'stroke-width': '3.4', 'stroke-linecap': 'round', 'stroke-dasharray': '44 12.5' })) ring.setAttribute(k, v);
  const dot = document.createElementNS(SVG, 'circle');
  for (const [k, v] of Object.entries({ cx: '24.6', cy: '7.6', r: '2.6', fill: 'var(--mint)' })) dot.setAttribute(k, v);
  svg.append(ring, dot);
  return svg;
}
