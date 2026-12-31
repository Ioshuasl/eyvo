import type { Clock } from "../../../shared/types/clock.js";
import { presentAdministration } from "../models/insulin_administration.js";
import type {
  CursorScope,
  IndexAdministrations,
  InsulinCursor,
} from "../ports/insulin_page.js";

export class InsulinIndexService {
  constructor(
    private readonly indexAdministrations: IndexAdministrations,
    private readonly cursors: InsulinCursor,
    private readonly clock: Clock,
  ) {}

  /** Returns null when the cursor is invalid, expired or of another scope. */
  async execute(scope: CursorScope, cursor?: string) {
    const now = this.clock();
    const after = cursor ? this.cursors.decode(cursor, scope, now) : null;
    if (cursor && !after) return null;
    const administrations = await this.indexAdministrations(
      scope,
      scope.limit + 1,
      after,
    );
    const page = administrations.slice(0, scope.limit);
    const last = page.at(-1);
    return {
      items: page.map(presentAdministration),
      nextCursor:
        last && administrations.length > scope.limit
          ? this.cursors.encode(last, scope, now)
          : null,
    };
  }
}
