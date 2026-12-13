import { randomBytes } from "node:crypto";
import argon2 from "argon2";
import { DependencyUnavailable } from "../../../shared/errors/dependency_unavailable.js";
import type { PasswordHasher } from "../ports/password_hasher.js";

const PARAMETERS = {
  type: argon2.argon2id,
  version: 0x13,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};
const MAX_CONCURRENT = 4;
const MAX_WAITING = 16;

export class ArgonPasswordHasher implements PasswordHasher {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  private constructor(private readonly dummyHash: string) {}

  static async create(): Promise<ArgonPasswordHasher> {
    const dummyHash = await argon2.hash(
      randomBytes(32).toString("base64url"),
      PARAMETERS,
    );
    return new ArgonPasswordHasher(dummyHash);
  }

  hash(password: string): Promise<string> {
    return this.withSlot(() => argon2.hash(password, PARAMETERS));
  }

  async verify(password: string, hash: string | null): Promise<boolean> {
    const valid = await this.withSlot(() =>
      argon2.verify(hash ?? this.dummyHash, password),
    );
    return hash !== null && valid;
  }

  private async withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < MAX_CONCURRENT) {
      this.running++;
    } else {
      if (this.waiting.length >= MAX_WAITING) throw new DependencyUnavailable();
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    try {
      return await work();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
