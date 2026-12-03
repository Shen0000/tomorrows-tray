"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ParsedFrequencies, QuestionFrequency } from "@/server/analytics";

function matchingQuestion(questions: QuestionFrequency[], question: QuestionFrequency) {
  return questions.find((candidate) =>
    candidate === question || Boolean(question.questionId && candidate.questionId === question.questionId),
  );
}

function questionList(panel: ParsedFrequencies | null) {
  return panel?.questions?.length ? panel.questions : panel?.buckets.length ? [panel] : [];
}

function share(question: QuestionFrequency | undefined, label: string) {
  if (!question?.totalResponses) return null;
  const count = question.buckets.find((bucket) => bucket.label === label)?.count ?? 0;
  return Number((100 * count / question.totalResponses).toFixed(1));
}

export function SegmentChart({
  qr,
  synthetic,
}: {
  qr: ParsedFrequencies | null;
  synthetic: ParsedFrequencies | null;
}) {
  const qrQuestions = questionList(qr);
  const syntheticQuestions = questionList(synthetic);
  const questions = [
    ...qrQuestions,
    ...syntheticQuestions.filter((question) => !matchingQuestion(qrQuestions, question)),
  ];

  return (
    <div className="space-y-6" data-testid={questions.length ? "segment-chart" : "chart-empty"}>
      <p className="text-sm text-ink-muted">
        QR responses: {qr?.totalResponses ?? "Pending sync"} · Synthetic completes: {synthetic?.totalResponses ?? "Pending"}
      </p>
      {questions.length === 0 ? <p className="text-sm text-ink-muted">No answers to chart yet.</p> : (
        <div className="space-y-6" data-testid="all-questions">
          {questions.map((question, i) => {
            const qrQuestion = matchingQuestion(qrQuestions, question);
            const syntheticQuestion = matchingQuestion(syntheticQuestions, question);
            const labels = new Set([
              ...(qrQuestion?.buckets ?? []).map(({ label }) => label),
              ...(syntheticQuestion?.buckets ?? []).map(({ label }) => label),
            ]);
            const data = [...labels].map((label) => ({
              label,
              QR: share(qrQuestion, label),
              Synthetic: share(syntheticQuestion, label),
            }));
            return (
              <div key={question.questionId ?? i} className="border-t border-line pt-4" data-testid={`question-chart-${i}`}>
                <p className="text-sm font-medium text-ink">{question.question ?? `Question ${i + 1}`}</p>
                <p className="mb-2 text-xs text-ink-muted">
                  Answered this question · QR n={qrQuestion?.totalResponses ?? "—"} · Synthetic n={syntheticQuestion?.totalResponses ?? "—"}
                </p>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#c5d4cf" />
                      <XAxis dataKey="label" />
                      <YAxis domain={[0, 100]} unit="%" />
                      <Tooltip formatter={(value: number) => `${value}%`} />
                      <Legend />
                      <Bar dataKey="QR" fill="#0d7377" />
                      <Bar dataKey="Synthetic" fill="#c45c26" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
