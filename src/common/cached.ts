// One value, built once and kept until a restart
export class Cached<T> {
  private value: Promise<T> | null = null;

  constructor(private readonly build: () => Promise<T>) {}

  // Concurrent callers share one build
  get(): Promise<T> {
    this.value ??= this.build().catch((error: unknown) => {
      // A failed build keeps nothing; the next retries
      this.value = null;
      throw error;
    });
    return this.value;
  }
}
