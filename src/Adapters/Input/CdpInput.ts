import { z } from 'zod';
import { AgentCursor } from '#Adapters/Input/AgentCursor.js';
import type { Input } from '#Adapters/Input/Input.js';
import type { Cdp } from '#Browser/Cdp.js';
import { Mouse, type Point } from '#Human/Mouse.js';
import { Typing } from '#Human/Typing.js';
import { sleep } from '#Lib/Sleep.js';

const pointSchema = z.object({ x: z.number(), y: z.number() });
const scriptSchema = z.looseObject({ identifier: z.string() });

export class CdpInput implements Input {
    private static readonly SCROLL_SHARE = 0.7;
    private static readonly SCROLL_TICKS = 8;
    private static readonly SCROLL_TICK_MS = 30;
    private static readonly SHIFT = 8;
    private static readonly PASTE_CHARS = 60;
    private static readonly LIST = 'SELECT';

    private mouse: Point = { x: 0, y: 0 };
    private working = false;
    private script: string | undefined;

    private constructor(
        private readonly cdp: Cdp,
        private readonly cursor: boolean,
    ) {}

    // Курсор — только картинка: если страница не дала его поставить, клики работают без него.
    // Место мыши помнит страница: новое подключение продолжает с него, а не из угла.
    static async start(cdp: Cdp, cursor = true): Promise<CdpInput> {
        const input = new CdpInput(cdp, cursor);
        if (cursor) {
            await cdp.send('Page.enable', {});
            await cdp.evaluate(AgentCursor.script()).catch(() => {});
            const place = pointSchema.safeParse(
                await cdp.evaluate(AgentCursor.where()).catch(() => null),
            );
            if (place.success) {
                input.mouse = place.data;
            }
            input.show(AgentCursor.busy(false));
            await input.remember();
        }
        return input;
    }

    /** Агент работает на странице: курсор показывает это, пока идёт вызов. */
    async thinking(on: boolean): Promise<void> {
        this.working = on;
        this.show(AgentCursor.busy(on));
        await this.remember();
    }

    async hover(target: Point): Promise<void> {
        await this.moveTo(target);
    }

    async click({ x, y }: Point): Promise<void> {
        await this.moveTo({ x, y });
        const button = { x, y, button: 'left', clickCount: 1 };
        await this.remember();
        this.show(AgentCursor.press(true));
        await this.cdp.send('Input.dispatchMouseEvent', { ...button, type: 'mousePressed' });
        await sleep(Mouse.holdMs());
        await this.cdp.send('Input.dispatchMouseEvent', { ...button, type: 'mouseReleased' });
        this.show(AgentCursor.press(false));
    }

    // Перевод строки в тексте — Shift+Enter: Enter в полях сообщений отправляет.
    // В однострочном поле строки не бывает, там любой Enter отправит форму: ставим пробел.
    // Длинный текст человек вставляет, а не набирает. В списке буквы — поиск по первым буквам.
    async type(text: string): Promise<void> {
        const { tag } = await this.cdp.focused();
        const oneLine = tag === 'INPUT';
        if (text.length > CdpInput.PASTE_CHARS && tag !== CdpInput.LIST) {
            await this.paste(oneLine ? text.replaceAll('\n', ' ') : text);
            return;
        }
        for (const { char, delayMs } of Typing.keystrokes(text)) {
            if (char === '\n' && oneLine) {
                await this.key({ key: ' ', text: ' ' });
            } else if (char === '\n') {
                await this.enter(CdpInput.SHIFT);
            } else {
                await this.key({ key: char, text: char });
            }
            await sleep(delayMs);
        }
    }

    async pressEnter(): Promise<void> {
        await this.enter(0);
    }

    async scroll({ x, y }: Point, up = false): Promise<void> {
        await this.moveTo({ x, y });
        const height = z.number().parse(await this.cdp.evaluate('innerHeight'));
        const step = (height * CdpInput.SCROLL_SHARE) / CdpInput.SCROLL_TICKS;
        const deltaY = up ? -step : step;
        for (let tick = 0; tick < CdpInput.SCROLL_TICKS; tick++) {
            await this.cdp.send('Input.dispatchMouseEvent', {
                x,
                y,
                type: 'mouseWheel',
                deltaX: 0,
                deltaY,
            });
            await sleep(CdpInput.SCROLL_TICK_MS);
        }
    }

    private async paste(text: string): Promise<void> {
        for (const [index, line] of text.split('\n').entries()) {
            if (index > 0) {
                await this.enter(CdpInput.SHIFT);
            }
            if (line) {
                await this.cdp.send('Input.insertText', { text: line });
            }
        }
    }

    private async enter(modifiers: number): Promise<void> {
        await this.key({
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            text: '\r',
            modifiers,
        });
    }

    private async key({ text, ...key }: Record<string, unknown>): Promise<void> {
        await this.cdp.send('Input.dispatchKeyEvent', { ...key, text, type: 'keyDown' });
        await this.cdp.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' });
    }

    // Chrome отвечает на движение раз в кадр, а точки идут чаще: шлём по расписанию, ответы ждём в конце.
    private async moveTo(target: Point): Promise<void> {
        if (target.x === this.mouse.x && target.y === this.mouse.y) {
            return;
        }
        const path = Mouse.path(this.mouse, target);
        this.show(AgentCursor.play(this.mouse, path));
        const startedAt = performance.now();
        const sent: Promise<unknown>[] = [];
        let due = 0;
        for (const { x, y, delayMs } of path) {
            const move = this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
            // Обрыв связи посреди пути ловим в конце, а не роняем процесс.
            move.catch(() => {});
            sent.push(move);
            due += delayMs;
            await sleep(Math.max(0, startedAt + due - performance.now()));
        }
        await Promise.all(sent);
        this.mouse = { x: target.x, y: target.y };
    }

    // Клик может открыть новую страницу: она должна родиться с тем же местом и состоянием курсора.
    private async remember(): Promise<void> {
        if (!this.cursor) {
            return;
        }
        const previous = this.script;
        const added = scriptSchema.parse(
            await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
                source: AgentCursor.script(this.mouse, this.working),
            }),
        );
        this.script = added.identifier;
        if (previous) {
            await this.cdp.send('Page.removeScriptToEvaluateOnNewDocument', {
                identifier: previous,
            });
        }
    }

    // Картинку не ждём: во время перехода страница отвечает с задержкой.
    private show(expression: string): void {
        if (this.cursor) {
            this.cdp.evaluate(expression).catch(() => {});
        }
    }
}
