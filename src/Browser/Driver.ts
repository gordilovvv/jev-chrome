import type { PageElement } from '#Browser/Elements.js';

export interface Screen {
    url: string;
    title: string;
}

export interface Focus {
    tag: string;
    editable: boolean;
    /** Текст поля; у нативного списка — выбранный вариант. */
    text: string;
}

export interface Driver {
    screen(): Promise<Screen>;
    /** all — вместе с элементами выше и ниже окна. */
    elements(all?: boolean): Promise<PageElement[]>;
    visibleText(): Promise<string>;
    /** Текст всей страницы по строкам, а не только окна. */
    pageLines(): Promise<string[]>;
    focused(): Promise<Focus>;
    settle(fresh?: boolean, all?: boolean): Promise<PageElement[]>;
    /** Прокручивает страницу так, чтобы узел оказался в окне. */
    reveal(node: number): Promise<void>;
    /** Выделяет содержимое поля в фокусе: следующий ввод его заменит. */
    selectFocused(): Promise<void>;
    back(): Promise<void>;
    /** Ждёт, пока страница загрузится и устоится. */
    loaded(): Promise<void>;
    /** Открытый диалог страницы (alert, confirm, prompt) или null. */
    readonly dialog: string | null;
    answerDialog(accept: boolean): Promise<void>;
}
