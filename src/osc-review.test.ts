import { describe, expect, it, vi } from "vitest";
import {
  diffElement,
  diffMembers,
  diffTags,
  effectiveChange,
  skipElementKey,
  skipGeometryKey,
  skipMemberKey,
  skipMembersKey,
  skipTagKey,
  summarizeTags,
} from "./diff";
import { parseOsc } from "./parseOsc";
import type { Change, OsmElement } from "./types";
import { buildOsmChange, commentsFromChangesets, fetchRecentComments } from "./upload";
import { INSTANCES } from "./osmApi";

const OSC = `<?xml version='1.0' encoding='UTF-8'?>
<osmChange version='0.6' generator='gtfstoosm'>
<modify>
<relation id="1" version="1">
<member type="node" ref="10" role="platform"></member>
<member type="way" ref="20" role=""></member>
<tag k="interval" v="6"></tag>
<tag k="network" v="Intersul"></tag>
<tag k="operator" v="Tijuca"></tag>
<tag k="ref" v="608"></tag>
</relation>
</modify>
<create>
<node id="-5" version="1" lat="-22.9" lon="-43.2"><tag k="name" v="A &amp; B"></tag></node>
</create>
</osmChange>`;

const current: OsmElement = {
  type: "relation",
  id: 1,
  version: 7,
  tags: { interval: "10", network: "Intersul", operator: "Tijuca", ref: "608" },
  members: [
    { type: "node", ref: 10, role: "platform" },
    { type: "way", ref: 20, role: "" },
  ],
  nodes: [],
};

describe("parseOsc", () => {
  it("reads actions, tags and members", () => {
    const changes = parseOsc(OSC, "a.osc");
    expect(changes.map((c) => c.action)).toEqual(["modify", "create"]);
    const rel = changes[0]!.element;
    expect(rel.tags["interval"]).toBe("6");
    expect(rel.members).toHaveLength(2);
    expect(changes[1]!.element.tags["name"]).toBe("A & B");
    expect(changes[1]!.element.lat).toBe(-22.9);
  });

  it("rejects invalid XML", () => {
    expect(() => parseOsc("<osmChange><modify>")).toThrow();
  });
});

describe("diff", () => {
  it("lists only the tags that differ", () => {
    expect(diffTags({ a: "1", b: "2", c: "3" }, { a: "1", b: "9", d: "4" })).toEqual([
      { key: "b", kind: "changed", before: "2", after: "9" },
      { key: "c", kind: "removed", before: "3" },
      { key: "d", kind: "added", after: "4" },
    ]);
  });

  it("lines members up: same, added, removed", () => {
    const a = { type: "node", ref: 1, role: "" } as const;
    const b = { type: "node", ref: 2, role: "" } as const;
    expect(diffMembers([a, b], [a, b]).same).toBe(true);
    const d = diffMembers([a], [a, b]);
    expect(d.same).toBe(false);
    expect(d.rows.map((r) => r.kind)).toEqual(["same", "added"]);
    expect(d.counts).toEqual({ added: 1, removed: 0, role: 0, moved: 0 });
    expect(diffMembers([a, b], [a]).rows.map((r) => r.kind)).toEqual(["same", "removed"]);
  });

  it("a changed role is one change, not a removal plus an addition", () => {
    const before = [
      { type: "node", ref: 1, role: "platform_entry_only" },
      { type: "way", ref: 9, role: "" },
    ] as const;
    const after = [
      { type: "node", ref: 1, role: "platform" },
      { type: "way", ref: 9, role: "" },
    ] as const;
    const d = diffMembers([...before], [...after]);
    expect(d.rows.map((r) => r.kind)).toEqual(["role", "same"]);
    expect(d.rows[0]).toMatchObject({
      beforeRole: "platform_entry_only",
      afterRole: "platform",
      before: 1,
      after: 1,
    });
    expect(d.counts.role).toBe(1);
  });

  it("a member that changes place is one move with both positions", () => {
    const n = (ref: number) => ({ type: "node", ref, role: "platform" }) as const;
    // 3 goes from the end to the start
    const d = diffMembers([n(1), n(2), n(3)], [n(3), n(1), n(2)]);
    expect(d.counts).toEqual({ added: 0, removed: 0, role: 0, moved: 1 });
    const moved = d.rows.filter((r) => r.kind === "moved-in" || r.kind === "moved-out");
    expect(moved.map((r) => r.kind)).toEqual(["moved-in", "moved-out"]);
    expect(moved[0]).toMatchObject({ before: 3, after: 1 });
    expect(moved[0]!.changeKey).toBe(moved[1]!.changeKey);
  });

  it("the same way twice in a route gets separate change keys", () => {
    const w = { type: "way", ref: 5, role: "" } as const;
    const x = { type: "way", ref: 6, role: "" } as const;
    const d = diffMembers([x], [w, x, w]);
    const keys = d.rows.filter((r) => r.kind === "added").map((r) => r.changeKey);
    expect(keys).toEqual(["way/5/0", "way/5/1"]);
  });

  it("ignores the placeholder version and untouched tags", () => {
    const [change] = parseOsc(OSC, "a.osc");
    const d = diffElement(change!, current);
    expect(d.tags).toEqual([{ key: "interval", kind: "changed", before: "10", after: "6" }]);
    expect(d.members?.same).toBe(true);
    expect(d.changed).toBe(true);
    expect(d.currentVersion).toBe(7);
  });

  it("keeps the tags that are the same on both sides", () => {
    const [change] = parseOsc(OSC, "a.osc");
    const d = diffElement(change!, current);
    expect(d.sameTags.map((t) => t.key).sort()).toEqual(["network", "operator", "ref"]);
    expect(d.sameTags.find((t) => t.key === "ref")?.value).toBe("608");
  });

  it("reports an element identical to OSM as unchanged", () => {
    const [change] = parseOsc(OSC, "a.osc");
    change!.element.tags = { ...current.tags };
    expect(diffElement(change!, current).changed).toBe(false);
  });

  it("flags modify of a missing element", () => {
    const [change] = parseOsc(OSC, "a.osc");
    expect(diffElement(change!, undefined).missing).toBe(true);
  });

  it("summarises per tag key", () => {
    const [change] = parseOsc(OSC, "a.osc");
    expect(summarizeTags([diffElement(change!, current)])).toEqual([
      { key: "interval", added: 0, changed: 1, removed: 0 },
    ]);
  });
});

describe("effectiveChange (opt-outs)", () => {
  const withColour = (): ReturnType<typeof parseOsc>[number] => {
    const [change] = parseOsc(OSC, "a.osc");
    change!.element.tags["colour"] = "#030478";
    return change!;
  };
  const cur: OsmElement = { ...current, tags: { ...current.tags, colour: "#E31919" } };

  it("keeps the OSM value of a skipped tag and still changes the others", () => {
    const eff = effectiveChange(withColour(), cur, new Set([skipTagKey("relation", 1, "colour")]))!;
    expect(eff.element.tags["colour"]).toBe("#E31919");
    expect(eff.element.tags["interval"]).toBe("6");
    expect(diffElement(eff, cur).tags.map((t) => t.key)).toEqual(["interval"]);
  });

  it("uploads the colour when it was not skipped", () => {
    const eff = effectiveChange(withColour(), cur, new Set())!;
    expect(eff.element.tags["colour"]).toBe("#030478");
  });

  it("skipping a tag that OSM does not have leaves it out", () => {
    const eff = effectiveChange(
      withColour(),
      current, // no colour in OSM
      new Set([skipTagKey("relation", 1, "colour")]),
    )!;
    expect("colour" in eff.element.tags).toBe(false);
  });

  it("skipping a removal restores the tag", () => {
    const change = withColour();
    delete change.element.tags["operator"];
    const eff = effectiveChange(change, cur, new Set([skipTagKey("relation", 1, "operator")]))!;
    expect(eff.element.tags["operator"]).toBe("Tijuca");
  });

  it("skipped members keep the current member list", () => {
    const change = withColour();
    change.element.members = [];
    const eff = effectiveChange(change, cur, new Set([skipMembersKey("relation", 1)]))!;
    expect(eff.element.members).toEqual(cur.members);
  });

  describe("member changes opted out one by one", () => {
    const stop = (ref: number, role: string) => ({ type: "node", ref, role }) as const;
    const way = { type: "way", ref: 99, role: "" } as const;
    // OSM: 1 is entry_only (set by hand), 2 is a plain platform, then a way
    const osm = [stop(1, "platform_entry_only"), stop(2, "platform"), way];
    const base: OsmElement = { ...current, members: [...osm] };
    const mk = (members: OsmElement["members"]) => ({
      action: "modify" as const,
      file: "a.osc",
      element: { ...base, members },
    });
    const key = (members: OsmElement["members"], kind: string, ref: number) =>
      skipMemberKey(
        "relation",
        1,
        diffMembers(osm, members).rows.find((r) => r.kind === kind && r.member.ref === ref)!
          .changeKey!,
      );

    it("keeps the OSM role when only that change is skipped", () => {
      // the file turns entry_only into platform and adds stop 3
      const file = [stop(1, "platform"), stop(2, "platform"), stop(3, "platform"), way];
      const eff = effectiveChange(mk(file), base, new Set([key(file, "role", 1)]))!;
      expect(eff.element.members).toEqual([
        stop(1, "platform_entry_only"),
        stop(2, "platform"),
        stop(3, "platform"),
        way,
      ]);
    });

    it("an added member that is skipped is left out, a removed one is kept", () => {
      const file = [stop(1, "platform_entry_only"), stop(3, "platform"), way];
      const skipAdd = effectiveChange(mk(file), base, new Set([key(file, "added", 3)]))!;
      expect(skipAdd.element.members).toEqual([stop(1, "platform_entry_only"), way]);
      const skipRemove = effectiveChange(mk(file), base, new Set([key(file, "removed", 2)]))!;
      expect(skipRemove.element.members.map((m) => m.ref)).toEqual([1, 2, 3, 99]);
    });

    it("a skipped move puts the member back where OSM has it", () => {
      const file = [stop(2, "platform"), stop(1, "platform_entry_only"), way];
      const d = diffMembers(osm, file);
      const move = d.rows.find((r) => r.kind === "moved-in")!;
      const skipped = new Set([skipMemberKey("relation", 1, move.changeKey!)]);
      expect(effectiveChange(mk(file), base, skipped)!.element.members).toEqual(osm);
      // not skipped: the file's order goes up as it is
      expect(effectiveChange(mk(file), base, new Set())!.element.members).toEqual(file);
    });

    it("skipping every change gives OSM's list back, and none gives the file's", () => {
      const file = [stop(2, "platform"), stop(1, "platform"), stop(3, "platform"), way];
      const d = diffMembers(osm, file);
      const all = new Set(
        d.rows.filter((r) => r.changeKey).map((r) => skipMemberKey("relation", 1, r.changeKey!)),
      );
      expect(effectiveChange(mk(file), base, all)!.element.members).toEqual(osm);
      expect(effectiveChange(mk(file), base, new Set())!.element.members).toEqual(file);
    });
  });

  it("a skipped element is dropped, and an element with nothing left is unchanged", () => {
    expect(effectiveChange(withColour(), cur, new Set([skipElementKey("relation", 1)]))).toBeNull();
    const only = withColour();
    only.element.tags = { ...cur.tags, interval: "6" };
    const eff = effectiveChange(only, cur, new Set([skipTagKey("relation", 1, "interval")]))!;
    expect(diffElement(eff, cur).changed).toBe(false);
  });

  it("the uploaded XML carries the kept value, not the file's", () => {
    const eff = effectiveChange(withColour(), cur, new Set([skipTagKey("relation", 1, "colour")]))!;
    const xml = buildOsmChange([eff], new Map([["relation/1", cur]]), 5);
    expect(xml).toContain('<tag k="colour" v="#E31919"/>');
    expect(xml).not.toContain("#030478");
  });

  describe("geometry", () => {
    const osmNode: OsmElement = {
      type: "node", id: 7, version: 2, tags: { name: "A" }, members: [], nodes: [], lat: 1, lon: 2,
    };
    const moved = (tags = osmNode.tags): Change => ({
      action: "modify",
      file: "f.osc",
      element: { ...osmNode, tags, lat: 1.5, lon: 2.5 },
    });
    const osmWay: OsmElement = {
      type: "way", id: 8, version: 1, tags: {}, members: [], nodes: [1, 2, 3],
    };
    const reshaped = (): Change => ({
      action: "modify",
      file: "f.osc",
      element: { ...osmWay, nodes: [1, 2, 3, 4] },
    });

    it("keeps OSM's position for a node when the move is unchecked", () => {
      const eff = effectiveChange(moved({ name: "B" }), osmNode, new Set([skipGeometryKey("node", 7)]))!;
      expect([eff.element.lat, eff.element.lon]).toEqual([1, 2]);
      expect(eff.element.tags).toEqual({ name: "B" });
    });

    it("keeps OSM's node list for a way", () => {
      const eff = effectiveChange(reshaped(), osmWay, new Set([skipGeometryKey("way", 8)]))!;
      expect(eff.element.nodes).toEqual([1, 2, 3]);
    });

    it("a move that is the only change leaves nothing to upload once unchecked", () => {
      const eff = effectiveChange(moved(), osmNode, new Set([skipGeometryKey("node", 7)]))!;
      expect(diffElement(eff, osmNode).changed).toBe(false);
    });

    it("the position is uploaded when it is not unchecked", () => {
      const eff = effectiveChange(moved(), osmNode, new Set())!;
      expect(eff.element.lat).toBe(1.5);
    });

    it("the diff of a way says how many nodes change", () => {
      expect(diffElement(reshaped(), osmWay).nodeCounts).toEqual({ before: 3, after: 4 });
    });
  });
});

describe("commentsFromChangesets", () => {
  it("lists the comments newest first, without repeats or empty ones", () => {
    const xml = `<osm>
      <changeset id="3"><tag k="comment" v=" Fix stops "/></changeset>
      <changeset id="2"><tag k="comment" v="Route 11"/><tag k="source" v="survey"/></changeset>
      <changeset id="1"><tag k="comment" v="Route 11"/></changeset>
      <changeset id="0"><tag k="created_by" v="JOSM"/></changeset>
    </osm>`;
    expect(commentsFromChangesets(xml)).toEqual(["Fix stops", "Route 11"]);
  });
});

describe("fetchRecentComments", () => {
  it("reads the user id, then the user's changesets", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      const body = url.endsWith("/user/details")
        ? `<osm><user id="42" display_name="x"/></osm>`
        : `<osm><changeset id="9"><tag k="comment" v="Hello"/></changeset></osm>`;
      return new Response(body, { status: 200 });
    });
    const list = await fetchRecentComments(INSTANCES["production"]!, "tok");
    expect(list).toEqual(["Hello"]);
    expect(urls).toEqual([
      "https://api.openstreetmap.org/api/0.6/user/details",
      "https://api.openstreetmap.org/api/0.6/changesets?user=42&limit=100",
    ]);
    vi.unstubAllGlobals();
  });
});

describe("buildOsmChange", () => {
  it("uses the current OSM version and the changeset id, and escapes values", () => {
    const changes = parseOsc(OSC, "a.osc");
    const xml = buildOsmChange(changes, new Map([["relation/1", current]]), 99);
    expect(xml).toContain('<relation id="1" version="7" changeset="99">');
    expect(xml).toContain('<node id="-5" version="1" changeset="99"');
    expect(xml).toContain('v="A &amp; B"');
    // everything that gets uploaded is exactly the file's content
    expect(xml).toContain('<tag k="interval" v="6"/>');
    expect(xml).toContain('<tag k="operator" v="Tijuca"/>');
  });

  it("a tag missing from the file is removed by the upload, and the diff says so", () => {
    const [change] = parseOsc(OSC, "a.osc");
    delete change!.element.tags["operator"];
    const d = diffElement(change!, current);
    expect(d.tags).toContainEqual({ key: "operator", kind: "removed", before: "Tijuca" });
  });
});
