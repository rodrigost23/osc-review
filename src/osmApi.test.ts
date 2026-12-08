import { afterEach, describe, expect, it, vi } from "vitest";
import { INSTANCES, fetchCurrent } from "./osmApi";

afterEach(() => vi.unstubAllGlobals());

describe("fetchCurrent", () => {
  it("finds the missing id by bisecting instead of one request per id", async () => {
    const missing = 37;
    let requests = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      requests++;
      const ids = new URL(url).searchParams.get("relations")!.split(",").map(Number);
      if (ids.includes(missing)) return new Response("", { status: 410 });
      return new Response(
        JSON.stringify({
          elements: ids.map((id) => ({ type: "relation", id, version: 3, tags: { ref: "x" } })),
        }),
        { status: 200 },
      );
    });

    const wanted = Array.from({ length: 100 }, (_, i) => ({
      type: "relation" as const,
      id: i + 1,
    }));
    const progress: number[] = [];
    const out = await fetchCurrent(INSTANCES["production"]!, wanted, (d) => progress.push(d));

    expect(out.size).toBe(99);
    expect(out.has("relation/37")).toBe(false);
    expect(out.get("relation/38")?.version).toBe(3);
    expect(requests).toBeLessThan(25); // not ~100
    expect(progress[0]).toBe(0); // progress is shown right away
    expect(progress.at(-1)).toBe(100);
  });
});
