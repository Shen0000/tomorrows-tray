import { z } from "zod";
import { log } from "@/lib/log";
import { prisma } from "./db";
import { getDemoShop } from "./shops";

export const wasteStatusSchema = z.enum(["LEFTOVER", "SOLD_OUT"]);

export const createWasteLogSchema = z.object({
  itemName: z.string().trim().min(1).max(120),
  status: wasteStatusSchema,
  quantity: z.number().int().positive().max(10_000),
  timeNoted: z.coerce.date().optional(),
});

export type CreateWasteLogInput = z.infer<typeof createWasteLogSchema>;

export async function listWasteLogsToday(shopId?: string) {
  const shop = shopId
    ? await prisma.shop.findUniqueOrThrow({ where: { id: shopId } })
    : await getDemoShop();

  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);

  return prisma.wasteLog.findMany({
    where: {
      shopId: shop.id,
      timeNoted: { gte: start, lte: end },
    },
    orderBy: { timeNoted: "desc" },
  });
}

export async function createWasteLog(input: CreateWasteLogInput, shopId?: string) {
  const parsed = createWasteLogSchema.parse(input);
  const shop = shopId
    ? await prisma.shop.findUniqueOrThrow({ where: { id: shopId } })
    : await getDemoShop();

  const logRow = await prisma.wasteLog.create({
    data: {
      shopId: shop.id,
      itemName: parsed.itemName,
      status: parsed.status,
      quantity: parsed.quantity,
      timeNoted: parsed.timeNoted ?? new Date(),
    },
  });
  log.info("waste", "created", {
    id: logRow.id,
    shopId: shop.id,
    itemName: logRow.itemName,
    status: logRow.status,
    quantity: logRow.quantity,
  });
  return logRow;
}

export async function countWasteLogsToday(shopId: string): Promise<number> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date();
  end.setHours(23, 59, 59, 999);

  return prisma.wasteLog.count({
    where: {
      shopId,
      timeNoted: { gte: start, lte: end },
    },
  });
}
