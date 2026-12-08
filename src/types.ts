export type ElementType = "node" | "way" | "relation";
export type Action = "create" | "modify" | "delete";

export interface Member {
  type: ElementType;
  ref: number;
  role: string;
}

export interface OsmElement {
  type: ElementType;
  id: number;
  version: number;
  tags: Record<string, string>;
  members: Member[]; // relations
  nodes: number[]; // ways
  lat?: number; // nodes
  lon?: number;
}

export interface Change {
  action: Action;
  element: OsmElement;
  file: string;
}

export const elementKey = (type: ElementType, id: number): string =>
  `${type}/${id}`;
