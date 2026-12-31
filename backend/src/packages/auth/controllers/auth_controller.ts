import type { Response } from "express";
import { authenticatedSubject } from "../../../infra/http/middlewares/authenticated_request.js";
import { invalidField } from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import { success } from "../../../infra/http/responses/success.js";
import type { AuthAuthenticateService } from "../services/auth_authenticate_service.js";
import type { AuthLogoutService } from "../services/auth_logout_service.js";
import type { AuthRefreshService } from "../services/auth_refresh_service.js";
import type { AuthRegisterService } from "../services/auth_register_service.js";
import type { SessionIndexService } from "../services/session_index_service.js";
import type { SessionRevokeService } from "../services/session_revoke_service.js";

interface AuthServices {
  readonly register: AuthRegisterService;
  readonly authenticate: AuthAuthenticateService;
  readonly refresh: AuthRefreshService;
  readonly logout: AuthLogoutService;
  readonly index: SessionIndexService;
  readonly revoke: SessionRevokeService;
}

export class AuthController {
  constructor(private readonly services: AuthServices) {}

  async register(
    res: Response,
    input: { email: string; password: string },
  ): Promise<void> {
    await this.services.register.execute(input.email, input.password);
    success(res, { received: true });
  }

  async authenticate(
    res: Response,
    input: { email: string; password: string },
  ): Promise<void> {
    const pair = await this.services.authenticate.execute(
      input.email,
      input.password,
      res.locals.requestId,
    );
    if (!pair)
      throw new HttpProblem(401, "INVALID_CREDENTIALS", "Invalid credentials");
    success(res, pair);
  }

  async refresh(res: Response, refreshToken: string): Promise<void> {
    const pair = await this.services.refresh.execute(
      refreshToken,
      res.locals.requestId,
    );
    if (!pair)
      throw new HttpProblem(
        401,
        "INVALID_REFRESH_TOKEN",
        "Invalid refresh token",
      );
    success(res, pair);
  }

  async index(
    res: Response,
    input: { limit?: number; cursor?: string },
  ): Promise<void> {
    const result = await this.services.index.execute(
      authenticatedSubject(res),
      input.limit ?? 25,
      input.cursor,
    );
    if (!result) throw invalidField("cursor", "invalid_cursor");
    success(res, result.items, {
      pagination: { nextCursor: result.nextCursor },
    });
  }

  async logout(res: Response): Promise<void> {
    await this.services.logout.execute(
      authenticatedSubject(res),
      res.locals.requestId,
    );
    res.status(204).end();
  }

  async revoke(res: Response, sessionId: string): Promise<void> {
    const { userId } = authenticatedSubject(res);
    if (
      !(await this.services.revoke.execute(
        { userId, sessionId },
        res.locals.requestId,
      ))
    ) {
      throw new HttpProblem(404, "NOT_FOUND", "Not Found");
    }
    res.status(204).end();
  }
}
