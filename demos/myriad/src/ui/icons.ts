// 章节卡片插画（内联 SVG）。
import type { ChapterId } from '../catalog';

import cards from '../content/cards.json';

/** 章节卡片插画：竖版 260×420 */
export function emblem(theme: ChapterId): string {
  // 每张卡片的渐变要有独立的 id，否则同一页面里会互相覆盖
  const { top, bottom, art } = cards[theme];
  const sky = `<linearGradient id="a-${theme}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
  const shade = `<linearGradient id="shade-${theme}" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient>`;
  return `<svg class="emblem" viewBox="0 0 260 420" preserveAspectRatio="xMidYMid slice"><defs>${sky}${shade}</defs><rect width="260" height="420" fill="url(#a-${theme})"/>${art}<rect width="260" height="420" fill="url(#shade-${theme})"/></svg>`;
}
