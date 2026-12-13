export class DependencyUnavailable extends Error {
  constructor(options?: ErrorOptions) {
    super("Dependency unavailable", options);
  }
}
