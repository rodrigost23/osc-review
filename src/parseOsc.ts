import type { Action, Change, ElementType, OsmElement } from "./types";

const ACTIONS: Action[] = ["create", "modify", "delete"];
const TYPES: ElementType[] = ["node", "way", "relation"];

function parseElement(el: Element, type: ElementType): OsmElement {
  const tags: Record<string, string> = {};
  for (const tag of Array.from(el.children).filter((c) => c.tagName === "tag")) {
    tags[tag.getAttribute("k") ?? ""] = tag.getAttribute("v") ?? "";
  }

  const out: OsmElement = {
    type,
    id: Number(el.getAttribute("id")),
    version: Number(el.getAttribute("version") ?? 0),
    tags,
    members: [],
    nodes: [],
  };

  if (type === "node") {
    out.lat = Number(el.getAttribute("lat"));
    out.lon = Number(el.getAttribute("lon"));
  }
  for (const child of Array.from(el.children)) {
    if (child.tagName === "nd") {
      out.nodes.push(Number(child.getAttribute("ref")));
    } else if (child.tagName === "member") {
      out.members.push({
        type: child.getAttribute("type") as ElementType,
        ref: Number(child.getAttribute("ref")),
        role: child.getAttribute("role") ?? "",
      });
    }
  }
  return out;
}

/** Parse the text of an osmChange (.osc) file. */
export function parseOsc(text: string, file = ""): Change[] {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const error = doc.querySelector("parsererror");
  if (error) {
    throw new Error(`Invalid XML in ${file || "file"}: ${error.textContent}`);
  }

  const changes: Change[] = [];
  for (const block of Array.from(doc.documentElement.children)) {
    const action = block.tagName as Action;
    if (!ACTIONS.includes(action)) continue;
    for (const el of Array.from(block.children)) {
      const type = el.tagName as ElementType;
      if (!TYPES.includes(type)) continue;
      changes.push({ action, element: parseElement(el, type), file });
    }
  }
  return changes;
}
