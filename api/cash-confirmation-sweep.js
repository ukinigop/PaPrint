import { finalizeDueCash } from "../server/src/cash-confirmations.js";
import { connectHostedDatabase } from "../server/src/hosted-database.js";

// Vercel exposes this function only to its scheduler via the private trigger.
export async function POST(request) {
  if (
    request.headers.get("ce-type") !== "com.vercel.schedule.v1beta" ||
    request.headers.get("ce-vssschedulename") !== "paprint-cash-confirmations"
  ) {
    return new Response(null, { status: 400 });
  }
  await connectHostedDatabase();
  return Response.json({ finalized: await finalizeDueCash() });
}
