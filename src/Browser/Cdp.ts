import { z } from 'zod';
import type { Driver, Focus, Screen } from '#Browser/Driver.js';
import { Elements, type PageElement } from '#Browser/Elements.js';
import type { Point } from '#Human/Mouse.js';
import { sleep } from '#Lib/Sleep.js';

const targetsSchema = z.array(
    z.looseObject({
        id: z.string(),
        type: z.string(),
        url: z.string(),
        webSocketDebuggerUrl: z.string(),
    }),
);

const replySchema = z.looseObject({
    id: z.number().optional(),
    method: z.string().optional(),
    params: z
        .looseObject({ requestId: z.string().optional(), message: z.string().optional() })
        .optional(),
    result: z.unknown().optional(),
    error: z.looseObject({ message: z.string() }).optional(),
});

const evaluateSchema = z.looseObject({
    result: z.looseObject({ value: z.unknown().optional() }),
    exceptionDetails: z.unknown().optional(),
});

const focusSchema = z.object({ tag: z.string(), editable: z.boolean(), text: z.string() });
const screenSchema = z.object({ url: z.string(), title: z.string() });
const pointSchema = z.object({ x: z.number(), y: z.number() });

export class Cdp implements Driver {
    private static readonly SETTLE_POLL_MS = 60;
    private static readonly SETTLE_LIMIT_MS = 1500;
    private static readonly LOAD_LIMIT_MS = 5000;
    private static readonly REQUEST_LIMIT_MS = 10_000;
    // Фокус может быть внутри shadow root: спускаемся до настоящего элемента.
    private static readonly FOCUS = `(() => {
        let node = document.activeElement;
        while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
        const untyped = 'input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset],input[type=file],input[type=image],input[type=range],input[type=color]';
        const editable = !!node && (node.isContentEditable || (node.matches('input,textarea') && !node.matches(untyped)));
        const text = node?.tagName === 'SELECT' ? (node.selectedOptions[0]?.textContent ?? '').trim() : String(node?.value ?? node?.innerText ?? '');
        return { tag: node?.tagName ?? '', editable, text };
    })()`;
    private static readonly NETWORK_WAIT_MS = 250;
    private static readonly LOADED = new Set(['Network.loadingFinished', 'Network.loadingFailed']);
    // onlyView — только то, что в окне; иначе вся страница.
    private static readonly TEXT = `((onlyView) => {
        if (!document.body) return '';
        let out = '';
        let last = null;
        const range = document.createRange();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const text = node.nodeValue.trim();
            const shown = node.parentElement?.checkVisibility({ visibilityProperty: true });
            if (!text || !shown) continue;
            range.selectNodeContents(node);
            const box = range.getBoundingClientRect();
            const inView = box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
            if (box.width <= 0 || (onlyView && !inView)) continue;
            const raw = node.nodeValue;
            const sameLine = last && box.top < last.bottom && box.bottom > last.top;
            const spaced = last && (/\\s$/.test(last.raw) || /^\\s/.test(raw) || box.left > last.right + 2);
            out += (!last ? '' : !sameLine ? '\\n' : spaced ? ' ' : '') + text;
            last = { raw, top: box.top, bottom: box.bottom, right: box.right };
        }
        return out;
    })`;

    private nextId = 1;
    private settled = '';
    private opened: string | null = null;
    private readonly loading = new Map<string, number>();
    private readonly pending = new Map<number, (reply: z.infer<typeof replySchema>) => void>();

    private constructor(
        private readonly socket: WebSocket,
        readonly target: string,
    ) {
        socket.addEventListener('message', (event) => {
            const parsed = replySchema.safeParse(JSON.parse(String(event.data)));
            if (!parsed.success) {
                return;
            }
            const reply = parsed.data;
            if (reply.id !== undefined) {
                this.pending.get(reply.id)?.(reply);
                this.pending.delete(reply.id);
            }
            if (reply.method === 'Page.javascriptDialogOpening') {
                this.opened = reply.params?.message ?? '';
                // Пока диалог открыт, страница не отвечает: ждущие запросы не держим.
                for (const settle of this.pending.values()) {
                    settle({ error: { message: 'page dialog is open' } });
                }
                this.pending.clear();
            }
            if (reply.method === 'Page.javascriptDialogClosed') {
                this.opened = null;
            }
            const request = reply.params?.requestId;
            if (request && reply.method === 'Network.requestWillBeSent') {
                this.loading.set(request, performance.now());
            }
            if (request && Cdp.LOADED.has(reply.method ?? '')) {
                this.loading.delete(request);
            }
        });
        socket.addEventListener('close', () => {
            for (const settle of this.pending.values()) {
                settle({ error: { message: 'socket closed' } });
            }
            this.pending.clear();
        });
    }

    /** previous — вкладка прошлого подключения: возвращаемся в неё, а не в первую попавшуюся. */
    static async connect(debugUrl: string, host: string, previous?: string): Promise<Cdp> {
        const response = await fetch(`${debugUrl}/json/list`, {
            signal: AbortSignal.timeout(Cdp.REQUEST_LIMIT_MS),
        });
        const pages = targetsSchema
            .parse(await response.json())
            .filter((target) => target.type === 'page');
        const page =
            pages.find((target) => target.id === previous) ??
            pages.find((target) => target.url.includes(host));
        if (!page) {
            throw new Error(`Cdp: no tab for ${host}`);
        }
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', () => reject(new Error('Cdp: tab refused')), {
                once: true,
            });
        });
        const cdp = new Cdp(socket, page.id);
        await cdp.send('Network.enable', {});
        await cdp.send('Page.enable', {});
        return cdp;
    }

    async screen(): Promise<Screen> {
        return screenSchema.parse(
            await this.evaluate('({ url: location.href, title: document.title })'),
        );
    }

    async elements(all = false): Promise<PageElement[]> {
        const elements = z
            .array(z.custom<PageElement>())
            .parse(await this.evaluate(`(${Elements.script()})()`));
        return all ? elements : elements.filter(({ where }) => !where);
    }

    async visibleText(): Promise<string> {
        return z.string().parse(await this.evaluate(`${Cdp.TEXT}(true)`));
    }

    async pageLines(): Promise<string[]> {
        return z
            .string()
            .parse(await this.evaluate(`${Cdp.TEXT}(false)`))
            .split('\n');
    }

    async reveal(node: number): Promise<void> {
        await this.evaluate(
            `window.__jevNodes?.refs.get(${node})?.deref()?.scrollIntoView({ block: 'center', inline: 'nearest' })`,
        );
    }

    async selectFocused(): Promise<void> {
        await this.evaluate(`(() => {
            let node = document.activeElement;
            while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
            if (node?.select) node.select();
            else if (node) getSelection()?.selectAllChildren(node);
        })()`);
    }

    async back(): Promise<void> {
        await this.evaluate('history.back()');
    }

    async loaded(): Promise<void> {
        const deadline = performance.now() + Cdp.LOAD_LIMIT_MS;
        while (performance.now() < deadline && this.opened === null) {
            // Новая вкладка рождается пустой и «загруженной»: ждём, пока в ней появится адрес.
            const state = await this.evaluate(
                "location.href === 'about:blank' ? '' : document.readyState",
            ).catch(() => '');
            if (state === 'complete') {
                break;
            }
            await sleep(Cdp.SETTLE_POLL_MS);
        }
        await this.settle(true);
    }

    get dialog(): string | null {
        return this.opened;
    }

    async answerDialog(accept: boolean): Promise<void> {
        await this.send('Page.handleJavaScriptDialog', { accept });
        this.opened = null;
    }

    async origin(): Promise<Point> {
        return pointSchema.parse(
            await this.evaluate(
                '({ x: screenX + (outerWidth - innerWidth) / 2, y: screenY + outerHeight - innerHeight })',
            ),
        );
    }

    // Фоновой вкладке Chrome отдаёт события ввода с задержкой в секунды.
    async front(): Promise<void> {
        // Диалог страницы сам держит вкладку сверху, а спросить её при нём нельзя.
        if (this.opened !== null) {
            return;
        }
        if ((await this.evaluate('document.visibilityState')) !== 'visible') {
            await this.send('Page.bringToFront', {});
        }
    }

    get alive(): boolean {
        return this.socket.readyState === WebSocket.OPEN;
    }

    close(): void {
        this.socket.close();
    }

    async focused(): Promise<Focus> {
        return focusSchema.parse(await this.evaluate(Cdp.FOCUS));
    }

    // Кадр совпал с последним устоявшимся — страница не менялась, ждать нечего.
    async settle(fresh = false, all = false): Promise<PageElement[]> {
        const shown = (elements: PageElement[]) =>
            all ? elements : elements.filter(({ where }) => !where);
        const deadline = performance.now() + Cdp.SETTLE_LIMIT_MS;
        let previous = await this.frame();
        if (!fresh && previous.key === this.settled && !this.busy()) {
            return shown(previous.elements);
        }
        while (performance.now() < deadline && this.opened === null) {
            await sleep(Cdp.SETTLE_POLL_MS);
            const frame = await this.frame();
            if (frame.key === previous.key && !this.busy()) {
                // После действия тот же кадр — возможно, страница ещё не начала меняться.
                this.settled = fresh && frame.key === this.settled ? '' : frame.key;
                return shown(frame.elements);
            }
            previous = frame;
        }
        return shown(previous.elements);
    }

    // Свежий запрос в пути — страница ещё дорисуется. Фоновые и вечные запросы не ждём.
    private busy(): boolean {
        const stale = performance.now() - Cdp.NETWORK_WAIT_MS;
        for (const [request, startedAt] of this.loading) {
            if (startedAt < stale) {
                this.loading.delete(request);
            }
        }
        return this.loading.size > 0;
    }

    // Посреди перехода страница не отвечает: это кадр «ещё меняется».
    private async frame(): Promise<{ elements: PageElement[]; key: string }> {
        try {
            const elements = await this.elements(true);
            return { elements, key: JSON.stringify(elements) };
        } catch {
            return { elements: [], key: `${performance.now()}` };
        }
    }

    async evaluate(expression: string): Promise<unknown> {
        const reply = evaluateSchema.parse(
            await this.send('Runtime.evaluate', { expression, returnByValue: true }),
        );
        if (reply.exceptionDetails) {
            throw new Error(`Cdp evaluate failed: ${JSON.stringify(reply.exceptionDetails)}`);
        }
        return reply.result.value;
    }

    send(method: string, params: Record<string, unknown>): Promise<unknown> {
        if (!this.alive) {
            return Promise.reject(new Error('Cdp: socket closed'));
        }
        // При открытом диалоге страница не исполняет ничего, кроме ответа на сам диалог.
        if (this.opened !== null && method !== 'Page.handleJavaScriptDialog') {
            return Promise.reject(new Error('Cdp: page dialog is open'));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            // Диалог страницы или зависшая вкладка не должны вешать сервер навсегда.
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`Cdp ${method} timed out`));
            }, Cdp.REQUEST_LIMIT_MS);
            this.pending.set(id, (reply) => {
                clearTimeout(timer);
                if (reply.error) {
                    reject(new Error(`Cdp ${method} failed: ${reply.error.message}`));
                    return;
                }
                resolve(reply.result);
            });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
}
