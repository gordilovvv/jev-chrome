export interface PageElement {
    id: number;
    node: number;
    role: string;
    name: string;
    details: string;
    label: string;
    x: number;
    y: number;
    disabled: boolean;
    /** Где элемент относительно окна: пусто — на экране. */
    where: '' | 'above' | 'below';
    /** Значение поля или состояние переключателя, как его видит человек. */
    value: string;
    /** Сюда печатают текст. */
    field: boolean;
    focused: boolean;
}

export class Elements {
    // tsx оборачивает функции в __name, которого в странице нет.
    static script(): string {
        return `() => { const __name = (fn) => fn; return (${Elements.collect.toString()})(); }`;
    }

    /**
     * Выполняется в странице через toString: снаружи ничего использовать нельзя.
     * name — точное название (заголовок внутри элемента), details — остальной текст.
     * x и y — точка клика в координатах окна.
     * Элементы выше и ниже окна тоже попадают в список, с пометкой where.
     */
    static readonly collect = (): PageElement[] => {
        // Посреди перехода страницы ещё нет: это не пустая страница, а «кадра нет».
        if (!document.body) {
            throw new Error('page is loading');
        }
        const width = innerWidth;
        const height = innerHeight;
        const selector = [
            'a[href]',
            'button',
            'input',
            'textarea',
            'select',
            'summary',
            '[contenteditable]:not([contenteditable="false"])',
            '[role=button]',
            '[role=link]',
            '[role=menuitem]',
            '[role=menuitemcheckbox]',
            '[role=menuitemradio]',
            '[role=textbox]',
            '[role=option]',
            '[role=tab]',
            '[role=checkbox]',
            '[role=switch]',
            '[role=radio]',
            '[role=combobox]',
            '[tabindex]:not([tabindex="-1"])',
            '[onclick]',
        ].join(',');
        const headings = 'h1,h2,h3,h4,h5,h6,[role=heading]';

        const clean = (text: string | null | undefined, limit = 90) =>
            (text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);

        const titleOf = (element: HTMLElement) => {
            const labelledBy = (element.getAttribute('aria-labelledby') ?? '')
                .split(/\s+/)
                .map((id) => (element.getRootNode() as Document).getElementById(id)?.textContent)
                .join(' ');
            const field = element as HTMLInputElement;
            return clean(
                clean(element.getAttribute('aria-label')) ||
                    clean(labelledBy) ||
                    clean(element.querySelector<HTMLElement>(headings)?.innerText) ||
                    clean(element.innerText) ||
                    clean(element.textContent) ||
                    clean(element.querySelector('img[alt]')?.getAttribute('alt')) ||
                    clean(field.labels?.[0]?.textContent) ||
                    clean(field.placeholder) ||
                    clean(element.title),
            );
        };

        const detailsOf = (element: HTMLElement, title: string) => {
            const text = clean(element.innerText, 400);
            return title && text.includes(title) ? clean(text.replace(title, '')) : '';
        };

        const roleOf = (element: HTMLElement) => {
            if (element.matches('a[href]')) {
                return 'link';
            }
            const role = element.getAttribute('role');
            if (role) {
                return role;
            }
            if (element.matches('button,summary')) {
                return 'button';
            }
            if (element.matches('select')) {
                return 'combobox';
            }
            if (element.matches('input')) {
                const { type } = element as HTMLInputElement;
                if (type === 'checkbox' || type === 'radio') {
                    return type;
                }
                return type === 'button' || type === 'submit' || type === 'reset'
                    ? 'button'
                    : 'textbox';
            }
            return element.matches('textarea,[contenteditable]') ? 'textbox' : 'clickable';
        };

        const visible = (element: HTMLElement) => {
            if (element.closest('[inert],[aria-hidden="true"]')) {
                return false;
            }
            if (!element.checkVisibility({ visibilityProperty: true })) {
                return false;
            }
            const rect = element.getBoundingClientRect();
            // За краем окна берём ближнее: экран вверх и три экрана вниз.
            return (
                rect.width >= 2 &&
                rect.height >= 2 &&
                rect.right > 0 &&
                rect.left < width &&
                rect.bottom > -height &&
                rect.top < height * 4
            );
        };
        // Элемент на экране, если его середина в окне: по краю, видимому на пиксель, не попасть.
        const whereOf = (middle: number): PageElement['where'] => {
            if (middle < 0) {
                return 'above';
            }
            return middle >= height ? 'below' : '';
        };

        const typed =
            'input,textarea,[contenteditable]:not([contenteditable="false"]),[role=textbox]';
        const untyped =
            'input[type=checkbox],input[type=radio],input[type=button],input[type=submit],' +
            'input[type=reset],input[type=file],input[type=image],input[type=range],input[type=color]';
        const stateOf = (element: HTMLElement) => {
            if (element.matches('select')) {
                return clean((element as HTMLSelectElement).selectedOptions[0]?.textContent, 200);
            }
            if (element.matches('input[type=checkbox],input[type=radio]')) {
                return (element as HTMLInputElement).checked ? 'checked' : 'not checked';
            }
            if (element.matches('input,textarea')) {
                return clean((element as HTMLInputElement).value, 200);
            }
            if (element.matches(typed)) {
                return clean(element.innerText, 200);
            }
            const state = ['aria-checked', 'aria-pressed', 'aria-selected', 'aria-expanded'].find(
                (name) => element.getAttribute(name) === 'true',
            );
            return state ? state.slice('aria-'.length) : '';
        };
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) {
            active = active.shadowRoot.activeElement;
        }

        // Открытые shadow root — часть страницы: обходим их вместе с документом.
        const deep = (root: ParentNode): HTMLElement[] =>
            [...root.querySelectorAll<HTMLElement>('*')].flatMap((element) =>
                element.shadowRoot ? [element, ...deep(element.shadowRoot)] : [element],
            );
        const inside = (outer: Node, inner: Node | null) => {
            for (let node = inner; node; node = node.parentNode ?? (node as ShadowRoot).host) {
                if (node === outer) {
                    return true;
                }
            }
            return false;
        };
        // Кто получит клик в точке: спускаемся в shadow root до самого верхнего элемента.
        const hitAt = (x: number, y: number) => {
            let hit = document.elementFromPoint(x, y);
            while (hit?.shadowRoot) {
                const inner = hit.shadowRoot.elementFromPoint(x, y);
                if (!inner || inner === hit) {
                    break;
                }
                hit = inner;
            }
            return hit;
        };

        // Номер узла живёт, пока жив сам узел: по нему элемент находится в следующем кадре.
        const holder = window as unknown as {
            __jevNodes?: {
                ids: WeakMap<Element, number>;
                refs: Map<number, WeakRef<Element>>;
                next: number;
            };
        };
        holder.__jevNodes ??= { ids: new WeakMap(), refs: new Map(), next: 1 };
        const nodes = holder.__jevNodes;
        const nodeOf = (element: Element) => {
            const known = nodes.ids.get(element);
            if (known) {
                return known;
            }
            nodes.ids.set(element, nodes.next);
            nodes.refs.set(nodes.next, new WeakRef(element));
            return nodes.next++;
        };

        const all = deep(document.body);
        const marked = all.filter((element) => element.matches(selector) && visible(element));
        // Вкладки и плитки без роли выдаёт только курсор: берём верхний элемент с cursor: pointer.
        const pointed = all.filter(
            (element) =>
                visible(element) &&
                getComputedStyle(element).cursor === 'pointer' &&
                !(
                    element.parentElement &&
                    getComputedStyle(element.parentElement).cursor === 'pointer'
                ) &&
                !marked.some((other) => other.contains(element) || element.contains(other)),
        );
        const found = [...marked, ...pointed];
        const titles = new Map(found.map((element) => [element, titleOf(element)]));
        const native = (element: HTMLElement) =>
            element.matches('a[href],button,input,textarea,select');
        // Вложенный элемент с тем же названием — дубль: остаётся нативный контрол, иначе внешний.
        const losesTo = (element: HTMLElement, other: HTMLElement) =>
            titles.get(element) === titles.get(other) &&
            (other.contains(element)
                ? !native(element) || native(other)
                : element.contains(other) && native(other) && !native(element));
        const kept = found.filter(
            (element) => !found.some((other) => other !== element && losesTo(element, other)),
        );

        const elements: PageElement[] = [];
        for (const element of kept) {
            // У ссылки, перенесённой на две строки, центр общей рамки лежит мимо неё.
            const rect = element.getClientRects()[0] ?? element.getBoundingClientRect();
            const x = Math.min(width - 2, Math.max(1, rect.left + rect.width / 2));
            const y = rect.top + rect.height / 2;
            const where = whereOf(y);
            // Кто получит клик, известно только на экране: за краем окна точку проверят после прокрутки.
            // Текст, вставленный в слот, отдаёт клик самому компоненту: тогда цель — его содержимое.
            const hit = where ? null : hitAt(x, y);
            // Переключатель под своей подписью: клик по подписи нажимает его самого.
            const labelled =
                (hit?.closest('label') as HTMLLabelElement | null)?.control === element;
            const reachable =
                inside(element, hit) || labelled || (hit?.shadowRoot && inside(hit, element));
            if (!where && !reachable) {
                continue;
            }

            const name = titles.get(element) ?? '';
            const outer = kept.find((other) => other !== element && other.contains(element));
            const role = roleOf(element);
            const outerName = outer ? titles.get(outer) : '';
            const details = outerName ? `in "${outerName}"` : detailsOf(element, name);
            const title = name ? `"${name}"` : 'icon only, no label';
            elements.push({
                id: elements.length,
                node: nodeOf(element),
                role,
                name,
                details,
                label: `${role}: ${title}${details ? ` ${details}` : ''}`,
                x,
                y,
                disabled:
                    (element as HTMLButtonElement).disabled === true ||
                    element.getAttribute('aria-disabled') === 'true',
                where,
                value: stateOf(element),
                field: element.matches(typed) && !element.matches(untyped),
                focused: !!active && (element === active || element.contains(active)),
            });
        }
        return elements;
    };
}
