import { Resolver } from "node:dns/promises";
import { parsePhoneNumberFromString } from "libphonenumber-js/mobile";
import { z } from "zod";

export const mobileNumberMessage =
  "Enter a valid Philippine mobile number, like 09171234567.";
export const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email());
export const contactEmail = emailAddress.refine((email) => {
  const [mailbox, domain] = email.split("@");
  return (
    mailbox.length <= 64 &&
    domain
      .split(".")
      .every((label) => label.length <= 63 && !label.endsWith("-"))
  );
}, "Enter a valid email address.");
export const philippineMobile = z
  .string()
  .trim()
  .max(24)
  .transform((value, ctx) => {
    const digits = value.replace(/[ ().-]/g, "");
    const international = digits.startsWith("63") ? `+${digits}` : digits;
    const number = /^(?:0|\+63)[89]\d{9}$/.test(international)
      ? parsePhoneNumberFromString(international, {
          defaultCountry: "PH",
          extract: false,
        })
      : undefined;
    if (number?.country === "PH" && number.isValid())
      return `0${number.nationalNumber}`;
    ctx.addIssue({ code: "custom", message: mobileNumberMessage });
    return z.NEVER;
  });

const mailDns = new Resolver({ timeout: 1200, tries: 1 });
const missingDnsRecord = (error) =>
  ["ENODATA", "ENOTFOUND"].includes(error.code);

async function resolveOverHttps(domain, type) {
  const query = new URL("https://dns.google/resolve");
  query.search = new URLSearchParams({
    name: domain,
    type: String(type),
    edns_client_subnet: "0.0.0.0/0",
  }).toString();
  const response = await fetch(query, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error("DNS request failed");
  const result = await response.json();
  if (result.Status === 3)
    throw Object.assign(new Error("Domain not found"), { code: "ENOTFOUND" });
  if (result.Status !== 0 || result.TC) throw new Error("DNS lookup failed");
  return (result.Answer ?? []).filter((record) => record.type === type);
}

const httpsDns = {
  async resolveMx(domain) {
    return (await resolveOverHttps(domain, 15)).map(({ data }) => ({
      exchange: data.split(/\s+/)[1],
    }));
  },
  resolve4: (domain) => resolveOverHttps(domain, 1),
  resolve6: (domain) => resolveOverHttps(domain, 28),
};

async function domainCanReceiveMail(domain, dns) {
  let mx;
  try {
    mx = await dns.resolveMx(domain);
  } catch (error) {
    if (error.code === "ENOTFOUND") return false;
    if (!missingDnsRecord(error)) throw error;
    mx = [];
  }
  // A null MX explicitly declines mail. Domains without MX can use their host address.
  if (mx.length) return mx.some(({ exchange }) => exchange && exchange !== ".");
  const addresses = await Promise.allSettled([
    dns.resolve4(domain),
    dns.resolve6(domain),
  ]);
  if (
    addresses.some(
      (result) => result.status === "fulfilled" && result.value.length,
    )
  )
    return true;
  const unavailable = addresses.find(
    (result) =>
      result.status === "rejected" && !missingDnsRecord(result.reason),
  );
  if (unavailable) throw unavailable.reason;
  return false;
}

export async function emailCanReceiveMail(email, dns) {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (dns) return domainCanReceiveMail(domain, dns);
  try {
    return await domainCanReceiveMail(domain, mailDns);
  } catch {
    // Some networks block raw DNS requests from Node. Retry only the domain over HTTPS.
    return domainCanReceiveMail(domain, httpsDns);
  }
}

export async function requireMailDomain(email, checkEmailDomain) {
  let canReceiveMail;
  try {
    canReceiveMail = await checkEmailDomain(email);
  } catch {
    throw Object.assign(
      new Error("Couldn’t check the email address. Try again."),
      { status: 503 },
    );
  }
  if (!canReceiveMail)
    throw Object.assign(
      new Error(
        "This email domain can’t receive mail. Check the email address.",
      ),
      { status: 400 },
    );
}
