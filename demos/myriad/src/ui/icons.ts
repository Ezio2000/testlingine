// 工具图标与章节卡片插画（内联 SVG）。
import type { ToolId } from '../levels/types';
import type { ThemeName } from '../levels/themes';

export const TOOL_ICONS: Record<ToolId, string> = {
  boulder: `<svg viewBox="0 0 32 32"><path d="M6 21c-1-6 3-12 10-13 6-1 11 3 11 9 0 6-5 10-11 10-5 0-9-2-10-6z" fill="#8d9096"/><path d="M8 14c2-4 6-6 10-6-4 2-7 5-8 9z" fill="#c4c7cc"/><path d="M15 26c5 0 10-3 11-9 0 6-5 10-11 10z" fill="#5d6066"/><path d="M17 13l-2 4 3 2" stroke="#5d6066" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>`,
  ember: `<svg viewBox="0 0 32 32"><path d="M16 3c2 5 9 8 9 16a9 9 0 0 1-18 0c0-5 3-7 4-10 1 3 2 4 3 4 0-4 0-7 2-10z" fill="#ff6a24"/><path d="M16 14c1 3 5 5 5 9a5 5 0 0 1-10 0c0-3 2-4 3-6 0 2 1 3 2 3 0-2-1-4 0-6z" fill="#ffd25a"/></svg>`,
  frost: `<svg viewBox="0 0 32 32"><path d="M16 2l5 7-2 15-3 6-3-6-2-15z" fill="#9ae8ff"/><path d="M16 2l5 7h-10z" fill="#e6fbff"/><path d="M8 10l4 4-1 9-3 2-2-6zM24 10l-4 4 1 9 3 2 2-6z" fill="#5fc8ec"/></svg>`,
  tesla: `<svg viewBox="0 0 32 32"><rect x="10" y="24" width="12" height="5" rx="1.5" fill="#6a7a86"/><rect x="14.5" y="12" width="3" height="13" fill="#8a9aa6"/><circle cx="16" cy="9" r="5.5" fill="#e8a36a"/><ellipse cx="16" cy="9" rx="8" ry="2.2" fill="none" stroke="#7fd4ff" stroke-width="1.6"/><path d="M24 3l-3 5h3l-4 6" stroke="#c8f0ff" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  keg: `<svg viewBox="0 0 32 32"><path d="M9 9c0-2 3-3 7-3s7 1 7 3v14c0 2-3 3-7 3s-7-1-7-3z" fill="#c04a2c"/><path d="M9 12c3 1.5 11 1.5 14 0M9 20c3 1.5 11 1.5 14 0" stroke="#3a2a24" stroke-width="2" fill="none"/><path d="M16 6c0-2 1-3 3-4" stroke="#d8c8a0" stroke-width="1.4" fill="none"/><circle cx="19.5" cy="2.5" r="2" fill="#ffd25a"/></svg>`,
  wall: `<svg viewBox="0 0 32 32"><rect x="3" y="18" width="12" height="8" rx="1.5" fill="#a8a094"/><rect x="17" y="18" width="12" height="8" rx="1.5" fill="#8e877c"/><rect x="9" y="8" width="13" height="8" rx="1.5" fill="#c4bcae"/><rect x="3" y="8" width="4" height="8" rx="1.2" fill="#8e877c"/><rect x="24" y="8" width="5" height="8" rx="1.2" fill="#a8a094"/></svg>`,
  water: `<svg viewBox="0 0 32 32"><path d="M16 3c4 6 9 11 9 17a9 9 0 0 1-18 0c0-6 5-11 9-17z" fill="#3fa8e8"/><path d="M12 20c0 3 2 5 5 5" stroke="#c8ecff" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`,
  bramble: `<svg viewBox="0 0 32 32"><path d="M4 24c6-2 8-8 12-12s10-4 12-2" stroke="#4d7a35" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M9 20l-3-4M14 15l-1-5M19 12l3-3M23 10l2 4M12 18l4 2" stroke="#7aa850" stroke-width="2" stroke-linecap="round"/><circle cx="24" cy="21" r="3" fill="#d84a6a"/></svg>`,
  gust: `<svg viewBox="0 0 32 32" fill="none" stroke="#e8f6ff" stroke-width="2.4" stroke-linecap="round"><path d="M3 11h17a4 4 0 1 0-4-4"/><path d="M3 17h23a4 4 0 1 1-4 4"/><path d="M6 23h9"/></svg>`,
  meteor: `<svg viewBox="0 0 32 32"><path d="M3 3l14 12M6 2l13 10M2 7l12 11" stroke="#ffb05a" stroke-width="2" stroke-linecap="round" opacity=".8"/><circle cx="21" cy="21" r="8" fill="#5a3a2a"/><path d="M16 18l4 3-2 4M23 15l2 5 4 1" stroke="#ff7a2a" stroke-width="1.6" fill="none"/><circle cx="21" cy="21" r="8" fill="none" stroke="#ffcf6a" stroke-width="1.5"/></svg>`,
};

const L = (d: string, fill: string, op = 1) => `<path d="${d}" fill="${fill}" opacity="${op}"/>`;

/** 章节卡片插画：竖版 260×420 */
export function emblem(theme: ThemeName): string {
  // 每张卡片的渐变要有独立的 id，否则同一页面里会互相覆盖
  const g = (id: string, a: string, b: string) => `<linearGradient id="${id}-${theme}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const shade = `<linearGradient id="shade-${theme}" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient>`;
  const wrap = (defs: string, body: string) => `<svg class="emblem" viewBox="0 0 260 420" preserveAspectRatio="xMidYMid slice"><defs>${defs}${shade}</defs>${body.replace(/url\(#a\)/g, `url(#a-${theme})`)}<rect width="260" height="420" fill="url(#shade-${theme})"/></svg>`;
  switch (theme) {
    case 'vale': return wrap(g('a', '#7cc4ee', '#e8f4e0'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M0 230 Q70 190 140 220 T260 205 V420 H0z', '#8cc85a')}${L('M0 270 Q90 240 170 262 T260 250 V420 H0z', '#5fa83a')}${L('M120 262 Q130 330 105 420 H150 Q160 330 140 262z', '#4fb0d0')}${L('M0 320 Q60 300 110 318 V420 H0z', '#3f8a2c')}<circle cx="205" cy="232" r="22" fill="#3f8a2c"/><rect x="202" y="246" width="6" height="22" fill="#6a4a2e"/><circle cx="200" cy="90" r="26" fill="#fff6d8" opacity=".85"/>`);
    case 'canyon': return wrap(g('a', '#f2b27a', '#ffe0b0'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M0 200 H60 V160 H120 V210 H170 V150 H260 V420 H0z', '#c86a3a')}${L('M0 260 H40 V230 H100 V270 H180 V220 H260 V420 H0z', '#9a4a26')}${L('M0 330 H260 V420 H0z', '#7a3418')}${L('M80 260 Q130 190 180 260 H165 Q130 215 95 260z', '#e89a62')}<circle cx="70" cy="90" r="30" fill="#fff0c8" opacity=".9"/>`);
    case 'frost': return wrap(g('a', '#9cc0e6', '#eef6fc'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M0 220 L60 140 L110 210 L160 120 L260 220 V420 H0z', '#dfe9f4')}${L('M0 300 Q130 270 260 300 V420 H0z', '#bfe6f5')}${L('M30 300 Q130 285 230 300', 'none')}${L('M40 260 l14 -40 l14 40z M190 270 l12 -36 l12 36z M210 262 l10 -30 l10 30z', '#2a5a4a')}${L('M70 330 L140 320 L120 345z', '#ffffff', .7)}`);
    case 'swamp': return wrap(g('a', '#0c1c26', '#244a4a'),
      `<rect width="260" height="420" fill="url(#a)"/><circle cx="185" cy="95" r="34" fill="#cfe8f0" opacity=".85"/>${L('M0 280 Q130 260 260 285 V420 H0z', '#1f3a34')}${L('M0 330 Q120 310 260 335 V420 H0z', '#2d5a4e', .9)}${L('M30 330 V250 M40 330 V230 M210 330 V245 M222 330 V260', 'none')}<path d="M30 330V250M42 330V228M210 330V245M223 330V262" stroke="#122420" stroke-width="5"/><path d="M110 140l-14 40h12l-10 34" stroke="#bfe6ff" stroke-width="3" fill="none"/><circle cx="80" cy="300" r="3" fill="#cfff8a"/><circle cx="160" cy="280" r="2.5" fill="#cfff8a"/>`);
    case 'sky': return wrap(g('a', '#6ab4f6', '#fff0f4'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M40 170 H130 L110 210 L90 250 L70 210z', '#a49cbc')}${L('M40 170 H130 V160 H40z', '#78c050')}${L('M150 240 H230 L210 280 L195 310 L175 280z', '#a49cbc')}${L('M150 240 H230 V230 H150z', '#78c050')}<path d="M130 168 Q140 200 152 234" stroke="#8a6a4a" stroke-width="3" fill="none" stroke-dasharray="5 4"/>${L('M0 360 Q40 330 80 350 Q120 320 170 345 Q210 325 260 350 V420 H0z', '#ffffff', .95)}`);
    case 'forge': return wrap(g('a', '#1a0a08', '#6a1e10'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M30 260 L110 120 H150 L230 260z', '#2a1a16')}${L('M110 120 H150 L140 140 H120z', '#ff6a1a')}${L('M0 300 H260 V420 H0z', '#1a1210')}${L('M0 320 Q60 300 120 330 T260 320 V345 Q190 355 120 350 T0 340z', '#ff5a10')}<circle cx="130" cy="80" r="6" fill="#ffb04a"/><circle cx="150" cy="60" r="4" fill="#ff8a2a"/><circle cx="118" cy="50" r="3" fill="#ffd06a"/>`);
    case 'citadel': return wrap(g('a', '#5f78b8', '#ffd4a0'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M20 300 H240 V420 H20z', '#c49a6a')}${L('M50 240 H210 V300 H50z', '#d8b484')}${L('M85 180 H175 V240 H85z', '#ead0a0')}${L('M115 120 H145 V180 H115z', '#f6e4c0')}${L('M112 120 L130 96 L148 120z', '#9a5a4a')}${L('M60 300 h20 v-22 h-20z M180 300 h20 v-22 h-20z', '#8a6a4a')}<circle cx="200" cy="80" r="24" fill="#fff0c0" opacity=".8"/>`);
    case 'caverns': return wrap(g('a', '#04040c', '#141a36'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M0 0 H260 V70 L220 110 L180 80 L140 130 L100 90 L60 120 L0 80z', '#0a0a16')}${L('M0 300 Q130 280 260 305 V420 H0z', '#141228')}${L('M60 300 L75 220 L90 300z', '#b066ff')}${L('M82 300 L92 250 L102 300z', '#d8a0ff')}${L('M170 305 L184 240 L198 305z', '#5fd8ff')}<circle cx="140" cy="230" r="3" fill="#6ae8ff"/><circle cx="120" cy="200" r="2" fill="#ff7ad8"/><circle cx="200" cy="190" r="2.5" fill="#6ae8ff"/>`);
    case 'sakura': return wrap(g('a', '#f4b8c8', '#ffeede'),
      `<rect width="260" height="420" fill="url(#a)"/>${L('M0 300 Q130 285 260 300 V420 H0z', '#8ab05a')}${L('M100 300 V190 H160 V300z', '#6a3a2e')}${L('M80 190 Q130 165 180 190 Z', '#3a2a3e')}${L('M90 230 Q130 210 170 230 Z', '#3a2a3e')}${L('M85 270 Q130 250 175 270 Z', '#3a2a3e')}<circle cx="50" cy="200" r="34" fill="#ffb7d0"/><circle cx="215" cy="215" r="28" fill="#ffc8dc"/><rect x="47" y="230" width="6" height="70" fill="#5a3a2e"/><rect x="212" y="240" width="6" height="60" fill="#5a3a2e"/>`);
    case 'summit': return wrap(g('a', '#05040f', '#2a1c66'),
      `<rect width="260" height="420" fill="url(#a)"/><path d="M0 120 Q80 60 160 110 T260 90" stroke="#6affc8" stroke-width="10" fill="none" opacity=".25"/><path d="M0 150 Q90 100 170 140 T260 130" stroke="#b07aff" stroke-width="8" fill="none" opacity=".22"/>${L('M120 300 L130 160 L140 300z', '#3a3a8a')}<circle cx="130" cy="150" r="9" fill="#ffd36b"/>${L('M60 280 H110 L95 300z M150 240 H210 L190 262z M40 200 H80 L70 215z', '#4a46a0')}<circle cx="30" cy="50" r="1.6" fill="#fff"/><circle cx="200" cy="40" r="1.4" fill="#fff"/><circle cx="230" cy="190" r="1.2" fill="#fff"/><circle cx="90" cy="70" r="1" fill="#fff"/>`);
  }
}
