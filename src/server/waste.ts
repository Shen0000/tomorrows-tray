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

export type CreateWasteLogInput = z.infer<typeof createWasteLogSchema>;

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

export async function listWasteLogsToday(shopId: string) {
  const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId }, select: { timezone: true } });

  return prisma.wasteLog.findMany({
    where: { shopId, timeNoted: shopDay(shop.timezone) },
    orderBy: { timeNoted: "desc" },
  });
}

export async function createWasteLog(input: CreateWasteLogInput, shopId: string) {
  const parsed = createWasteLogSchema.parse(input);

  const logRow = await prisma.wasteLog.create({
    data: {
      shopId,
      itemName: parsed.itemName,
      status: parsed.status,
      quantity: parsed.quantity,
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
