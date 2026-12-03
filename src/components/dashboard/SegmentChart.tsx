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

export type Bucket = { label: string; count: number };
export type QuestionFreq = {
  question?: string;
  buckets: Bucket[];
};
export type Freq = (QuestionFreq & {
  questions?: QuestionFreq[];
  totalResponses?: number;
  responseIds?: string[];
}) | null;

type Props = {
  qr: Freq;
  synthetic: Freq;
};

function mergeChartData(qr: QuestionFreq | null | undefined, synthetic: QuestionFreq | null | undefined) {
  const labels = new Set<string>();
  for (const b of qr?.buckets ?? []) labels.add(b.label);
  for (const b of synthetic?.buckets ?? []) labels.add(b.label);
  return [...labels].map((label) => ({
    label,
    QR: qr?.buckets.find((b) => b.label === label)?.count ?? 0,
    Synthetic: synthetic?.buckets.find((b) => b.label === label)?.count ?? 0,
  }));
}

function QuestionBarChart({
  title,
  data,
  heightClass = "h-64",
}: {
  title?: string;
  data: ReturnType<typeof mergeChartData>;
  heightClass?: string;
}) {
  if (!data.length) return null;
  return (
    <div className={`${heightClass} w-full`}>
      {title ? (
        <p className="mb-2 text-sm font-medium text-ink">{title}</p>
      ) : null}
      <ResponsiveContainer width="100%" height="85%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#c5d4cf" />
          <XAxis
            dataKey="label"
            tick={{ fill: "#3d524e", fontSize: 11 }}
            interval={0}
            angle={data.length > 4 ? -20 : 0}
            textAnchor={data.length > 4 ? "end" : "middle"}
            height={data.length > 4 ? 60 : 30}
          />
          <YAxis allowDecimals={false} tick={{ fill: "#3d524e", fontSize: 12 }} />
          <Tooltip />
          <Legend />
          <Bar dataKey="QR" fill="#0d7377" radius={[4, 4, 0, 0]} />
          <Bar dataKey="Synthetic" fill="#c45c26" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function synthForQuestion(
  synthetic: Freq,
  question: string | undefined,
): QuestionFreq | null {
  if (!synthetic) return null;
  if (question && synthetic.questions?.length) {
    const match = synthetic.questions.find(
      (q) => q.question && question && q.question === question,
    );
    if (match) return match;
  }
  // Only overlay primary synthetic buckets onto the primary QR question
  return null;
}

export function SegmentChart({ qr, synthetic }: Props) {
  const questions =
    qr?.questions && qr.questions.length > 0
      ? qr.questions
      : qr?.buckets?.length
        ? [{ question: qr.question, buckets: qr.buckets }]
        : [];

  if (!questions.length && !(synthetic?.buckets?.length)) {
    return (
      <div
        className="flex h-64 items-center justify-center rounded-md border border-dashed border-line bg-white/40 text-sm text-ink-muted"
        data-testid="chart-empty"
      >
        No snapshots yet — run baseline or sync analytics.
      </div>
    );
  }

  const primary = questions[0] ?? {
    question: synthetic?.question,
    buckets: synthetic?.buckets ?? [],
  };
  const primaryData = mergeChartData(
    primary,
    synthetic?.questions?.length
      ? synthForQuestion(synthetic, primary.question) ?? {
          question: synthetic.question,
          buckets: synthetic.buckets,
        }
      : synthetic,
  );

  return (
    <div className="space-y-8" data-testid="segment-chart">
      <div>
        <p className="mb-1 text-xs tracking-wide text-ink-muted uppercase">
          Primary comparison
          {typeof qr?.totalResponses === "number"
            ? ` · ${qr.totalResponses} QR completes`
            : ""}
        </p>
        <QuestionBarChart title={primary.question} data={primaryData} heightClass="h-72" />
      </div>

      {questions.length > 1 ? (
        <div className="space-y-6" data-testid="all-questions">
          <h3 className="font-[family-name:var(--font-fraunces)] text-xl text-ink">
            All questions
          </h3>
          {questions.map((q, i) => {
            const data = mergeChartData(q, synthForQuestion(synthetic, q.question));
            return (
              <div
                key={`${q.question ?? "q"}-${i}`}
                className="border-t border-line pt-4"
                data-testid={`question-chart-${i}`}
              >
                <QuestionBarChart
                  title={q.question ?? `Question ${i + 1}`}
                  data={data}
                  heightClass="h-56"
                />
              </div>
            );
          })}
        </div>
      ) : null}

      {qr?.responseIds && qr.responseIds.length > 0 ? (
        <div className="border-t border-line pt-4" data-testid="response-ids">
          <h3 className="font-[family-name:var(--font-fraunces)] text-xl text-ink">
            Synced response IDs
          </h3>
          <p className="mt-1 text-sm text-ink-muted">
            Used for claim eligibility (`/claim?response_id=…`). Promo codes mint
            after sync.
          </p>
          <ul className="mt-3 space-y-1 font-mono text-xs text-ink-muted">
            {qr.responseIds.map((id) => (
              <li key={id}>
                <a
                  className="text-teal hover:underline"
                  href={`/claim?response_id=${encodeURIComponent(id)}`}
                >
                  {id}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
