import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("../../api/client", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import { api } from "../../api/client";
import { useSavedStatistics } from "../stats/useSavedStatistics";

/**
 * Audit 2026-12-11, M3: switching projects while a list was loading could
 * show the first project's saved statistics under the second.
 */

const statistic = (id: string, projectId: string) => ({
  id,
  projectId,
  name: `Stat ${id}`,
  expression: "COUNT()",
  value: 1,
  error: null,
  createdAt: "2026-12-11T00:00:00.000Z",
  updatedAt: "2026-12-11T00:00:00.000Z",
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("useSavedStatistics", () => {
  beforeEach(() => vi.mocked(api.get).mockReset());

  it("drops a slow response for a project that is no longer selected", async () => {
    const slowA = deferred<{ data: unknown }>();
    const fastB = deferred<{ data: unknown }>();
    vi.mocked(api.get).mockImplementation(((...args: unknown[]) => {
      return String(args[0]).includes("/projects/A/") ? slowA.promise : fastB.promise;
    }) as never);

    const { result, rerender } = renderHook(({ projectId }) => useSavedStatistics(projectId), {
      initialProps: { projectId: "A" },
    });
    rerender({ projectId: "B" });

    await act(async () => fastB.resolve({ data: [statistic("b1", "B")] }));
    await waitFor(() => expect(result.current.saved.map((s) => s.id)).toEqual(["b1"]));

    // Project A's answer arrives last; it must not replace B's list.
    await act(async () => slowA.resolve({ data: [statistic("a1", "A")] }));
    expect(result.current.saved.map((s) => s.id)).toEqual(["b1"]);
    expect(result.current.loadingSaved).toBe(false);
  });

  it("clears the previous project's list as soon as the project changes", async () => {
    const pendingB = deferred<{ data: unknown }>();
    vi.mocked(api.get)
      .mockResolvedValueOnce({ data: [statistic("a1", "A")] } as never)
      .mockReturnValueOnce(pendingB.promise as never);

    const { result, rerender } = renderHook(({ projectId }) => useSavedStatistics(projectId), {
      initialProps: { projectId: "A" },
    });
    await waitFor(() => expect(result.current.saved).toHaveLength(1));

    rerender({ projectId: "B" });
    expect(result.current.saved).toEqual([]);
    expect(result.current.loadingSaved).toBe(true);

    await act(async () => pendingB.resolve({ data: [] }));
    expect(result.current.loadingSaved).toBe(false);
  });

  it("closes an open edit when the project changes, so it can't save into the wrong project", async () => {
    vi.mocked(api.get).mockResolvedValue({ data: [statistic("a1", "A")] } as never);
    const { result, rerender } = renderHook(({ projectId }) => useSavedStatistics(projectId), {
      initialProps: { projectId: "A" },
    });
    await waitFor(() => expect(result.current.saved).toHaveLength(1));

    act(() => result.current.openEditStatistic(result.current.saved[0]));
    expect(result.current.draft?.id).toBe("a1");

    rerender({ projectId: "B" });
    expect(result.current.draft).toBeNull();
  });
});
