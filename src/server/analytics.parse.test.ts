import { describe, expect, it } from "vitest";
import {
  extractJsonObject,
  extractResponseIds,
  normalizeAnalyticsPayload,
  parseFrequencies,
} from "./analytics";

describe("parseFrequencies shapes", () => {
  it("parses Claude map-style frequencies from sync", () => {
    const raw = {
      survey_id: "30a9af56-41c8-4802-92d1-6e5758f6d5fc",
      n_responses: 3,
      response_ids: [
        "5d7e4615-f91a-447a-93c4-6495448ccd14",
        "4d5006ff-58b5-44e1-9cce-622340a1b627",
        "8ba3b977-6db5-46a4-853e-753878d45bcb",
      ],
      frequencies: {
        Q1_items_bought: { n: 3, Croissant: 3 },
        Q2_found_everything: {
          n: 3,
          "No, something I wanted was sold out": 2,
          "Yes, but I'd have liked a different option": 1,
        },
      },
    };

    const parsed = parseFrequencies(JSON.stringify(raw));
    expect(parsed.totalResponses).toBe(3);
    expect(parsed.buckets.length).toBeGreaterThanOrEqual(2);
    expect(parsed.question).toMatch(/Q2_found_everything|Q1_items_bought/);

    const ids = extractResponseIds(raw);
    expect(ids).toHaveLength(3);

    const norm = normalizeAnalyticsPayload(raw);
    expect(norm.buckets.length).toBeGreaterThan(0);
    expect(norm.responseIds).toHaveLength(3);
  });

  it("parses Flashpoint REST frequency array", () => {
    const raw = [
      {
        question_id: "Q1",
        label: "Q1",
        text: "Would you buy a late-day pastry deal?",
        distribution: [
          { value: "Yes", count: 2, percentage: 66.7 },
          { value: "No", count: 1, percentage: 33.3 },
        ],
      },
    ];
    const parsed = parseFrequencies(JSON.stringify(raw));
    expect(parsed.question).toContain("late-day");
    expect(parsed.buckets).toEqual([
      { label: "Yes", count: 2 },
      { label: "No", count: 1 },
    ]);
  });

  it("extracts JSON from markdown fences", () => {
    const text = 'Here you go:\n```json\n{"n_responses":2,"buckets":[{"label":"Yes","count":2}]}\n```\n';
    const obj = extractJsonObject(text) as { n_responses: number };
    expect(obj.n_responses).toBe(2);
  });
});
