export type ExtractionJobHandler = (jobId: string, attempt: number, maxAttempts: number) => Promise<void>;

export abstract class ExtractionQueue {
  protected handler?: ExtractionJobHandler;

  setHandler(handler: ExtractionJobHandler) {
    this.handler = handler;
  }

  abstract enqueue(jobId: string): Promise<void>;
}
