export const layouts = [
  { id: 'card', label: 'การ์ดแมว', width: 620, height: 130 },
  { id: 'bar', label: 'แถบชื่อเพลง', width: 620, height: 90 },
];

export function normalizeOverlaySettings(settings) {
  return {
    layout: layouts.some(layout => layout.id === settings?.layout) ? settings.layout : 'card',
    source: ['queue', 'virtualdj', 'auto'].includes(settings?.source) ? settings.source : 'auto',
    showRequester: settings?.showRequester !== false,
  };
}

export function readOverlaySettings(search) {
  const params = new URLSearchParams(search);
  return normalizeOverlaySettings({
    layout: params.get('layout'),
    source: params.get('source') ?? 'queue',
    showRequester: params.get('requester') !== '0',
  });
}

export function makeOverlayUrl(origin, key, settings) {
  const url = new URL('/obs', origin);
  url.searchParams.set('layout', settings.layout);
  if (settings.source !== 'queue') url.searchParams.set('source', settings.source);
  if (settings.source !== 'virtualdj') url.searchParams.set('requester', settings.showRequester ? '1' : '0');
  url.hash = key;
  return url.href;
}
