/** P181m: the memory map grows by neighbourhoods; what is still hidden is counted again. */
import { describe, expect, it } from "vitest";

import type { MemoryMap } from "@/lib/brain";

import { mergeMaps } from "./map-tab";

const node = (id: string, degree: number, kind: "entity" | "wiki" = "wiki") => ({ id, path: id, title: id, kind, degree, more: 0 });

describe("mergeMaps", () => {
  it("adds an opened neighbourhood once and recounts the hidden links", () => {
    const base: MemoryMap = {
      nodes: [node("e/maju.md", 3, "entity"), node("t/delivery.md", 1)],
      edges: [{ source: "t/delivery.md", target: "e/maju.md", auto: true }],
      total: 5,
      truncated: true,
    };
    const around: MemoryMap = {
      nodes: [node("e/maju.md", 3, "entity"), node("t/delivery.md", 1), node("t/returns.md", 2), node("t/pricing.md", 1)],
      edges: [
        { source: "t/delivery.md", target: "e/maju.md", auto: true },
        { source: "t/returns.md", target: "e/maju.md", auto: true },
        { source: "t/pricing.md", target: "e/maju.md", auto: false },
      ],
      total: 4,
      truncated: false,
    };
    const before = mergeMaps(base, []);
    expect(before.nodes.find((n) => n.id === "e/maju.md")?.more).toBe(2);
    const after = mergeMaps(base, [around]);
    expect(after.nodes).toHaveLength(4);
    expect(after.edges).toHaveLength(3);
    expect(after.nodes.find((n) => n.id === "e/maju.md")?.more).toBe(0);
    expect(after.nodes.find((n) => n.id === "t/returns.md")?.more).toBe(1); // it also links Klang
    expect(after.total).toBe(5);
  });
});
