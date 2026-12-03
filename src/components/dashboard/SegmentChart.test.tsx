/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SegmentChart } from "./SegmentChart";

describe("SegmentChart", () => {
  it("shows empty state when no snapshots", () => {
    render(<SegmentChart qr={null} synthetic={null} />);
    expect(screen.getByTestId("chart-empty")).toBeTruthy();
  });

  it("renders all questions when questions[] is present", () => {
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    // Recharts needs ResizeObserver in jsdom
    vi.stubGlobal("ResizeObserver", RO);

    render(
      <SegmentChart
        qr={{
          question: "Q1",
          buckets: [{ label: "A", count: 1 }],
          questions: [
            { question: "Q1 items", buckets: [{ label: "Croissant", count: 3 }] },
            { question: "Q2 found everything", buckets: [{ label: "No", count: 2 }] },
          ],
          totalResponses: 3,
          responseIds: ["resp-1"],
        }}
        synthetic={null}
      />,
    );
    expect(screen.getByTestId("all-questions")).toBeTruthy();
    expect(screen.getByTestId("question-chart-0")).toBeTruthy();
    expect(screen.getByTestId("question-chart-1")).toBeTruthy();
    expect(screen.getByTestId("response-ids")).toBeTruthy();
  });
});


