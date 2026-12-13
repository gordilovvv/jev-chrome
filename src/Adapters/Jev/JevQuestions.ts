import type { JevRequest } from '#Adapters/Jev/JevClient.js';
import type { StepContext } from '#Adapters/Model.js';

export class JevQuestions {
    static readonly YES = 0.7;
    static readonly NO = 0.3;
    static readonly CLEAR = 0.9;
    static readonly MAX_OPTIONS = 255;

    private static readonly MODEL = 'jev-1.14.0';

    private static readonly EXISTS = {
        type: 'noul',
        instructions: 'Is the element `goal` needs on this page?',
        criteria: {
            true: 'One of the page elements is the element the goal names or describes',
            false: 'Every element is something else, including ones whose name adds or changes words next to the target name',
        },
    };

    private static readonly TARGET = 'Which element should be clicked to carry out `goal`?';

    private static readonly DONE = {
        type: 'noul',
        instructions: 'Has `goal` already been reached on this page?',
        criteria: {
            true: 'The page already shows what the goal asked for',
            false: 'An action on the page is still needed to reach the goal',
        },
    };

    private static readonly SEARCH = {
        type: 'noul',
        instructions: 'Is there a text field for typing a search query on the page?',
        criteria: {
            true: "A field with a search icon or a 'Search' placeholder",
            false: 'No search field; message composers and login forms are not search fields',
        },
    };

    private static readonly SEARCH_FIELD = 'Which element is the search field?';

    private static readonly FITS_CRITERIA = {
        true: 'The candidate is the thing the goal names or describes',
        false: 'The candidate is a different thing, even if its name is similar or shares words with the goal',
    };

    private static readonly MUTATES_CRITERIA = {
        true: 'The click makes a lasting change that is hard to undo, or that other people would see',
        false: 'The click only opens, shows, selects, or moves focus; nothing changes for anyone',
    };

    static step(
        goal: string,
        options: string[],
        context: StepContext | null,
        title?: string,
    ): JevRequest {
        return {
            model: JevQuestions.MODEL,
            state: {
                goal,
                page: { ...(title ? { title } : {}), elements: options },
                ...(context ? { task: JevQuestions.task(context) } : {}),
            },
            questions: {
                exists: JevQuestions.EXISTS,
                target: JevQuestions.choice(JevQuestions.TARGET, options),
                done: JevQuestions.DONE,
                search: JevQuestions.SEARCH,
                search_field: JevQuestions.choice(JevQuestions.SEARCH_FIELD, options),
            },
        };
    }

    static fits(goal: string, candidates: string[], title?: string): JevRequest {
        const key = (index: number) => `c${index + 1}`;
        return {
            model: JevQuestions.MODEL,
            state: {
                goal,
                ...(title ? { page_title: title } : {}),
                candidates: Object.fromEntries(candidates.map((label, i) => [key(i), label])),
            },
            questions: {
                ...Object.fromEntries(
                    candidates.map((_, index) => [
                        `fits${index + 1}`,
                        {
                            type: 'noul',
                            instructions: `Does clicking \`candidates.${key(index)}\` carry out \`goal\`?`,
                            criteria: JevQuestions.FITS_CRITERIA,
                        },
                    ]),
                ),
                ...Object.fromEntries(
                    candidates.map((_, index) => [
                        `mutates${index + 1}`,
                        {
                            type: 'noul',
                            instructions: `Would a careful person confirm before clicking \`candidates.${key(index)}\`?`,
                            criteria: JevQuestions.MUTATES_CRITERIA,
                        },
                    ]),
                ),
            },
        };
    }

    private static choice(instructions: string, options: string[]) {
        return {
            type: 'choice',
            instructions,
            criteria: Object.fromEntries(options.map((option) => [option, null])),
        };
    }

    private static task({ overall, stepsDone, screen }: StepContext) {
        return {
            overall_goal: overall,
            current_screen: screen,
            ...(stepsDone.length > 0 ? { steps_done: stepsDone } : {}),
        };
    }
}
