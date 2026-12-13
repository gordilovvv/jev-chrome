import type { Input } from '#Adapters/Input/Input.js';
import { TaskQuestions } from '#Adapters/Jev/TaskQuestions.js';
import type { RankedAction, TaskJudgment, TaskModel } from '#Adapters/Model.js';
import type { Driver } from '#Browser/Driver.js';
import type { PageElement } from '#Browser/Elements.js';
import { sleep } from '#Lib/Sleep.js';
import { Reader } from '#Reader.js';
import { Timing } from '#Timing.js';

/** Что сервер предложил большой модели в прошлом ответе и ждёт от неё. */
export interface Offer {
    kind: 'choose' | 'confirm' | 'dialog';
    action: string;
    candidates: PageElement[];
}

export interface Job {
    task: string;
    values: Record<string, string>;
    read?: string;
    steps: string[];
    /** Строки, появившиеся на странице после последнего шага. */
    fresh?: string;
    offer: Offer | null;
}

export type Reply =
    | { kind: 'go' }
    | { kind: 'yes' }
    | { kind: 'no' }
    | { kind: 'value'; key: string; value: string }
    | { kind: 'act'; action: string; candidate?: PageElement };

export interface Hands {
    driver: Driver;
    input: Input;
}

export interface TaskTools extends Hands {
    model: TaskModel;
    /** Клик открыл новую вкладку — возвращает руки в ней, иначе null. */
    follow?: () => Promise<Hands | null>;
    textChars?: number;
    /** Сколько ближайших элементов за краем окна показывать модели. */
    beyond?: number;
}

/**
 * Задачу ведёт модель: на шаг один запрос — что делать и на каком элементе.
 * Код исполняет ответ и применяет пороги; при сомнении возвращает вопрос большой модели.
 */
export class Task {
    static readonly TEXT_CHARS = 800;
    static readonly BEYOND = 20;

    private static readonly YES = 0.7;
    private static readonly NO = 0.3;
    // «Готово» — отдельный вопрос да/нет: в прогонах при 0,5–0,69 страница была готова 26 раз из 26.
    private static readonly FINISHED = 0.5;
    private static readonly IRREVERSIBLE = 0.2;
    private static readonly MAX_STEPS = 20;
    private static readonly MAX_OPTIONS = 255;
    private static readonly STEPS_SHOWN = 8;
    private static readonly LABEL_CHARS = 60;
    private static readonly TITLE_CHARS = 80;
    private static readonly TYPED_CHARS = 80;
    private static readonly READ_CHARS = 400;
    private static readonly WAIT_MS = 700;
    // Нативный список: значение в нём выбирают клавишами, по первым буквам.
    private static readonly LIST = 'SELECT';
    // В пробе с этой записью «готово» после отправки сообщения дал 8 раз из 8, без неё 0 из 14.
    private static readonly FRESH_LINES = 10;
    private static readonly FRESH_CHARS = 400;
    private static readonly UNTARGETED = [
        'enter',
        'scroll_down',
        'scroll_up',
        'back',
        'wait',
        'finished',
    ];
    private static readonly ANSWERS =
        'number | action number | enter | scroll_down | scroll_up | back | finished | key=value | yes | no | go';

    static start(task: string, values: Record<string, string>, read?: string): Job {
        return { task, values, steps: [], offer: null, ...(read ? { read } : {}) };
    }

    /** Разбор ответа большой модели. Строка — ошибка: непонятый ответ не превращается в «продолжай». */
    static parse(answer: string, job: Job): Reply | string {
        const text = answer.trim();
        const { offer } = job;
        if (text === 'go') {
            return { kind: 'go' };
        }
        if (text === 'yes' || text === 'no') {
            return offer && offer.kind !== 'choose' ? { kind: text } : 'nothing to confirm';
        }
        const [, name = '', number = ''] = /^(?:([^=]+?)\s+)?(\d+)$/.exec(text) ?? [];
        if (number) {
            const candidate = offer?.kind === 'choose' ? offer.candidates[+number - 1] : undefined;
            if (!candidate) {
                return `no option ${number}`;
            }
            const action = name || 'click';
            return Task.targeted(action, job) ? { kind: 'act', action, candidate } : Task.bad(text);
        }
        if (Task.UNTARGETED.includes(text)) {
            return { kind: 'act', action: text };
        }
        const cut = text.indexOf('=');
        if (cut > 0) {
            return { kind: 'value', key: text.slice(0, cut).trim(), value: text.slice(cut + 1) };
        }
        return Task.bad(text);
    }

    static async run(tools: TaskTools, job: Job, reply: Reply = { kind: 'go' }): Promise<string> {
        try {
            return await Task.drive(tools, job, reply);
        } catch (error) {
            // Диалог страницы может открыться посреди шага: страница замолкает, это не сбой.
            const { dialog } = tools.driver;
            if (dialog === null) {
                throw error;
            }
            return Task.asks(job, dialog);
        }
    }

    private static asks(job: Job, dialog: string): string {
        job.offer = { kind: 'dialog', action: '', candidates: [] };
        return `dialog: "${dialog.slice(0, Task.TYPED_CHARS)}"`;
    }

    private static async drive(tools: TaskTools, job: Job, reply: Reply): Promise<string> {
        const { model } = tools;
        let hands: Hands = tools;
        const timing = new Timing();
        const offer = job.offer;
        job.offer = null;
        let forced: { action: string; candidate?: PageElement } | undefined;
        let confirmed = false;
        // Кадр после действия уже устоялся: следующий шаг начинает с него, не дожидаясь заново.
        let frame: PageElement[] | undefined;

        if (reply.kind === 'value') {
            job.values = { ...job.values, [reply.key]: reply.value };
        }
        if (reply.kind === 'act') {
            forced = reply;
        }
        if (offer?.kind === 'dialog' && (reply.kind === 'yes' || reply.kind === 'no')) {
            await hands.driver.answerDialog(reply.kind === 'yes');
            job.steps.push(`${reply.kind === 'yes' ? 'accepted' : 'dismissed'} the page dialog`);
        } else if (reply.kind === 'no') {
            return Task.line(hands.driver, job, 'stopped');
        } else if (reply.kind === 'yes' && offer) {
            const [candidate] = offer.candidates;
            forced = { action: offer.action, ...(candidate ? { candidate } : {}) };
            confirmed = true;
        }

        for (let step = 0; step < Task.MAX_STEPS; step++) {
            const { driver } = hands;
            if (driver.dialog !== null) {
                return Task.asks(job, driver.dialog);
            }
            const elements =
                frame ?? (await timing.measure('settle', () => driver.settle(step > 0, true)));
            frame = undefined;
            const screen = await driver.screen();

            let action: string;
            let element: PageElement | undefined;
            let shownText: string | undefined;
            if (forced) {
                action = forced.action;
                element = forced.candidate && Task.same(elements, forced.candidate);
                if (forced.candidate && !element) {
                    return Task.line(driver, job, 'lost', 'the chosen element is gone');
                }
                forced = undefined;
            } else {
                const listed = Task.listed(elements, tools.beyond ?? Task.BEYOND);
                shownText = await driver.visibleText();
                const text = Task.middleCut(shownText, tools.textChars ?? Task.TEXT_CHARS);
                const judgment = await timing.measure('model', () =>
                    model.judgeTask({
                        task: job.task,
                        values: job.values,
                        screen,
                        text,
                        elements: listed.map((item) => ({ id: item.node, label: Task.seen(item) })),
                        stepsDone: Task.history(job),
                    }),
                );
                timing.mark({ tokens: judgment.tokens });
                const decision = Task.decide(judgment, job, confirmed);
                const candidates = judgment.targets.flatMap(({ id }) => {
                    const found = listed.find(({ node }) => node === id);
                    return found ? [found] : [];
                });
                if (decision.kind === 'return') {
                    timing.flush({ step, action: decision.status });
                    if (decision.offer) {
                        job.offer = { kind: decision.offer, action: decision.action, candidates };
                    }
                    const note = decision.note(
                        candidates.map((item) => Task.cut(Task.told(item, listed))),
                    );
                    const typed =
                        decision.offer === 'confirm'
                            ? ` | typed: ${(await driver.focused()).text.slice(-Task.TYPED_CHARS)}`
                            : '';
                    return Task.line(driver, job, decision.status, `${note}${typed}`, model);
                }
                action = decision.action;
                [element] = candidates;
            }
            confirmed = false;

            if (action === 'finished') {
                return Task.line(driver, job, 'done', '', model);
            }
            const textBefore = shownText ?? (await driver.visibleText());
            job.fresh = '';
            try {
                await timing.measure('act', () => Task.act(hands, job, action, element, elements));
            } catch (error) {
                // Действие открыло диалог страницы: она перестала отвечать, это не сбой.
                if (driver.dialog === null) {
                    throw error;
                }
                job.steps.push('the action opened a page dialog');
                continue;
            }
            const moved = await tools.follow?.();
            if (moved) {
                hands = moved;
                await hands.driver.loaded();
                job.steps.push('the click opened a new tab; now on that tab');
            } else if (action !== 'wait' && driver.dialog === null) {
                const after = await timing.measure('after', () => driver.settle(true, true));
                const same =
                    driver.dialog === null &&
                    Task.key(after) === Task.key(elements) &&
                    (await driver.screen()).url === screen.url;
                const last = job.steps.pop();
                if (last !== undefined) {
                    job.steps.push(same ? `${last}; page did not change` : last);
                }
                if (!same && driver.dialog === null) {
                    job.fresh = Task.fresh(textBefore, await driver.visibleText());
                }
                frame = after;
            }
            timing.flush({ step, action: Task.kind(action) });
        }
        return Task.line(hands.driver, job, 'lost', `limit, ${Task.MAX_STEPS} steps in one call`);
    }

    /** Таблица «ответ модели → действие». Пороги — единственное, что код решает сам. */
    private static decide(
        { actions, targets, finished }: TaskJudgment,
        job: Job,
        confirmed: boolean,
    ):
        | { kind: 'act'; action: string }
        | {
              kind: 'return';
              status: string;
              action: string;
              offer?: Offer['kind'];
              note: (labels: string[]) => string;
          } {
        const [top = { name: 'wait', p: 0 }] = actions;
        const [target] = targets;
        const doable =
            actions.find(({ name }) => Task.targeted(name, job))?.name ??
            (top.name === 'enter' ? 'enter' : 'click');
        const numbered = (labels: string[]) =>
            labels.map((label, index) => `${index + 1}) ${label}`).join('; ');
        // Большая модель видит, между чем модель шага колеблется; «готово» — если оно не исключено.
        const maybeDone: RankedAction[] =
            finished > Task.NO ? [{ name: 'finished', p: finished }] : [];
        const ranked = (list: RankedAction[]) =>
            [...maybeDone, ...list.slice(0, 2)]
                .map(({ name, p }) => `${name} ${p.toFixed(2)}`)
                .join(', ');

        // «Готово» раньше «необратимого»: когда итог уже на странице, подтверждать нечего.
        if (finished >= Task.FINISHED) {
            return { kind: 'act', action: 'finished' };
        }
        const irreversible = actions.find(({ name }) => name === 'irreversible')?.p ?? 0;
        if (!confirmed && irreversible >= Task.IRREVERSIBLE) {
            const action = top.name === 'enter' ? 'enter' : doable;
            return {
                kind: 'return',
                status: 'confirm',
                action,
                offer: 'confirm',
                note: ([label = '']) => `${action} ${action === 'enter' ? '' : label}`.trim(),
            };
        }
        const action = top.name === 'irreversible' ? doable : top.name;
        const needsTarget = Task.targeted(action, job);
        const unsure = top.p < Task.YES || (needsTarget && (!target || target.p < Task.YES));
        if (unsure) {
            return {
                kind: 'return',
                status: 'choose',
                action: doable,
                offer: 'choose',
                note: (labels) => [ranked(actions), numbered(labels)].filter(Boolean).join(' | '),
            };
        }
        if (action === 'ask_value') {
            return {
                kind: 'return',
                status: 'need_value',
                action: doable,
                note: ([label = '']) => (target && target.p >= Task.YES ? label : ''),
            };
        }
        if (action === 'blocked' || action === 'stuck') {
            return {
                kind: 'return',
                status: action === 'stuck' ? 'lost' : 'blocked',
                action: doable,
                offer: 'choose',
                note: (labels) => (action === 'stuck' ? `stuck | ${numbered(labels)}` : ''),
            };
        }
        return { kind: 'act', action };
    }

    private static async act(
        { driver, input }: Hands,
        job: Job,
        action: string,
        element: PageElement | undefined,
        elements: PageElement[],
    ): Promise<void> {
        const { steps } = job;
        if (action === 'wait') {
            await sleep(Task.WAIT_MS);
            return;
        }
        if (action === 'enter') {
            await input.pressEnter();
            steps.push('pressed Enter in the focused field');
            return;
        }
        if (action === 'back') {
            await driver.back();
            steps.push('went back to the previous page');
            return;
        }
        if (action === 'scroll_down' || action === 'scroll_up') {
            // Колесо крутит то, что под курсором: целимся в то, что модель выбрала, если оно на экране.
            const shown = elements.filter(({ where }) => !where);
            const at = element && !element.where ? element : shown[Math.floor(shown.length / 2)];
            if (!at) {
                steps.push('could not scroll: nothing on the screen');
                return;
            }
            await input.scroll(at, action === 'scroll_up');
            steps.push(action === 'scroll_down' ? 'scrolled down' : 'scrolled up');
            return;
        }
        if (!element) {
            steps.push('no element to click');
            return;
        }
        const label = Task.cut(element.label);
        let target: PageElement | undefined = element;
        if (target.where) {
            await driver.reveal(target.node);
            target = Task.same(await driver.settle(true, true), target);
        }
        // Пока думали, вёрстка могла сдвинуться: перед нажатием берём место заново.
        // Мышь к цели заранее не ведём: наведение само меняет страницу (подсказки, меню).
        if (target && !target.where) {
            target = Task.same(await driver.elements(), target);
        }
        if (!target || target.where) {
            steps.push(`could not reach ${label}: it moved or left the screen`);
            return;
        }
        await input.click(target);
        if (!action.startsWith(TaskQuestions.TYPE)) {
            steps.push(`clicked ${label}`);
            return;
        }
        const key = action.slice(TaskQuestions.TYPE.length);
        const text = job.values[key] ?? '';
        await driver.settle(true);
        const focus = await driver.focused();
        const list = focus.tag === Task.LIST;
        // Без поля в фокусе буквы ушли бы в страницу как горячие клавиши.
        if (!focus.editable && !list) {
            steps.push(`clicked ${label}; no text field took focus, values.${key} was not typed`);
            return;
        }
        if (focus.text && !list) {
            await driver.selectFocused();
        }
        await input.type(text);
        const shown = (await driver.focused()).text;
        const matches = list
            ? shown.toLowerCase().includes(text.trim().toLowerCase())
            : shown.includes(text);
        const differs = matches ? '' : `; the field now shows "${Task.cut(shown)}"`;
        steps.push(`typed values.${key} into ${label}${differs}`);
    }

    /** Строка ответа большой модели: статус, пояснение, сколько сделано, где оказались. */
    private static async line(
        driver: Driver,
        job: Job,
        status: string,
        note = '',
        model?: TaskModel,
    ): Promise<string> {
        // На вопрос «выбери» большая модель отвечает по вариантам: история и страница ей тут не нужны.
        if (status === 'choose') {
            return `${status}: ${note}`;
        }
        const { title } = await driver.screen();
        const last = job.steps.at(-1);
        const did = `${job.steps.length} steps${last ? `, last: ${Task.cut(last)}` : ''}`;
        const head = `${status}${note ? `: ${note}` : ''} | ${did} | page: ${title.slice(0, Task.TITLE_CHARS)}`;
        if (status !== 'done' || !job.read || !model) {
            return head;
        }
        return `${head}\n${await Reader.find(driver, model, job.read, Task.READ_CHARS)}`;
    }

    /** История для модели: к последнему шагу дописано, что после него появилось на странице. */
    private static history({ steps, fresh }: Job): string[] {
        const shown = steps.slice(-Task.STEPS_SHOWN);
        const last = shown.pop();
        if (last === undefined) {
            return shown;
        }
        return [...shown, fresh ? `${last}; after it the page shows new text: "${fresh}"` : last];
    }

    private static fresh(before: string, after: string): string {
        const seen = new Set(Task.lines(before));
        return Task.lines(after)
            .filter((line) => !seen.has(line))
            .slice(-Task.FRESH_LINES)
            .join('\n')
            .slice(-Task.FRESH_CHARS);
    }

    private static lines(text: string): string[] {
        return text
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
    }

    // На экране — всё; за краем — ближайшее, пока хватает места в одном выборе.
    static listed(elements: PageElement[], limit: number): PageElement[] {
        const shown = elements.filter(({ where }) => !where);
        const beyond = elements
            .filter(({ where }) => where)
            .sort((a, b) => Task.distance(a) - Task.distance(b))
            .slice(0, limit);
        const kept = new Set([...shown, ...beyond].slice(0, Task.MAX_OPTIONS));
        return elements.filter((element) => kept.has(element));
    }

    private static distance({ y, where }: PageElement): number {
        return where === 'above' ? -y : y;
    }

    /** Подпись элемента для модели: что это, что в нём сейчас и где оно. */
    private static seen({ label, value, field, focused, disabled, where }: PageElement): string {
        const notes = [
            value ? `value "${value}"` : field ? 'empty' : '',
            focused ? 'focused' : '',
            disabled ? 'disabled' : '',
            where ? `${where} the screen` : '',
        ].filter(Boolean);
        return notes.length > 0 ? `${label} [${notes.join(', ')}]` : label;
    }

    private static targeted(action: string, job: Job): boolean {
        return (
            action === 'click' ||
            (action.startsWith(TaskQuestions.TYPE) &&
                action.slice(TaskQuestions.TYPE.length) in job.values)
        );
    }

    // Тот же узел в новом кадре. Страница могла пересоздать узел: тогда это единственный
    // элемент с той же подписью.
    private static same(elements: PageElement[], pick: PageElement): PageElement | undefined {
        const node = elements.find((element) => element.node === pick.node);
        if (node) {
            return node;
        }
        const twins = elements.filter(({ label }) => label === pick.label);
        return twins.length === 1 ? twins[0] : undefined;
    }

    // Подпись для большой модели: одинаковые элементы различает порядок на странице.
    private static told(item: PageElement, listed: PageElement[]): string {
        const twins = listed.filter((other) => Task.seen(other) === Task.seen(item));
        const seen = Task.seen(item);
        return twins.length > 1 ? `${seen} (${twins.indexOf(item) + 1} of ${twins.length})` : seen;
    }

    private static key(elements: PageElement[]): string {
        return JSON.stringify(elements);
    }

    private static cut(text: string): string {
        return text.slice(0, Task.LABEL_CHARS);
    }

    // Длинный текст режем посередине: начало и конец экрана остаются.
    private static middleCut(text: string, chars: number): string {
        if (chars <= 0) {
            return '';
        }
        if (text.length <= chars) {
            return text;
        }
        const half = Math.floor(chars / 2);
        return `${text.slice(0, half)}\n…\n${text.slice(-half)}`;
    }

    private static bad(answer: string): string {
        return `bad answer "${answer.slice(0, Task.LABEL_CHARS)}", use: ${Task.ANSWERS}`;
    }

    // В журнал времени идёт вид действия без ключа значения.
    private static kind(action: string): string {
        return action.startsWith(TaskQuestions.TYPE) ? 'type' : action;
    }
}
