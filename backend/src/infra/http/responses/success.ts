import type { Response } from "express";

export function success(
  res: Response,
  data: unknown,
  pagination?: { nextCursor: string | null },
): void {
  res.json({
    data,
    meta: {
      requestId: res.locals.requestId,
      ...(pagination && { pagination }),
    },
  });
}
