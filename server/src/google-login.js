import { createHash, randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import jwt from "jsonwebtoken";
import { GoogleLoginTicket, User } from "./models.js";
import { contactEmail } from "./contact-validation.js";

const random = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const stateCookie = "paprint-google-state";
const ticketCookie = "paprint-google-ticket";
const stateAudience = "paprint-google-login";
const nativeReturn = "paprint://google-auth";
const fail = (status, message) => Object.assign(new Error(message), { status });

function cookie(req, name) {
  return req.headers.cookie?.match(
    new RegExp(`(?:^|;\\s*)${name}=([^;]+)`),
  )?.[1];
}

export function googleLoginSettings(env = process.env) {
  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET ||
    !env.GOOGLE_REDIRECT_URI
  )
    return;
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_REDIRECT_URI,
    webOrigin: env.GOOGLE_WEB_ORIGIN,
  };
}

export function installGoogleLogin(app, { secret, google, limit, issue }) {
  const redirectUri = google && new URL(google.redirectUri);
  const webOrigin =
    redirectUri && new URL(google.webOrigin || redirectUri.origin).origin;
  const oauth =
    google &&
    (google.client ??
      new OAuth2Client(google.clientId, google.clientSecret, redirectUri.href));
  const cookieOptions = {
    httpOnly: true,
    secure: redirectUri?.protocol === "https:",
    sameSite: "lax",
  };
  const stateOptions = { ...cookieOptions, path: "/api/auth/google" };
  const ticketOptions = { ...cookieOptions, path: "/api/auth/google/session" };

  app.get("/api/auth/google", (_req, res) =>
    res.set("Cache-Control", "no-store").json({ enabled: Boolean(oauth) }),
  );
  app.get("/api/auth/google/start", limit, (req, res) => {
    if (!oauth)
      throw fail(503, "Google sign-in is being set up. Try again later.");
    const nativeChallenge = req.query.native;
    if (
      nativeChallenge !== undefined &&
      (typeof nativeChallenge !== "string" ||
        !/^[a-f\d]{64}$/.test(nativeChallenge))
    )
      throw fail(400, "Could not start Google sign-in.");
    const nonce = random();
    const csrf = random();
    const verifier = random();
    const state = jwt.sign({ nonce, csrf, nativeChallenge }, secret, {
      audience: stateAudience,
      expiresIn: "10m",
      algorithm: "HS256",
    });
    const url = oauth.generateAuthUrl({
      scope: ["openid", "email", "profile"],
      state,
      // Google returns this value in the signed ID token.
      nonce,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    res
      .set("Cache-Control", "no-store")
      .cookie(stateCookie, `${csrf}.${verifier}`, {
        ...stateOptions,
        maxAge: 600_000,
      })
      .redirect(url);
  });

  app.get("/api/auth/google/callback", limit, async (req, res) => {
    if (!oauth)
      throw fail(503, "Google sign-in is being set up. Try again later.");
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    let state;
    try {
      state = jwt.verify(req.query.state, secret, {
        audience: stateAudience,
        algorithms: ["HS256"],
      });
    } catch {
      return res.redirect(`${webOrigin}/login?google=retry`);
    }
    const [csrf, verifier] = (cookie(req, stateCookie) || "").split(".");
    if (csrf !== state.csrf || !/^[a-zA-Z0-9_-]{43}$/.test(verifier ?? ""))
      return res.redirect(`${webOrigin}/login?google=retry`);
    res.clearCookie(stateCookie, stateOptions);
    const returnUrl = state.nativeChallenge
      ? nativeReturn
      : `${webOrigin}/login`;
    if (req.query.error || typeof req.query.code !== "string")
      return res.redirect(`${returnUrl}?google=cancelled`);
    try {
      const { tokens } = await oauth.getToken({
        code: req.query.code,
        codeVerifier: verifier,
      });
      const identity = (
        await oauth.verifyIdToken({
          idToken: tokens.id_token,
          audience: google.clientId,
        })
      ).getPayload();
      if (!identity?.sub || identity.nonce !== state.nonce)
        return res.redirect(`${returnUrl}?google=retry`);
      const email = contactEmail.safeParse(identity?.email);
      if (
        !email.success ||
        !identity.email_verified ||
        !(email.data.endsWith("@gmail.com") || identity.hd)
      )
        return res.redirect(`${returnUrl}?google=email`);
      const ticket = random();
      await GoogleLoginTicket.create({
        _id: hash(ticket),
        subject: identity.sub,
        email: email.data,
        nativeChallenge: state.nativeChallenge,
        expiresAt: new Date(Date.now() + 300_000),
      });
      if (state.nativeChallenge)
        return res.redirect(`${returnUrl}?google=complete&ticket=${ticket}`);
      return res
        .cookie(ticketCookie, ticket, { ...ticketOptions, maxAge: 300_000 })
        .redirect(`${returnUrl}?google=complete`);
    } catch {
      return res.redirect(`${returnUrl}?google=retry`);
    }
  });

  app.post("/api/auth/google/session", limit, async (req, res) => {
    if (!oauth || !req.is("application/json"))
      throw fail(400, "Start Google sign-in again.");
    const native = req.body?.ticket !== undefined;
    const ticket = native ? req.body.ticket : cookie(req, ticketCookie);
    if (typeof ticket !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(ticket))
      throw fail(401, "Google sign-in expired. Try again.");
    let nativeChallenge;
    if (native) {
      const verifier = req.body.verifier;
      if (
        typeof verifier !== "string" ||
        !/^[a-zA-Z0-9_-]{43,128}$/.test(verifier)
      )
        throw fail(401, "Start Google sign-in again.");
      nativeChallenge = hash(verifier);
    } else {
      if (req.get("Origin") !== webOrigin)
        throw fail(403, "Start Google sign-in again.");
      res.clearCookie(ticketCookie, ticketOptions);
    }
    res.set("Cache-Control", "no-store");
    const credential = await GoogleLoginTicket.findOneAndDelete({
      _id: hash(ticket),
      nativeChallenge: native ? nativeChallenge : { $exists: false },
      expiresAt: { $gt: new Date() },
    });
    if (!credential) throw fail(401, "Google sign-in expired. Try again.");
    await User.init();
    let user = await User.findOne({ googleSubject: credential.subject });
    if (!user) {
      try {
        user = await User.create({
          email: credential.email,
          googleSubject: credential.subject,
          accountType: "customer",
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        user = await User.findOne({ googleSubject: credential.subject });
        if (!user)
          throw fail(
            409,
            "This email belongs to an existing PaPrint account. Contact PaPrint for help signing in.",
          );
      }
    }
    await issue(user, res);
  });
}
