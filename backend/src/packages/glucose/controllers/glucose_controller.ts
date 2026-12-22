import type { Response } from "express";
import { authenticatedSubject } from "../../../infra/http/middlewares/authenticated_request.js";
import { invalidField } from "../../../infra/http/middlewares/identity_input.js";
import { HttpProblem } from "../../../infra/http/responses/http_problem.js";
import { success } from "../../../infra/http/responses/success.js";
import type { GlucoseMeasurement } from "../models/glucose_reading.js";
import type { GlucoseCreateService } from "../services/glucose_create_service.js";
import type { GlucoseIndexService } from "../services/glucose_index_service.js";

interface GlucoseServices {
  readonly create: GlucoseCreateService;
  readonly index: GlucoseIndexService;
}

interface IndexInput {
  readonly limit: number;
  readonly cursor?: string;
  readonly from?: Date;
  readonly to?: Date;
}

export class GlucoseController {
  constructor(private readonly services: GlucoseServices) {}

  async create(
    res: Response,
    key: string,
    measurement: GlucoseMeasurement,
  ): Promise<void> {
    const result = await this.services.create.execute(
      authenticatedSubject(res).userId,
      key,
      measurement,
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
    res.status(201);
    success(res, result.reading);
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
    success(res, result.items, { nextCursor: result.nextCursor });
  }
}
