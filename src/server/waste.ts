import { z } from "zod";
import { log } from "@/lib/log";
import { prisma } from "./db";

export const wasteStatusSchema = z.enum(["LEFTOVER", "SOLD_OUT"]);

export const createWasteLogSchema = z.object({
  itemName: z.string().trim().min(1).max(120),
  status: wasteStatusSchema,
  quantity: z.number().int().positive().max(10_000),
  timeNoted: z.coerce.date().optional(),
});

export const updateWasteLogSchema = z.object({
  itemName: z.string().trim().min(1).max(120).optional(),
  status: wasteStatusSchema.optional(),
  quantity: z.number().int().positive().max(10_000).optional(),
  timeNoted: z.coerce.date().optional(),
}).refine(
  (value) =>
    value.itemName !== undefined ||
    value.status !== undefined ||
    value.quantity !== undefined ||
    value.timeNoted !== undefined,
  { message: "Provide at least one field to update." },
);

export type CreateWasteLogInput = z.infer<typeof createWasteLogSchema>;
export type UpdateWasteLogInput = z.infer<typeof updateWasteLogSchema>;

export class WasteLogNotFoundError extends Error {
  constructor() {
    super("Waste log not found.");
  }
}

function shopDay(timeZone: string, now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const today = formatter.format(now);
  const day = 24 * 60 * 60 * 1_000;
  let start = now.getTime() - 2 * day;
  let end = now.getTime() + 2 * day;

  // Search on the local calendar rather than assuming a 24-hour shop day.
  function boundary(low: number, high: number, before: (date: string) => boolean) {
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (before(formatter.format(middle))) low = middle;
      else high = middle;
    }
    return high;
  }

  start = boundary(start, now.getTime(), (date) => date !== today);
  end = boundary(now.getTime(), end, (date) => date === today);
  return { gte: new Date(start), lt: new Date(end) };
}

/** Inclusive lookback of N local calendar days ending at the end of today. */
function shopDayRange(timeZone: string, days: number, now = new Date()) {
  const today = shopDay(timeZone, now);
  if (days <= 1) return today;
  const start = new Date(today.gte.getTime() - (days - 1) * 24 * 60 * 60 * 1_000);
  return { gte: start, lt: today.lt };
}

export async function listWasteLogsToday(shopId: string) {
  return listWasteLogsInRange(shopId, { days: 1 });
}

export async function listWasteLogsInRange(shopId: string, opts: { days?: number } = {}) {
  const days = Math.min(Math.max(opts.days ?? 1, 1), 90);
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { timezone: true } });

  return prisma.wasteLog.findMany({
    where: { shopId, timeNoted: shopDayRange(shop.timezone, days) },
    orderBy: { timeNoted: "desc" },
  });
}

export async function createWasteLog(input: CreateWasteLogInput, shopId: string) {
  const parsed = createWasteLogSchema.parse(input);
  const quantity = parsed.status === "SOLD_OUT" ? 1 : parsed.quantity;

  const logRow = await prisma.wasteLog.create({
    data: {
      shopId,
      itemName: parsed.itemName,
      status: parsed.status,
      quantity,
      timeNoted: parsed.timeNoted ?? new Date(),
    },
  });
  log.info("waste", "created", {
    id: logRow.id,
    shopId,
    itemName: logRow.itemName,
    status: logRow.status,
    quantity: logRow.quantity,
  });
  return logRow;
}

export async function updateWasteLog(shopId: string, id: string, input: UpdateWasteLogInput) {
  const parsed = updateWasteLogSchema.parse(input);
  const existing = await prisma.wasteLog.findFirst({ where: { id, shopId } });
  if (!existing) throw new WasteLogNotFoundError();

  const status = parsed.status ?? (existing.status as "LEFTOVER" | "SOLD_OUT");
  const quantity = status === "SOLD_OUT"
    ? 1
    : parsed.quantity ?? existing.quantity;

  const logRow = await prisma.wasteLog.update({
    where: { id },
    data: {
      itemName: parsed.itemName ?? existing.itemName,
      status,
      quantity,
      timeNoted: parsed.timeNoted ?? existing.timeNoted,
    },
  });
  log.info("waste", "updated", {
    id: logRow.id,
    shopId,
    itemName: logRow.itemName,
    status: logRow.status,
    quantity: logRow.quantity,
  });
  return logRow;
}

export async function deleteWasteLog(shopId: string, id: string) {
  const existing = await prisma.wasteLog.findFirst({ where: { id, shopId }, select: { id: true } });
  if (!existing) throw new WasteLogNotFoundError();
  await prisma.wasteLog.delete({ where: { id } });
  log.info("waste", "deleted", { id, shopId });
}
