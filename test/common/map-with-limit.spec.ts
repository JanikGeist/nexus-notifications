import { mapWithLimit } from "../../src/common/map-with-limit";

describe("mapWithLimit", () => {
  it("runs at most `limit` calls at once and every item once", async () => {
    let running = 0;
    let peak = 0;
    const seen: number[] = [];

    await mapWithLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      seen.push(n);
      running -= 1;
    });

    expect(peak).toBe(3);
    expect(seen.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("attempts every item, then rethrows the first failure", async () => {
    const seen: number[] = [];

    await expect(
      mapWithLimit([1, 2, 3, 4], 2, async (n) => {
        seen.push(n);
        if (n % 2 === 0) throw new Error(`item ${n} failed`);
      }),
    ).rejects.toThrow("item 2 failed");
    expect(seen.sort()).toEqual([1, 2, 3, 4]);
  });

  it("does nothing for no items", async () => {
    const fn = jest.fn();
    await mapWithLimit([], 5, fn);
    expect(fn).not.toHaveBeenCalled();
  });
});
