// The OAuth2 client comes from the Calendar module for the same reason the
// Calendar service imports it that way: the googleapis package root loads type
// definitions for every Google API and pushes tsc past its memory limit.
import { auth } from "googleapis/build/src/apis/calendar/index.js";

/**
 * "Continue with Google": Google confirms who the person is, so the logbook
 * never sees or stores a password for them.
 *
 * Uses the same OAuth client as Google Calendar (GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET) with its own redirect URI, GOOGLE_LOGIN_REDIRECT_URI,
 * which must also be listed on that client in Google Cloud.
 */

export type GoogleProfile = {
  /** Google's stable account id. */
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
};

export function isGoogleSignInConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_LOGIN_REDIRECT_URI
  );
}

function createClient() {
  return new auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_LOGIN_REDIRECT_URI
  );
}

/** Where to send the browser to sign in with Google. */
export function googleSignInUrl(state: string): string {
  return createClient().generateAuthUrl({
    scope: ["openid", "email", "profile"],
    state,
    // Lets someone with several Google accounts choose which one to use.
    prompt: "select_account",
  });
}

/**
 * Trade the code Google sent back for the person's verified identity.
 *
 * The ID token is checked against our client id, so a token Google issued to
 * some other app cannot be replayed here.
 */
export async function exchangeGoogleCode(code: string): Promise<GoogleProfile> {
  const client = createClient();
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new Error("Google did not return an ID token");

  const ticket = await client.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_CLIENT_ID,
  });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email) throw new Error("Google's ID token has no account id or email");

  return {
    sub: payload.sub,
    email: payload.email,
    emailVerified: payload.email_verified === true,
    name: payload.name ?? null,
  };
}
