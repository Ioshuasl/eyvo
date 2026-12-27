import type { XdripSource } from "../ports/glucose_source.js";

export class GlucoseSourceIndexService {
  constructor(
    private readonly index: (ownerId: string) => Promise<XdripSource[]>,
  ) {}

  async execute(ownerId: string) {
    return (await this.index(ownerId)).map((source) => ({
      id: source.id,
      kind: "xdrip" as const,
      createdAt: source.createdAt.toISOString(),
      credentialCreatedAt: source.credentialCreatedAt?.toISOString() ?? null,
    }));
  }
}
