/** Cap for open-research Flashpoint publish (create + confirms; same order as pulse). */
export const FLASHPOINT_SURVEY_BUDGET_USDC = 2.5;

export type FlashpointToolResultSummary = {
  step: number;
  chargedUsdc?: number;
  isError?: boolean;
};
export type FlashpointResearchMode = "mock" | "live";

export type ResearchFocus = "availability" | "surplus" | "timing" | "menu" | "general";

export type ResearchPlan = {
  focus: ResearchFocus;
  objective: string;
  items: string[];
  sources: {
    periodDays: number;
    wasteEvents: number;
    qrResponses: number | null;
    emailCompletes: number | null;
    sopExcerpts: number;
    evidenceAsOf: string;
  };
  steps: string[];
  draftQuestions: string[];
};

export type ResearchResult = {
  summary: string;
  findings: { source: string; text: string }[];
  nextSteps: string[];
  surveyQuestions: string[];
};

export type ResearchJobView = {
  id: string;
  prompt: string;
  status: "AWAITING_APPROVAL" | "RUNNING" | "DONE" | "FAILED";
  maxBudgetUsdc: number;
  spentUsdc: number;
  createdAt: string;
  approvedAt: string | null;
  finishedAt: string | null;
  plan: ResearchPlan | null;
  result: ResearchResult | null;
  flashpoint: {
    mode: FlashpointResearchMode;
    surveyUrl: string | null;
    canSync: boolean;
    canResume: boolean;
    canWalletSync: boolean;
    remainingUsdc: number;
    confirmedResponses: number | null;
    syncedAt: string | null;
    frequencies: { question: string; total: number | null; answers: { label: string; count: number }[] }[];
    message: string | null;
    spendingUnconfirmed: boolean;
  } | null;
};

export type ResearchHistory = { jobs: ResearchJobView[]; nextCursor: string | null };
