import { act, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Scrubber } from "./Scrubber";
import { monthsOf } from "./useTimelineWindow";

describe("asa de desplazamiento rápido", () => {
  it("no aparece si hay poco que recorrer", () => {
    const { container } = render(
      <Scrubber height={100} dayAt={() => undefined} onDragging={() => undefined} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("aparece al desplazar, se arrastra y enseña el mes", () => {
    vi.useFakeTimers();
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((fn) => window.setTimeout(() => fn(0), 16));
    const scroll = () =>
      act(() => {
        window.dispatchEvent(new Event("scroll"));
        vi.advanceTimersByTime(20);
      });
    const dragging = vi.fn();
    const { container, getByText, queryByText } = render(
      <Scrubber height={100_000} dayAt={() => "2021-03-04"} onDragging={dragging} />,
    );
    const track = container.firstChild as HTMLElement;
    expect(track).not.toHaveAttribute("data-visible");
    scroll();
    expect(track).not.toHaveAttribute("data-visible"); // arriba del todo no estorba
    window.scrollY = 2000;
    scroll();
    expect(track).toHaveAttribute("data-visible");

    const handle = track.firstChild as HTMLElement;
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 10 });
    expect(dragging).toHaveBeenLastCalledWith(true);
    expect(handle).toHaveAttribute("data-dragging");
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 400 });
    expect(scrollTo).toHaveBeenCalled();
    scroll();
    expect(getByText("marzo 2021")).toBeInTheDocument();

    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 400 });
    expect(dragging).toHaveBeenLastCalledWith(false);
    expect(queryByText("marzo 2021")).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(track).not.toHaveAttribute("data-visible");
    vi.useRealTimers();
    window.scrollY = 0;
  });
});

describe("meses de la línea temporal", () => {
  it("suma los días de cada mes y sabe dónde empieza cada uno", () => {
    expect(
      monthsOf([
        { day: "2023-04-15", count: 2 },
        { day: "2023-04-02", count: 3 },
        { day: "2022-12-31", count: 1 },
      ]),
    ).toEqual([
      { year: 2023, month: 4, count: 5, first: 0 },
      { year: 2022, month: 12, count: 1, first: 5 },
    ]);
    expect(monthsOf([])).toEqual([]);
  });
});
