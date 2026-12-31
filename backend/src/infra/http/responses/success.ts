import type { Response } from "express";

export interface SuccessMeta {
  readonly pagination?: { readonly nextCursor: string | null };
  /** Decimal text: revisions may exceed the safe integers of JavaScript. */
  readonly revision?: string;
}

export function success(
  res: Response,
  data: unknown,
  meta: SuccessMeta = {},
): void {
  res.json({ data, meta: { requestId: res.locals.requestId, ...meta } });
}
