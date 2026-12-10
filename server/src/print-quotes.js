import { z } from "zod";
import { Order } from "./models.js";
import { publicShop } from "./fulfillment.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const amountInput = z
  .object({
    amount: z
      .number()
      .positive()
      .refine((amount) => amount === Math.round(amount * 100) / 100),
  })
  .strict();

export async function offerPrintQuote(id, shop, input) {
  if (!/^[a-f\d]{24}$/i.test(id)) throw fail(400, "Invalid order.");
  const parsed = amountInput.safeParse(input);
  if (!parsed.success)
    throw fail(400, "Enter an exact total with up to two decimal places.");
  const filter = {
    _id: id,
    shop,
    paymentMethod: "gcash",
    printQuote: { $exists: true },
  };
  const order = await Order.findOne(filter).select("+commissionRateBps");
  if (!order) throw fail(404, "Print request not found.");
  const { amount } = parsed.data;
  const { amountMin, amountMax = amountMin } = order.printQuote;
  if (amount < amountMin || amount > amountMax) {
    throw fail(
      400,
      amountMax === amountMin
        ? "Use the fixed price for the requested print settings."
        : "Enter a total within the range the customer reviewed.",
    );
  }
  const rate = order.commissionRateBps;
  const updated = await Order.findOneAndUpdate(
    {
      ...filter,
      status: "Awaiting quote",
      paymentStatus: "unpaid",
      "printQuote.offeredAt": { $exists: false },
    },
    {
      $set: {
        amount,
        status: "Awaiting payment",
        "printQuote.offeredAt": new Date(),
        ...(rate == null
          ? {}
          : {
              commissionCentavos: Math.round(
                (Math.round(amount * 100) * rate) / 10_000,
              ),
            }),
      },
    },
    { new: true, runValidators: true },
  ).populate(publicShop);
  if (updated) return updated;
  const latest = await Order.findOne(filter).populate(publicShop);
  if (latest?.printQuote.offeredAt && latest.amount === amount) return latest;
  throw fail(
    409,
    "The quote was already sent or this request is closed. Refresh the order.",
  );
}
