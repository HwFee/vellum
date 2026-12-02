import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useHeadingIdResolver } from "./useHeadingIdResolver";
import type { OutlineHeading } from "../types";

describe("heading allocation", () => {
  it("indexes repeated headings with linear source reads", () => {
    let reads = 0;
    const headings: OutlineHeading[] = Array.from({ length: 1000 }, (_, index) => ({
      level: 2,
      id: `repeat-${index}`,
      get text() { reads++; return "Repeat"; },
    }));
    const { result } = renderHook(() => {
      const resolve = useHeadingIdResolver(headings);
      return headings.map(() => resolve(2, "Repeat"));
    });
    expect(result.current).toEqual(headings.map((heading) => heading.id));
    expect(reads).toBeLessThanOrEqual(3000);
  });

  it("keeps exact and formula queues in source order without reusing consumed ids", () => {
    const headings: OutlineHeading[] = [
      { level: 2, text: "$x$", id: "x" },
      { level: 2, text: "$x$", id: "x-1" },
      { level: 2, text: "重复", id: "重复" },
      { level: 2, text: "重复", id: "重复-1" },
      { level: 3, text: "$x$", id: "x-2" },
    ];
    const { result, rerender } = renderHook(() => {
      const resolve = useHeadingIdResolver(headings);
      // Rendered formula text differs from the source; later exact matches skip it.
      return [resolve(2, "x"), resolve(2, "$x$"), resolve(2, "重复"),
        resolve(2, "重复"), resolve(3, "x"), resolve(2, "重复")];
    });
    const expected = ["x", "x-1", "重复", "重复-1", "x-2", "重复-2"];
    expect(result.current).toEqual(expected);
    rerender();
    expect(result.current).toEqual(expected);
  });

  it("rebuilds the index when headings change", () => {
    const { result, rerender } = renderHook(({ headings }) => {
      const resolve = useHeadingIdResolver(headings);
      return resolve(2, "same");
    }, { initialProps: { headings: [{ level: 2, text: "same", id: "old" }] as OutlineHeading[] } });
    expect(result.current).toBe("old");
    rerender({ headings: [{ level: 2, text: "same", id: "new" }] });
    expect(result.current).toBe("new");
  });
});
