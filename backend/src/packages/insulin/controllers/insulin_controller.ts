import type { Response } from "express";
import { authenticatedSubject } from "../../../infra/http/middlewares/authenticated_request.js";
import { invalidField } from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import { success } from "../../../infra/http/responses/success.js";
import type { InsulinAdministrationEntry } from "../models/insulin_administration.js";
import type { InsulinCreateService } from "../services/insulin_create_service.js";
import type { InsulinIndexService } from "../services/insulin_index_service.js";

interface InsulinServices {
  readonly create: InsulinCreateService;
  readonly index: InsulinIndexService;
}

interface IndexInput {
  readonly limit: number;
  readonly cursor?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export class InsulinController {
  constructor(private readonly services: InsulinServices) {}

  async create(
    res: Response,
    key: string,
    entry: InsulinAdministrationEntry,
  ): Promise<void> {
    const result = await this.services.create.execute(
      authenticatedSubject(res).userId,
      key,
      entry,
    );
    if (result.status === "key_reused") {
      throw new HttpProblem(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "Idempotency key reused",
      );
    }
    if (result.status === "external_id_conflict") {
      throw new HttpProblem(
        409,
        "EXTERNAL_ID_CONFLICT",
        "External identifier conflict",
      );
    }
    if (result.status === "not_yet_administered") {
      throw invalidField("administeredAt", "future_instant");
    }
    res.status(201);
    success(res, result.administration);
  }

  async index(res: Response, input: IndexInput): Promise<void> {
    const result = await this.services.index.execute(
      {
        ownerId: authenticatedSubject(res).userId,
        limit: input.limit,
        from: input.from ?? null,
        to: input.to ?? null,
      },
      input.cursor,
    );
    if (!result) throw invalidField("cursor", "invalid_cursor");
    success(res, result.items, {
      pagination: { nextCursor: result.nextCursor },
    });
  }
}
