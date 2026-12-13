import type { Response } from "express";
import {
  authenticatedSubject,
  unauthenticated,
} from "../../../infra/http/middlewares/authenticated_request.js";
import { success } from "../../../infra/http/responses/success.js";
import type { UserShowService } from "../services/user_show_service.js";

export class UserController {
  constructor(private readonly showUser: UserShowService) {}

  async show(res: Response): Promise<void> {
    const profile = await this.showUser.execute(
      authenticatedSubject(res).userId,
    );
    if (!profile) throw unauthenticated();
    success(res, profile);
  }
}
