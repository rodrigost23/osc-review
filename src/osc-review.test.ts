import { describe, expect, it } from "vitest";
import {
  diffElement,
  diffMembers,
  diffTags,
  effectiveChange,
  skipElementKey,
  skipMembersKey,
  skipTagKey,
  summarizeTags,
} from "./diff";
import { parseOsc } from "./parseOsc";
import type { OsmElement } from "./types";
import { buildOsmChange } from "./upload";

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

  it("detects members added, removed and reordered", () => {
    const a = { type: "node", ref: 1, role: "" } as const;
    const b = { type: "node", ref: 2, role: "" } as const;
    expect(diffMembers([a, b], [a, b]).same).toBe(true);
    expect(diffMembers([a, b], [b, a]).reordered).toBe(true);
    const moved = diffMembers([a, b], [b, a]);
    expect(moved.moves.map((m) => m.position)).toEqual([1, 2]);
    expect(moved.beforeCount).toBe(2);
    expect(diffMembers([a, b], [a, b]).moves).toEqual([]);
    const d = diffMembers([a], [a, b]);
    expect(d.added).toEqual([b]);
    expect(d.same).toBe(false);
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
