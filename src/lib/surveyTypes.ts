export type SurveyHistoryItem = {
  id: string;
  source: "campaign" | "research";
  surveyId: string;
  title: string;
  status: string;
  publicLinkUrl: string | null;
  confirmedResponses: number | null;
  syncedAt: string | null;
  frequencies: {
    question: string;
    total: number | null;
    answers: { label: string; count: number }[];
  }[];
  createdAt: string;
};

export type SurveyHistoryPage = {
  surveys: SurveyHistoryItem[];
  nextCursor: string | null;
};

export type SurveySyncResult = {
  ok: boolean;
  spentUsdc: number;
  results: {
    surveyId: string;
    source: "campaign" | "research";
    ok: boolean;
    responses: number | null;
    error?: string;
    chargedUsdc: number;
  }[];
  message: string;
};
