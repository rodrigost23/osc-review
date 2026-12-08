import type { ElementType, Member, OsmElement } from "./types";
import { elementKey } from "./types";

export interface Instance {
  label: string;
  api: string; // e.g. https://api.openstreetmap.org
  site: string; // e.g. https://www.openstreetmap.org
}

export const INSTANCES: Record<string, Instance> = {
  production: {
    label: "OpenStreetMap (production)",
    api: "https://api.openstreetmap.org",
    site: "https://www.openstreetmap.org",
  },
  dev: {
    label: "OSM test server (dev)",
    api: "https://master.apis.dev.openstreetmap.org",
    site: "https://master.apis.dev.openstreetmap.org",
  },
};

interface ApiElement {
  type: ElementType;
  id: number;
  version: number;
  visible?: boolean;
  tags?: Record<string, string>;
  members?: Member[];
  nodes?: number[];
  lat?: number;
  lon?: number;
}

function toElement(raw: ApiElement): OsmElement {
  return {
    type: raw.type,
    id: raw.id,
    version: raw.version,
    tags: raw.tags ?? {},
    members: (raw.members ?? []).map((m) => ({
      type: m.type,
      ref: m.ref,
      role: m.role ?? "",
    })),
    nodes: raw.nodes ?? [],
    lat: raw.lat,
    lon: raw.lon,
  };
}

async function fetchJson(url: string, attempts = 3): Promise<ApiElement[] | null> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(60_000),
      });
      // 404 / 410: at least one id is missing or deleted
      if (res.status === 404 || res.status === 410) return null;
      if (res.ok) {
        const data = (await res.json()) as { elements: ApiElement[] };
        return data.elements;
      }
      lastError = new Error(`OSM API ${res.status} for ${url}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) {
      lastError = e; // timeout or network error: try again
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchBatch(
  api: string,
  type: ElementType,
  ids: number[],
  out: Map<string, OsmElement>,
): Promise<void> {
  const url = `${api}/api/0.6/${type}s.json?${type}s=${ids.join(",")}`;
  const elements = await fetchJson(url);
  if (elements) {
    for (const raw of elements) {
      if (raw.visible === false) continue;
      out.set(elementKey(type, raw.id), toElement(raw));
    }
    return;
  }
  // The multi-fetch fails as a whole when one id is gone: bisect to find the
  // missing ones with few requests instead of fetching every id separately.
  if (ids.length > 1) {
    const mid = Math.ceil(ids.length / 2);
    await fetchBatch(api, type, ids.slice(0, mid), out);
    await fetchBatch(api, type, ids.slice(mid), out);
  }
}

/**
 * Current state of the given elements. Elements that are missing or deleted
 * are simply absent from the result.
 */
export async function fetchCurrent(
  instance: Instance,
  wanted: { type: ElementType; id: number }[],
  onProgress?: (done: number, total: number) => void,
  batchSize = 100,
  concurrency = 3,
): Promise<Map<string, OsmElement>> {
  const out = new Map<string, OsmElement>();
  const jobs: { type: ElementType; ids: number[] }[] = [];
  for (const type of ["node", "way", "relation"] as ElementType[]) {
    const ids = wanted.filter((w) => w.type === type && w.id > 0).map((w) => w.id);
    for (let i = 0; i < ids.length; i += batchSize) {
      jobs.push({ type, ids: ids.slice(i, i + batchSize) });
    }
  }

  let next = 0;
  let done = 0;
  const total = jobs.reduce((n, j) => n + j.ids.length, 0);
  onProgress?.(0, total);
  async function worker(): Promise<void> {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      await fetchBatch(instance.api, job.type, job.ids, out);
      done += job.ids.length;
      onProgress?.(done, total);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}
