import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Paths } from '#Paths.js';

export class Timing {
    private readonly file = join(Paths.LOGS, `${Date.now()}.jsonl`);
    private marks: Record<string, number> = {};
    private extra: Record<string, unknown> = {};

    constructor() {
        mkdirSync(Paths.LOGS, { recursive: true });
    }

    async measure<T>(name: string, work: () => Promise<T>): Promise<T> {
        const startedAt = performance.now();
        const result = await work();
        this.marks[name] = Math.round(performance.now() - startedAt);
        return result;
    }

    mark(extra: Record<string, unknown>): void {
        this.extra = extra;
    }

    flush(step: Record<string, unknown>): void {
        appendFileSync(
            this.file,
            `${JSON.stringify({ ...this.extra, ...step, ms: this.marks })}\n`,
        );
        this.marks = {};
        this.extra = {};
    }
}
