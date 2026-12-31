import type { Response } from "express";

export interface SuccessMeta {
  readonly pagination?: { readonly nextCursor: string | null };
  /** Decimal text: revisions may exceed the safe integers of JavaScript. */
  readonly revision?: string;
  /** Decimal text: revision observed while reading a synchronization page. */
  readonly currentRevision?: string;
  /** Cursor of the next synchronization round; null before the last page. */
  readonly checkpoint?: string | null;
}

export function success(
  res: Response,
  data: unknown,
  meta: SuccessMeta = {},
): void {
  res.json({ data, meta: { requestId: res.locals.requestId, ...meta } });
}
