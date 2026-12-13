import type { StepContext } from '#Adapters/Model.js';

export class Memory {
    private static readonly LAST_STEPS = 5;

    private steps: string[] = [];

    constructor(
        private readonly overall: string,
        private readonly enabled: boolean,
    ) {}

    record(step: string): void {
        this.steps.push(step);
    }

    context(screen: StepContext['screen']): StepContext | null {
        if (!this.enabled) {
            return null;
        }
        return { overall: this.overall, stepsDone: this.steps.slice(-Memory.LAST_STEPS), screen };
    }
}
