import { createHash } from "node:crypto";
import { z } from "zod";
import { CommissionDueDate, CommissionEntry, Order, Shop } from "./models.js";
import { finalizeDueCash } from "./cash-confirmations.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const manilaOffset = 8 * 60 * 60 * 1000;
const reviewAfter = 3 * 24 * 60 * 60 * 1000;
export const gcashCommissionRateBps = 500;

function statementPeriod(value, now = new Date()) {
  const currentMonth = new Date(+now + manilaOffset).toISOString().slice(0, 7);
  const month = value ?? currentMonth;
  if (
    typeof month !== "string" ||
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) ||
    month > currentMonth
  )
    throw fail(400, "Choose a current or past month in YYYY-MM format.");
  const [year, number] = month.split("-").map(Number);
  return {
    month,
    currentMonth,
    start: new Date(Date.UTC(year, number - 1) - manilaOffset),
    end: new Date(Math.min(+now, Date.UTC(year, number) - manilaOffset)),
    staleBefore: new Date(+now - reviewAfter),
  };
}

function sumInMonth(dateField, start, value) {
  return { $sum: { $cond: [{ $gte: [dateField, start] }, value, 0] } };
}

const orderScope = (ids, period) => ({
  shop: { $in: ids },
  paymentStatus: "paid",
  paidAt: { $lt: period.end },
});

function staleOrders(ids, period) {
  return {
    shop: { $in: ids },
    status: "Ready for pickup",
    paymentStatus: { $ne: "paid" },
    "cashConfirmation.state": { $nin: ["pending", "disputed"] },
    readyAt: { $lte: period.staleBefore },
  };
}

async function summarize(shops, period, includeStale) {
  const ids = shops.map((shop) => shop._id);
  const remittanceValue = {
    $cond: [{ $eq: ["$kind", "remittance"] }, "$centavos", 0],
  };
  const adjustmentValue = {
    $switch: {
      branches: [
        {
          case: { $eq: ["$kind", "credit"] },
          then: { $multiply: [-1, "$centavos"] },
        },
        { case: { $eq: ["$kind", "debit"] }, then: "$centavos" },
      ],
      default: 0,
    },
  };
  const [charges, entries, stale] = await Promise.all([
    Order.aggregate([
      { $match: orderScope(ids, period) },
      {
        $group: {
          _id: "$shop",
          totalCommission: { $sum: "$commissionCentavos" },
          commission: sumInMonth("$paidAt", period.start, {
            $ifNull: ["$commissionCentavos", 0],
          }),
          sales: sumInMonth("$paidAt", period.start, {
            $round: [{ $multiply: ["$amount", 100] }, 0],
          }),
        },
      },
    ]),
    CommissionEntry.aggregate([
      { $match: { shop: { $in: ids }, recordedAt: { $lt: period.end } } },
      {
        $group: {
          _id: "$shop",
          totalRemitted: { $sum: remittanceValue },
          totalAdjustments: { $sum: adjustmentValue },
          remitted: sumInMonth("$recordedAt", period.start, remittanceValue),
          adjustments: sumInMonth("$recordedAt", period.start, adjustmentValue),
        },
      },
    ]),
    includeStale && period.month === period.currentMonth
      ? Order.aggregate([
          { $match: staleOrders(ids, period) },
          { $group: { _id: "$shop", count: { $sum: 1 } } },
        ])
      : [],
  ]);
  const chargesByShop = new Map(charges.map((row) => [String(row._id), row]));
  const entriesByShop = new Map(entries.map((row) => [String(row._id), row]));
  const staleByShop = new Map(stale.map((row) => [String(row._id), row.count]));
  return shops.map((shop) => {
    const id = String(shop._id);
    const {
      totalCommission = 0,
      commission = 0,
      sales = 0,
    } = chargesByShop.get(id) ?? {};
    const {
      totalRemitted = 0,
      totalAdjustments = 0,
      remitted = 0,
      adjustments = 0,
    } = entriesByShop.get(id) ?? {};
    const balance = totalCommission + totalAdjustments - totalRemitted;
    return {
      id,
      name: shop.name,
      removed: Boolean(shop.deletedAt),
      rateBps: shop.commissionRateBps ?? null,
      openingBalance: balance - commission - adjustments + remitted,
      sales,
      finalRevenue: sales - commission,
      commission,
      remitted,
      adjustments,
      balance,
      staleCount: staleByShop.get(id) ?? 0,
    };
  });
}

export async function commissionStatement(shop, month, includeStale = false) {
  await finalizeDueCash({ shop: shop._id });
  const period = statementPeriod(month);
  const ids = [shop._id];
  const [summaries, orders, entries, stale, dueDate] = await Promise.all([
    summarize([shop], period, includeStale),
    Order.find({
      ...orderScope(ids, period),
      paidAt: { $gte: period.start, $lt: period.end },
    })
      .select("amount paidAt commissionRateBps commissionCentavos")
      .sort({ paidAt: -1, _id: -1 })
      .lean(),
    CommissionEntry.find({
      shop: shop._id,
      recordedAt: { $gte: period.start, $lt: period.end },
    })
      .select("kind centavos reference note recordedAt")
      .sort({ recordedAt: -1, _id: -1 })
      .lean(),
    includeStale && period.month === period.currentMonth
      ? Order.find(staleOrders(ids, period))
          .select("amount readyAt")
          .sort({ readyAt: 1 })
          .lean()
      : [],
    CommissionDueDate.findById(`${shop.id}:${period.month}`)
      .select("dueOn")
      .lean(),
  ]);
  return {
    month: period.month,
    currentMonth: period.currentMonth,
    summary: summaries[0],
    dueOn: dueDate?.dueOn ?? null,
    orders,
    entries,
    stale,
  };
}

const rate = z.number().int().min(0).max(10_000).nullable();
const entrySchema = z
  .object({
    kind: z.enum(["remittance", "credit", "debit"]),
    centavos: z.number().int().min(1).max(1_000_000_000),
    reference: z.string().trim().min(1).max(100),
    note: z.string().trim().max(500).default(""),
  })
  .strict();

// The enclosing admin router authenticates all routes under /api/admin.
export function installCommissionAdmin(app) {
  const partner = async (req, _res, next) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) throw fail(400, "Invalid shop.");
    req.commissionShop = await Shop.findOne({
      _id: req.params.id,
      owner: { $ne: null },
      registrationStatus: "approved",
      deletedAt: null,
    }).select("name deletedAt commissionRateBps");
    if (!req.commissionShop)
      throw fail(404, "Approved partner shop not found.");
    next();
  };

  app.get("/api/admin/commissions", async (req, res) => {
    await finalizeDueCash();
    const period = statementPeriod(req.query.month);
    const shops = await Shop.find({
      owner: { $ne: null },
      registrationStatus: "approved",
      deletedAt: null,
    })
      .select("name deletedAt commissionRateBps")
      .lean();
    const rows = await summarize(shops, period, true);
    rows.sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));
    res.set("Cache-Control", "private, no-store").json({
      month: period.month,
      currentMonth: period.currentMonth,
      shops: rows,
    });
  });
  app.get("/api/admin/commissions/:id", partner, async (req, res) => {
    res
      .set("Cache-Control", "private, no-store")
      .json(
        await commissionStatement(req.commissionShop, req.query.month, true),
      );
  });
  app.put("/api/admin/commissions/:id/due-date", partner, async (req, res) => {
    const parsed = z
      .object({ month: z.string(), dueOn: z.iso.date().nullable() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw fail(400, "Enter the agreed due date in YYYY-MM-DD format.");
    const { month } = statementPeriod(parsed.data.month);
    const { dueOn } = parsed.data;
    await CommissionDueDate.updateOne(
      { _id: `${req.commissionShop.id}:${month}` },
      { $set: { dueOn, updatedBy: req.user.id, updatedAt: new Date() } },
      { upsert: true },
    );
    res.json({ dueOn });
  });
  app.patch("/api/admin/commissions/:id/rate", partner, async (req, res) => {
    const parsed = z
      .object({ rateBps: rate, expectedRateBps: rate })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw fail(
        400,
        "Enter a commission rate between 0% and 100% with up to two decimal places.",
      );
    const { rateBps, expectedRateBps } = parsed.data;
    const result = await Shop.updateOne(
      {
        _id: req.commissionShop.id,
        deletedAt: null,
        registrationStatus: "approved",
        commissionRateBps: expectedRateBps,
      },
      { $set: { commissionRateBps: rateBps } },
    );
    if (!result.matchedCount)
      throw fail(
        409,
        "The shop or commission rate changed. Refresh before saving.",
      );
    res.json({ rateBps });
  });
  app.post("/api/admin/commissions/:id/entries", partner, async (req, res) => {
    const parsed = entrySchema.safeParse(req.body);
    if (
      !parsed.success ||
      (parsed.data.kind !== "remittance" && !parsed.data.note)
    )
      throw fail(
        400,
        "Enter a positive amount and a reference. Add a reason for an adjustment.",
      );
    const { reference, kind, centavos, note } = parsed.data;
    const shop = req.commissionShop.id;
    const id = createHash("sha256")
      .update(JSON.stringify([shop, kind, reference.toLowerCase()]))
      .digest("hex");
    try {
      await CommissionEntry.create({
        _id: id,
        shop,
        kind,
        centavos,
        reference,
        note,
        recordedBy: req.user.id,
        recordedAt: new Date(),
      });
      res.status(201).json({ id });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await CommissionEntry.findById(id);
      if (existing?.centavos !== centavos || existing.note !== note)
        throw fail(
          409,
          "This reference is already recorded for this shop and entry type.",
        );
      res.json({ id });
    }
  });
}
