import type { Input } from '#Adapters/Input/Input.js';
import type { Model, RankedCandidate, StepJudgment, Verdict } from '#Adapters/Model.js';
import type { Driver } from '#Browser/Driver.js';
import type { PageElement } from '#Browser/Elements.js';
import { Memory } from '#Memory.js';
import { Task } from '#Task.js';
import { Timing } from '#Timing.js';

export type Action =
    | { kind: 'done' }
    | { kind: 'click'; element: RankedCandidate }
    | { kind: 'search'; field: RankedCandidate; query: string }
    | { kind: 'scroll' }
    | { kind: 'ambiguous'; top3: RankedCandidate[] }
    | { kind: 'not_found' };

export interface StepRequest {
    goal: string;
    overall?: string;
    pick?: Picked;
    resume?: Stage;
    query?: string;
    text?: string;
    submit?: boolean;
    confirmed?: boolean;
    memory: boolean;
}

export type Picked = PageElement & { risky: Verdict };

export type LoopStatus =
    | 'likely_done'
    | 'not_found'
    | 'ambiguous'
    | 'needs_confirmation'
    | 'no_field';

/** На чём остановилось подтверждение: перед кликом или перед отправкой набранного. */
export type Stage = 'click' | 'submit';

export interface LoopResult {
    status: LoopStatus;
    top3: RankedCandidate[];
    candidates: Picked[];
    steps: string[];
    changed?: boolean;
    stage?: Stage;
}

export class Loop {
    private static readonly MAX_STEPS = 8;
    private static readonly LABEL_CHARS = 48;
    private static readonly LIST = 'SELECT';

    static decide(judgment: StepJudgment, query: string | undefined, canScroll: boolean): Action {
        if (judgment.done === 'yes') {
            return { kind: 'done' };
        }
        if (judgment.verdict === 'yes' && judgment.element) {
            return { kind: 'click', element: judgment.element };
        }
        if (judgment.verdict !== 'no') {
            return { kind: 'ambiguous', top3: judgment.top3 };
        }
        if (judgment.searchField && query) {
            return { kind: 'search', field: judgment.searchField, query };
        }
        return canScroll ? { kind: 'scroll' } : { kind: 'not_found' };
    }

    static brief({ status, top3, steps, changed }: LoopResult): string {
        const cut = (label: string) => label.slice(0, Loop.LABEL_CHARS);
        const runs: [string, number][] = [];
        for (const step of steps) {
            const last = runs.at(-1);
            if (last && last[0] === step) {
                last[1]++;
            } else {
                runs.push([step, 1]);
            }
        }
        const done = runs
            .map(([step, count]) => (count > 1 ? `${cut(step)} x${count}` : cut(step)))
            .join(', ');
        const options = top3.map(({ label, p }, i) => `${i + 1}) ${cut(label)} ${p.toFixed(2)}`);
        if (status === 'likely_done') {
            return `ok: ${done || 'already done'}${changed === false ? '; page did not change' : ''}`;
        }
        if (status === 'ambiguous') {
            return `ambiguous, repeat with pick: ${options.join('; ')}${done ? ` (${done})` : ''}`;
        }
        if (status === 'needs_confirmation') {
            return `confirm, repeat with confirmed: ${cut(top3[0]?.label ?? '')}${done ? ` (${done})` : ''}`;
        }
        if (status === 'no_field') {
            return `not typed, no text field in focus${done ? ` (${done})` : ''}`;
        }
        return `not found${done ? ` (${done})` : ''}`;
    }

    static async run(
        driver: Driver,
        input: Input,
        model: Model,
        request: StepRequest,
    ): Promise<LoopResult> {
        const memory = new Memory(request.overall ?? request.goal, request.memory);
        const timing = new Timing();
        const steps: string[] = [];
        let elements: PageElement[] = [];
        const finish = (
            status: LoopStatus,
            top3: RankedCandidate[] = [],
            changed?: boolean,
            stage?: Stage,
        ): LoopResult => ({
            status,
            top3,
            candidates: top3.flatMap(({ id, risky = 'unsure' }) => {
                const element = elements.find((candidate) => candidate.id === id);
                return element ? [{ ...element, risky }] : [];
            }),
            steps,
            ...(changed === undefined ? {} : { changed }),
            ...(stage === undefined ? {} : { stage }),
        });
        let canScroll = true;
        let query = request.query;

        // Подтверждена отправка: текст уже набран, остаётся только Enter.
        if (request.resume === 'submit') {
            elements = await driver.settle();
            await input.pressEnter();
            Loop.note(steps, memory, 'pressed Enter');
            const after = await driver.settle(true);
            return finish('likely_done', [], !Loop.same(after, elements));
        }

        for (let step = 0; step < Loop.MAX_STEPS; step++) {
            const frame = await timing.measure('settle', () => driver.settle(false, true));
            elements = Task.listed(frame, Task.BEYOND);
            // Страница ещё пуста: решать не по чему, ждём следующий кадр.
            if (elements.length === 0) {
                timing.flush({ step, action: 'empty' });
                continue;
            }
            let element: PageElement;
            let ranked: RankedCandidate;
            let risky: Verdict;

            if (request.pick) {
                const picked = Loop.sameNode(elements, request.pick);
                if (!picked) {
                    timing.flush({ step, action: 'pick' });
                    return finish('not_found');
                }
                element = picked;
                ranked = { ...picked, p: 1 };
                risky = request.pick.risky;
            } else {
                const screen = await driver.screen();
                // Мышь едет к лидеру, пока модель проверяет его вторым запросом.
                let hover: Promise<void> = Promise.resolve();
                const judgment = await timing
                    .measure('model', () =>
                        model.judgeStep(
                            request.goal,
                            elements,
                            memory.context(screen),
                            screen.title,
                            (leader) => {
                                const target = Loop.element(elements, leader);
                                if (!target.where) {
                                    hover = input.hover(target).catch(() => {});
                                }
                            },
                        ),
                    )
                    .finally(() => hover);
                const action = Loop.decide(judgment, query, canScroll);
                const log = () =>
                    timing.flush({ step, action: action.kind, tokens: judgment.tokens });

                if (action.kind === 'done') {
                    log();
                    return finish('likely_done');
                }
                if (action.kind === 'not_found') {
                    log();
                    return finish('not_found', judgment.top3);
                }
                if (action.kind === 'ambiguous') {
                    log();
                    return finish('ambiguous', action.top3);
                }
                if (action.kind === 'scroll') {
                    await timing.measure('input', () =>
                        input.scroll(Loop.scrollPoint(elements, judgment)),
                    );
                    const after = await timing.measure('scrolled', () => driver.settle(true, true));
                    canScroll = !Loop.same(after, frame);
                    Loop.note(steps, memory, 'scrolled');
                    log();
                    continue;
                }
                if (action.kind === 'search') {
                    const field = await Loop.reach(driver, Loop.element(elements, action.field));
                    if (!field) {
                        timing.flush({ step, action: 'moved' });
                        continue;
                    }
                    await timing.measure('input', async () => {
                        await input.click(field);
                        await input.type(action.query);
                    });
                    query = undefined;
                    Loop.note(steps, memory, `searched "${action.query}"`);
                    log();
                    continue;
                }
                element = Loop.element(elements, action.element);
                ranked = action.element;
                risky = action.element.risky ?? 'unsure';
                timing.mark({ tokens: judgment.tokens });
            }

            const gated = !request.confirmed;
            if (gated && risky !== 'no') {
                return finish('needs_confirmation', [ranked], undefined, 'click');
            }
            // Пока думали и вели мышь, вёрстка могла сдвинуться: перед нажатием сверяем место.
            const target = await timing.measure('click', async () => {
                const shown = await Loop.reach(driver, element);
                if (!shown) {
                    return undefined;
                }
                await input.hover(shown);
                const now = Loop.sameNode(await driver.elements(), shown);
                if (now) {
                    await input.click(now);
                }
                return now;
            });
            if (!target) {
                timing.flush({ step, action: 'moved' });
                continue;
            }
            Loop.note(steps, memory, `clicked ${element.label}`);
            const { text } = request;
            if (text !== undefined) {
                const focus = await driver.focused();
                const list = focus.tag === Loop.LIST;
                // Без поля в фокусе буквы ушли бы в страницу как горячие клавиши.
                if (!focus.editable && !list) {
                    return finish('no_field');
                }
                await input.type(text);
                Loop.note(
                    steps,
                    memory,
                    list
                        ? `selected "${(await driver.focused()).text}"`
                        : `typed ${text.length} chars`,
                );
            }
            if (request.submit) {
                if (gated) {
                    return finish('needs_confirmation', [ranked], undefined, 'submit');
                }
                await input.pressEnter();
                Loop.note(steps, memory, 'pressed Enter');
            }
            const after = await timing.measure('verify', () => driver.settle(true, true));
            timing.flush({ step, action: 'click' });
            return finish('likely_done', [], !Loop.same(after, frame));
        }
        return finish('not_found');
    }

    private static same(a: PageElement[], b: PageElement[]): boolean {
        return JSON.stringify(a) === JSON.stringify(b);
    }

    // Тот же узел страницы в новом кадре: номер узла не зависит от подписи и места.
    private static sameNode(elements: PageElement[], pick: PageElement): PageElement | undefined {
        return elements.find((element) => element.node === pick.node);
    }

    // Цель выше или ниже окна подводим к его середине; возвращает её место на экране.
    private static async reach(
        driver: Driver,
        element: PageElement,
    ): Promise<PageElement | undefined> {
        if (!element.where) {
            return element;
        }
        await driver.reveal(element.node);
        return Loop.sameNode(await driver.settle(true), element);
    }

    private static note(steps: string[], memory: Memory, step: string): void {
        steps.push(step);
        memory.record(step);
    }

    private static element(elements: PageElement[], { id }: RankedCandidate): PageElement {
        const element = elements.find((candidate) => candidate.id === id);
        if (!element) {
            throw new Error(`Loop: element ${id} is gone`);
        }
        return element;
    }

    // Колесо крутит то, что под курсором: в окне с двумя панелями центр — чужой список.
    private static scrollPoint(elements: PageElement[], judgment: StepJudgment): PageElement {
        const best = judgment.top3[0];
        const shown = elements.filter(({ where }) => !where);
        const element =
            shown.find((candidate) => candidate.id === best?.id) ?? shown[0] ?? elements[0];
        if (!element) {
            throw new Error('Loop: nothing to scroll');
        }
        return element;
    }
}
