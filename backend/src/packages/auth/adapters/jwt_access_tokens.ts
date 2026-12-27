import { errors, jwtVerify, SignJWT } from "jose";
import { UUID } from "../../../shared/identifiers/uuid.js";
import type { AuthenticatedSubject } from "../../../shared/types/authenticated_subject.js";
import type { AccessGrant } from "../auth_public.js";
import type { AccessTokens } from "../ports/access_tokens.js";
import type { AccessTokenKeys } from "./access_token_keys.js";

const ALGORITHM = "RS256";
const TOKEN_TYPE = "eyvo-at+jwt";
const ACCESS_SECONDS = 600;

export class JwtAccessTokens implements AccessTokens {
  constructor(private readonly keys: AccessTokenKeys) {}

  async issue(subject: AuthenticatedSubject, now: Date, expiresAt: Date) {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const exp = Math.min(
      issuedAt + ACCESS_SECONDS,
      Math.floor(expiresAt.getTime() / 1000),
    );
    if (exp <= issuedAt)
      throw new Error("Session has no remaining access lifetime");
    const accessToken = await new SignJWT({ sid: subject.sessionId })
      .setProtectedHeader({
        alg: ALGORITHM,
        typ: TOKEN_TYPE,
        kid: this.keys.kid,
      })
      .setIssuer(this.keys.issuer)
      .setAudience(this.keys.audience)
      .setSubject(subject.userId)
      .setIssuedAt(issuedAt)
      .setExpirationTime(exp)
      .sign(this.keys.privateKey);
    return { accessToken, expiresIn: exp - issuedAt };
  }

  async verify(token: string, now: Date): Promise<AccessGrant | null> {
    try {
      const { payload } = await jwtVerify(
        token,
        (header) => {
          if (header.typ !== TOKEN_TYPE)
            throw new errors.JWSInvalid("Invalid access type");
          const key = header.kid && this.keys.publicKeys.get(header.kid);
          if (!key) throw new errors.JWSInvalid("Unknown access key");
          return key;
        },
        {
          algorithms: [ALGORITHM],
          typ: TOKEN_TYPE,
          issuer: this.keys.issuer,
          audience: this.keys.audience,
          currentDate: now,
          requiredClaims: ["sub", "sid", "iat", "exp"],
        },
      );
      const { sub, sid, iat, exp, nbf } = payload;
      if (
        typeof sub !== "string" ||
        !UUID.test(sub) ||
        typeof sid !== "string" ||
        !UUID.test(sid) ||
        typeof iat !== "number" ||
        !Number.isSafeInteger(iat) ||
        typeof exp !== "number" ||
        !Number.isSafeInteger(exp) ||
        iat < 0 ||
        iat > Math.floor(now.getTime() / 1000) ||
        exp <= iat ||
        exp - iat > ACCESS_SECONDS ||
        (nbf !== undefined &&
          (!Number.isSafeInteger(nbf) || nbf < 0 || nbf >= exp))
      )
        return null;
      return {
        subject: { userId: sub, sessionId: sid },
        expiresAt: new Date(exp * 1000),
      };
    } catch (error) {
      if (error instanceof errors.JOSEError) return null;
      throw error;
    }
  }
}
