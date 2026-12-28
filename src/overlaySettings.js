export const layouts = [
  { id: 'card', label: 'การ์ดแมว', width: 620, height: 180 },
  { id: 'bar', label: 'แถบชื่อเพลง', width: 620, height: 140 },
  { id: 'minimal', label: 'ข้อความอย่างเดียว', width: 560, height: 130 },
];

export const overlayFonts = {
  system: 'system-ui, sans-serif',
  serif: 'Georgia, serif',
  mono: 'Consolas, monospace',
};

export function normalizeOverlaySettings(settings) {
  return {
    layout: layouts.some(layout => layout.id === settings?.layout) ? settings.layout : 'card',
    source: ['queue', 'virtualdj', 'auto'].includes(settings?.source) ? settings.source : 'auto',
    showRequester: settings?.showRequester !== false,
    showProgress: settings?.showProgress !== false,
    showNext: settings?.showNext !== false,
    accent: /^#[0-9a-f]{6}$/i.test(settings?.accent) ? settings.accent : '#83f0f4',
    background: /^#[0-9a-f]{6}$/i.test(settings?.background) ? settings.background : '#242337',
    font: Object.hasOwn(overlayFonts, settings?.font) ? settings.font : 'system',
    animation: ['none', 'fade', 'slide'].includes(settings?.animation) ? settings.animation : 'none',
  };
}

export function readOverlaySettings(search) {
  const params = new URLSearchParams(search);
  return normalizeOverlaySettings({
    layout: params.get('layout'),
    source: params.get('source') ?? 'queue',
    showRequester: params.get('requester') !== '0',
    showProgress: params.get('progress') === '1',
    showNext: params.get('next') === '1',
    accent: params.get('accent'),
    background: params.get('background'),
    font: params.get('font'),
    animation: params.get('animation'),
  });
}

export function makeOverlayUrl(origin, key, settings) {
  const url = new URL('/obs', origin);
  url.searchParams.set('layout', settings.layout);
  if (settings.source !== 'queue') url.searchParams.set('source', settings.source);
  if (settings.source !== 'virtualdj') {
    url.searchParams.set('requester', settings.showRequester ? '1' : '0');
    url.searchParams.set('progress', settings.showProgress ? '1' : '0');
    url.searchParams.set('next', settings.showNext ? '1' : '0');
  }
  for (const property of ['accent', 'background', 'font', 'animation']) {
    url.searchParams.set(property, settings[property]);
  }
  if (settings.language === 'en') url.searchParams.set('lang', 'en');
  url.hash = key;
  return url.href;
}
