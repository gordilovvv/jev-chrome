import { CursorStyle } from '#Adapters/Input/CursorStyle.js';
import type { MouseMove, Point } from '#Human/Mouse.js';

/** Видимый курсор агента поверх страницы: не ловит клики и не трогает курсор пользователя. */
export class AgentCursor {
    /** at — где сейчас мышь агента; busy — агент работает. Новая страница получает их при создании. */
    static script(at: Point | null = null, busy = false): string {
        const look = {
            css: CursorStyle.css(),
            layer: CursorStyle.LAYER,
            arrow: CursorStyle.ARROW,
            label: CursorStyle.LABEL,
        };
        const args = JSON.stringify([look, at, busy]).slice(1, -1);
        return `(() => { const __name = (fn) => fn; (function ${AgentCursor.install.toString()})(${args}); })()`;
    }

    /** Вся траектория одним вызовом от места настоящей мыши: страница сама проигрывает её. */
    static play(from: Point, moves: MouseMove[]): string {
        const steps = moves.map(({ x, y, delayMs }) => [x, y, delayMs]);
        return `window.__jevCursor?.play(${JSON.stringify([from.x, from.y])}, ${JSON.stringify(steps)})`;
    }

    static press(down: boolean): string {
        return `window.__jevCursor?.press(${down})`;
    }

    static busy(on: boolean): string {
        return `window.__jevCursor?.busy(${on})`;
    }

    /** Место курсора на странице: его берёт новое подключение, чтобы не начинать из угла. */
    static where(): string {
        return 'window.__jevCursor?.where() ?? null';
    }

    /**
     * Выполняется в странице через toString: снаружи ничего использовать нельзя.
     * Узлы собираются через DOM, стили через CSSStyleSheet: так страница с Trusted Types
     * и строгой политикой стилей не блокирует курсор.
     */
    private static install(
        look: { css: string; layer: string; arrow: string; label: string },
        start: { x: number; y: number } | null,
        working: boolean,
    ): void {
        const holder = window as unknown as { __jevCursor?: unknown };
        // Один курсор на вкладку: во вложенных фреймах его не ставим.
        if (holder.__jevCursor || window.top !== window) {
            return;
        }
        const host = document.createElement('div');
        host.style.cssText = look.layer;
        const root = host.attachShadow({ mode: 'closed' });
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(look.css);
        root.adoptedStyleSheets = [sheet];

        const svgSpace = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgSpace, 'svg');
        svg.setAttribute('width', '16');
        svg.setAttribute('height', '16');
        svg.setAttribute('viewBox', '0 0 16 16');
        const arrow = document.createElementNS(svgSpace, 'path');
        arrow.setAttribute('d', look.arrow);
        svg.append(arrow);
        const tag = document.createElement('div');
        tag.className = 'tag';
        tag.textContent = look.label;
        const cursor = document.createElement('div');
        cursor.className = 'cursor';
        cursor.append(svg, tag);
        root.append(cursor);

        const at = (x: number, y: number) => `translate(${x - 2}px, ${y - 2}px)`;
        // Курсор виден сразу: по нему понятно, что на странице работает агент.
        let place = start ?? { x: innerWidth / 2, y: innerHeight / 2 };
        cursor.style.transform = at(place.x, place.y);
        cursor.classList.toggle('busy', working);
        let flight: Animation | undefined;
        // Скрипт ставится раньше, чем у страницы появляется <html>: ждём его и следим, чтобы слой не убрали.
        const observer = new MutationObserver(() => mount());
        const mount = () => {
            const page = document.documentElement;
            if (!page) {
                return;
            }
            // Слой встаёт после <body>: порядок <head> и <body> у страницы не меняется.
            if (!host.isConnected && document.body) {
                page.append(host);
            }
            observer.observe(page, { childList: true });
        };
        observer.observe(document, { childList: true });
        mount();

        holder.__jevCursor = {
            play([fromX, fromY]: [number, number], steps: [number, number, number][]) {
                mount();
                const end = steps[steps.length - 1];
                if (!end) {
                    return;
                }
                const total = steps.reduce((sum, [, , ms]) => sum + ms, 0);
                const frames = [{ transform: at(fromX, fromY), offset: 0 }];
                let elapsed = 0;
                for (const [x, y, ms] of steps) {
                    elapsed += ms;
                    frames.push({ transform: at(x, y), offset: total ? elapsed / total : 1 });
                }
                flight?.cancel();
                place = { x: end[0], y: end[1] };
                cursor.style.transform = at(place.x, place.y);
                if (total > 0) {
                    flight = cursor.animate(frames, { duration: total, easing: 'linear' });
                }
            },
            press(down: boolean) {
                cursor.classList.toggle('down', down);
            },
            busy(on: boolean) {
                cursor.classList.toggle('busy', on);
            },
            where() {
                return place;
            },
        };
    }
}
