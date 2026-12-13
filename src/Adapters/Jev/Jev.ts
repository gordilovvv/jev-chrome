import { z } from 'zod';
import { JevClient } from '#Adapters/Jev/JevClient.js';
import { JevQuestions } from '#Adapters/Jev/JevQuestions.js';
import { TaskQuestions } from '#Adapters/Jev/TaskQuestions.js';
import type {
    Candidate,
    FoundLines,
    Model,
    RankedCandidate,
    StepContext,
    StepJudgment,
    TaskJudgment,
    TaskModel,
    TaskState,
    Verdict,
} from '#Adapters/Model.js';

const probability = z.number().min(0).max(1);
const noulSchema = z.looseObject({ noul: probability });
const choiceSchema = z.looseObject({ probabilities: z.record(z.string(), probability) });

const stepAnswersSchema = z.looseObject({
    exists: noulSchema,
    target: choiceSchema,
    done: noulSchema,
    search: noulSchema,
    search_field: choiceSchema,
});

const taskAnswersSchema = z.looseObject({
    action: choiceSchema,
    target: choiceSchema.optional(),
    finished: noulSchema,
});

const findAnswersSchema = z.looseObject({ where: choiceSchema, exists: noulSchema });

export class Jev implements Model, TaskModel {
    private static readonly TOP_SIZE = 3;
    // Страница длиннее одного выбора ищется частями; вероятности частей сводит ответ «есть ли тут».
    private static readonly FIND_LINES = 200;
    private static readonly FIND_PARTS = 5;

    async judgeTask(state: TaskState): Promise<TaskJudgment> {
        const options = Jev.uniqueOptions(state.elements.slice(0, JevQuestions.MAX_OPTIONS));
        const reply = await JevClient.ask(TaskQuestions.step(state, [...options.keys()]));
        const { action, target, finished } = taskAnswersSchema.parse(reply.answers);
        return {
            actions: Object.entries(action.probabilities)
                .map(([name, p]) => ({ name, p }))
                .sort((a, b) => b.p - a.p),
            targets: target ? Jev.top(options, target.probabilities) : [],
            finished: finished.noul,
            ms: reply.ms,
            tokens: reply.tokens,
        };
    }

    async findLines(query: string, lines: string[]): Promise<FoundLines> {
        const parts: string[][] = [];
        for (let part = 0; part < Jev.FIND_PARTS && part * Jev.FIND_LINES < lines.length; part++) {
            parts.push(lines.slice(part * Jev.FIND_LINES, (part + 1) * Jev.FIND_LINES));
        }
        const replies = await Promise.all(
            parts.map((part) => JevClient.ask(TaskQuestions.find(query, part))),
        );
        const found = replies.map((reply) => findAnswersSchema.parse(reply.answers));
        return {
            exists: Math.max(0, ...found.map(({ exists }) => exists.noul)),
            lines: found
                .flatMap(({ where, exists }, part) =>
                    (parts[part] ?? []).map((_, index) => ({
                        index: part * Jev.FIND_LINES + index,
                        p: (where.probabilities[TaskQuestions.lineId(index)] ?? 0) * exists.noul,
                    })),
                )
                .sort((a, b) => b.p - a.p),
            searched: parts.reduce((sum, part) => sum + part.length, 0),
            tokens: replies.reduce((sum, reply) => sum + reply.tokens, 0),
        };
    }

    async shows(until: string, text: string): Promise<number> {
        const reply = await JevClient.ask(TaskQuestions.shows(until, text));
        return noulSchema.parse(reply.answers.shows).noul;
    }

    async judgeStep(
        goal: string,
        elements: Candidate[],
        context: StepContext | null,
        title?: string,
        onLeader?: (leader: RankedCandidate) => void,
    ): Promise<StepJudgment> {
        if (elements.length === 0) {
            return {
                verdict: 'no',
                exists: 0,
                element: null,
                top3: [],
                ms: 0,
                tokens: 0,
                done: 'no',
                search: 'no',
                searchField: null,
            };
        }
        const options = Jev.uniqueOptions(elements.slice(0, JevQuestions.MAX_OPTIONS));
        const first = await JevClient.ask(
            JevQuestions.step(goal, [...options.keys()], context, title),
        );
        const parsed = stepAnswersSchema.parse(first.answers);
        const top3 = Jev.top(options, parsed.target.probabilities);
        const exists = parsed.exists.noul;
        const done = Jev.verdict(parsed.done.noul);
        const search = Jev.verdict(parsed.search.noul);
        const judgment = {
            exists,
            top3,
            done,
            search,
            searchField:
                search === 'yes'
                    ? Jev.confident(Jev.top(options, parsed.search_field.probabilities)[0])
                    : null,
        };
        if (done === 'yes') {
            return {
                ...judgment,
                verdict: Jev.verdict(exists),
                element: null,
                ms: first.ms,
                tokens: first.tokens,
            };
        }

        const [leader] = top3;
        if (leader && leader.p >= JevQuestions.YES) {
            onLeader?.(leader);
        }
        const second = await JevClient.ask(
            JevQuestions.fits(
                goal,
                top3.map(({ label }) => label),
                title,
            ),
        );
        const fits = top3.map(
            (_, index) => noulSchema.parse(second.answers[`fits${index + 1}`]).noul,
        );
        top3.forEach((candidate, index) => {
            candidate.risky = Jev.verdict(
                noulSchema.parse(second.answers[`mutates${index + 1}`]).noul,
            );
        });
        // Выбор с явным отрывом уже отделил лидера: похожие соседи ему не соперники.
        const clear = (leader?.p ?? 0) >= JevQuestions.CLEAR;
        const verdict = Jev.decide(exists, clear ? fits.slice(0, 1) : fits);
        return {
            ...judgment,
            verdict,
            element: verdict === 'yes' ? (top3[0] ?? null) : null,
            ms: first.ms + second.ms,
            tokens: first.tokens + second.tokens,
        };
    }

    private static decide(exists: number, [best = 0, ...others]: number[]): Verdict {
        const alone = others.every((fit) => fit < JevQuestions.YES);
        if (best >= JevQuestions.YES && exists >= JevQuestions.YES && alone) {
            return 'yes';
        }
        if (best <= JevQuestions.NO || (exists <= JevQuestions.NO && best < JevQuestions.YES)) {
            return 'no';
        }
        return 'unsure';
    }

    private static verdict(p: number): Verdict {
        if (p >= JevQuestions.YES) {
            return 'yes';
        }
        return p <= JevQuestions.NO ? 'no' : 'unsure';
    }

    private static confident(candidate: RankedCandidate | undefined): RankedCandidate | null {
        return candidate && candidate.p >= JevQuestions.YES ? candidate : null;
    }

    private static top(
        options: Map<string, Candidate>,
        probabilities: Record<string, number>,
    ): RankedCandidate[] {
        const ranked = Object.entries(probabilities)
            .sort(([, a], [, b]) => b - a)
            .map(([option, p]) => {
                const element = options.get(option);
                if (!element) {
                    throw new Error(`Jev: unknown option in answer: ${option}`);
                }
                return { ...element, p };
            });
        if (ranked.length !== options.size) {
            throw new Error(`Jev: ${ranked.length} of ${options.size} options answered`);
        }
        return ranked.slice(0, Jev.TOP_SIZE);
    }

    // Имя опции — ключ Choice: одинаковые подписи схлопнулись бы в один вариант.
    private static uniqueOptions(elements: Candidate[]): Map<string, Candidate> {
        const options = new Map<string, Candidate>();
        for (const element of elements) {
            // Подпись могла обрезаться посреди эмодзи: в ответе модели вернётся целая строка.
            const label = element.label.toWellFormed();
            let option = label;
            for (let copy = 2; options.has(option); copy++) {
                option = `${label} (${copy})`;
            }
            options.set(option, element);
        }
        return options;
    }
}
