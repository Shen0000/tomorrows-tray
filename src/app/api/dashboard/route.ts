import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { getDemoShop } from "@/server/shops";
import { countWasteLogsToday, listWasteLogsToday } from "@/server/waste";
import { getActiveCampaign } from "@/server/campaigns";
import {
  countQrResponses,
  countSyntheticCompletes,
  getLatestSnapshotPair,
  parseFrequencies,
} from "@/server/analytics";

export async function GET() {
  try {
    log.info("api", "GET /api/dashboard");
    const shop = await getDemoShop();
    const [wasteToday, logs, active] = await Promise.all([
      countWasteLogsToday(shop.id),
      listWasteLogsToday(shop.id),
      getActiveCampaign(shop.id),
    ]);

    const surveyId = shop.activeSurveyId ?? active?.surveyId ?? null;
    const [qrCount, synthCount, pair] = await Promise.all([
      countQrResponses(surveyId),
      countSyntheticCompletes(surveyId),
      surveyId
        ? getLatestSnapshotPair(surveyId)
        : Promise.resolve({ qr: null, synthetic: null }),
    ]);

    const qrParsed = pair.qr ? parseFrequencies(pair.qr.rawJson) : null;
    const synthParsed = pair.synthetic
      ? parseFrequencies(pair.synthetic.rawJson)
      : null;

    // Attach response_ids from normalized snapshot when present
    let responseIds: string[] | undefined;
    if (pair.qr) {
      try {
        const raw = JSON.parse(pair.qr.rawJson) as { response_ids?: string[] };
        if (Array.isArray(raw.response_ids)) responseIds = raw.response_ids;
      } catch {
        responseIds = undefined;
      }
    }

    const chart = {
      qr: qrParsed
        ? {
            question: qrParsed.question,
            buckets: qrParsed.buckets,
            questions: qrParsed.questions,
            totalResponses: qrParsed.totalResponses,
            responseIds,
          }
        : null,
      synthetic: synthParsed
        ? {
            question: synthParsed.question,
            buckets: synthParsed.buckets,
            questions: synthParsed.questions,
            totalResponses: synthParsed.totalResponses,
          }
        : null,
    };

    const metrics = {
      wasteToday,
      qrResponses: qrCount,
      syntheticCompletes: synthCount,
    };
    log.info("api", "GET /api/dashboard ok", {
      shopId: shop.id,
      metrics,
      activeCampaignId: active?.id ?? null,
      surveyId,
    });

    return NextResponse.json({
      shop,
      metrics,
      logs,
      activeCampaign: active,
      chart,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("api", "GET /api/dashboard 500", { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
