import type { KnowledgeHit } from '../api/v2';

/** Stable ids for locally created threads and message rows. */
let sequence = 0;
export function uid(prefix: string): string {
  sequence += 1;
  return prefix + '-' + sequence.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/** Link to one asset, optionally opening the player at a cited moment. */
export function hitHref(assetId: string, startMs: number | null): string {
  const base = '/assets/' + encodeURIComponent(assetId);
  return startMs == null ? base : base + '?t=' + Math.max(0, Math.floor(startMs));
}

export function coverOf(hit: {
  asset_id: string;
  asset_title: string;
  source_type?: KnowledgeHit['source_type'];
  source_uri?: string | null;
}) {
  return { id: hit.asset_id, title: hit.asset_title, source_type: hit.source_type ?? 'url', source_uri: hit.source_uri ?? null };
}

