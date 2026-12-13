export interface Candidate {
    id: number;
    label: string;
}

export interface RankedCandidate extends Candidate {
    p: number;
    risky?: Verdict;
}

export type Verdict = 'yes' | 'no' | 'unsure';

export interface StepContext {
    overall: string;
    stepsDone: string[];
    screen: { url: string; title: string };
}

export interface StepJudgment {
    verdict: Verdict;
    exists: number;
    element: RankedCandidate | null;
    top3: RankedCandidate[];
    ms: number;
    tokens: number;
    done: Verdict;
    search: Verdict;
    searchField: RankedCandidate | null;
}

export interface Model {
    judgeStep(
        goal: string,
        elements: Candidate[],
        context: StepContext | null,
        title?: string,
        onLeader?: (leader: RankedCandidate) => void,
    ): Promise<StepJudgment>;
}

/** Что Jev видит на шаге задачи. */
export interface TaskState {
    task: string;
    values: Record<string, string>;
    screen: { url: string; title: string };
    text: string;
    elements: Candidate[];
    stepsDone: string[];
}

export interface RankedAction {
    name: string;
    p: number;
}

export interface TaskJudgment {
    /** Что делать сейчас, по убыванию вероятности. */
    actions: RankedAction[];
    /** На каком элементе, первые три. */
    targets: RankedCandidate[];
    /** Страница уже показывает то, о чём просит задача. */
    finished: number;
    ms: number;
    tokens: number;
}

export interface FoundLines {
    /** На странице есть ответ на запрос. */
    exists: number;
    /** Номера строк по убыванию пригодности. */
    lines: { index: number; p: number }[];
    /** Сколько строк с начала страницы просмотрено. */
    searched: number;
    tokens: number;
}

export interface TaskModel {
    judgeTask(state: TaskState): Promise<TaskJudgment>;
    findLines(query: string, lines: string[]): Promise<FoundLines>;
    /** Вероятность, что текст показывает описанное в until. */
    shows(until: string, text: string): Promise<number>;
}
