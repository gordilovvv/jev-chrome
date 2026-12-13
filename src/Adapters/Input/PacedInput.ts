import type { Input } from '#Adapters/Input/Input.js';
import type { Point } from '#Human/Mouse.js';
import { Pace } from '#Human/Pace.js';
import { sleep } from '#Lib/Sleep.js';

/**
 * Действия идут по одному и с паузой между собой, как у человека:
 * следующее начинается только после конца предыдущего.
 */
export class PacedInput implements Input {
    private queue: Promise<unknown> = Promise.resolve();
    private endedAt = 0;
    private poised = false;

    constructor(private readonly input: Input) {}

    /** Наведение — начало клика: после него нажатие идёт без паузы. */
    hover(target: Point): Promise<void> {
        return this.act(async () => {
            await this.input.hover(target);
            this.poised = true;
        });
    }

    click(target: Point): Promise<void> {
        return this.act(() => this.input.click(target));
    }

    type(text: string): Promise<void> {
        return this.act(() => this.input.type(text));
    }

    pressEnter(): Promise<void> {
        return this.act(() => this.input.pressEnter());
    }

    scroll(at: Point, up = false): Promise<void> {
        return this.act(() => this.input.scroll(at, up));
    }

    private act(work: () => Promise<void>): Promise<void> {
        const run = this.queue.then(async () => {
            const wait = this.poised ? 0 : this.endedAt + Pace.gapMs() - performance.now();
            this.poised = false;
            if (wait > 0) {
                await sleep(wait);
            }
            try {
                await work();
            } finally {
                this.endedAt = performance.now();
            }
        });
        this.queue = run.catch(() => {});
        return run;
    }
}
