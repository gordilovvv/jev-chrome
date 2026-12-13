import type { JevRequest } from '#Adapters/Jev/JevClient.js';
import type { TaskState } from '#Adapters/Model.js';

/** Все формулировки вопросов схемы «задача целиком»: шаг, поиск по тексту, ожидание. */
export class TaskQuestions {
    static readonly TYPE = 'type_';

    private static readonly MODEL = 'jev-1.14.0';
    private static readonly LINE_DIGITS = 3;
    // Чтобы понять, о чём абзац, модели хватает его начала; целиком абзац вернёт код.
    private static readonly LINE_CHARS = 300;

    private static readonly ACTION = 'What does a person do now to finish `task`?';

    private static readonly TARGET =
        'Which element would a person doing `task` click next, after `steps_done`?';

    private static readonly FINISHED = {
        type: 'noul',
        instructions: 'Does the page already show the final result that `task` asks for?',
        criteria: {
            true: 'The page shows the outcome of the finished task; no click or typed value is still needed',
            false: 'A click or a typed value is still needed before the page shows what the task asks for',
        },
    };

    private static readonly SHOWS_CRITERIA = {
        true: 'What `until` describes is in `new_text`',
        false: '`new_text` is something else; what `until` describes is not there yet',
    };

    static actions(keys: string[]): Record<string, string> {
        return {
            click: 'A control on the page must be clicked now',
            ...Object.fromEntries(
                keys.map((key) => [
                    `${TaskQuestions.TYPE}${key}`,
                    `values.${key} is not yet shown in its field and must be typed now`,
                ]),
            ),
            enter: 'The focused text field holds its value and Enter submits it',
            scroll_down: 'What is needed is further down the page and not in `page.elements`',
            scroll_up: 'What is needed is further up the page and not in `page.elements`',
            back: 'The page is a wrong turn and the previous page is needed',
            wait: 'The page is empty or still loading',
            irreversible:
                'The next click sends a message, places an order, pays, deletes or publishes',
            ask_value:
                'The task or the page needs a value or option that `values` does not contain',
            blocked:
                'Something on the page prevents continuing and no click or typing here fixes it',
            stuck: 'The last steps in `steps_done` did not change the page',
        };
    }

    static step(state: TaskState, options: string[]): JevRequest {
        const { task, values, screen, text, stepsDone } = state;
        return {
            model: TaskQuestions.MODEL,
            state: {
                task,
                values,
                page: {
                    title: screen.title,
                    url: screen.url,
                    ...(text ? { text } : {}),
                    elements: options,
                },
                ...(stepsDone.length > 0 ? { steps_done: stepsDone } : {}),
            },
            questions: {
                action: {
                    type: 'choice',
                    instructions: TaskQuestions.ACTION,
                    criteria: TaskQuestions.actions(Object.keys(values)),
                },
                finished: TaskQuestions.FINISHED,
                // Choice без опций API не принимает: на пустой странице спрашиваем только действие.
                ...(options.length > 0
                    ? {
                          target: {
                              type: 'choice',
                              instructions: TaskQuestions.TARGET,
                              criteria: Object.fromEntries(options.map((option) => [option, null])),
                          },
                      }
                    : {}),
            },
        };
    }

    static lineId(index: number): string {
        return `L${String(index + 1).padStart(TaskQuestions.LINE_DIGITS, '0')}`;
    }

    /** Поиск по строкам: строки с номерами в состоянии, номера — опции выбора. */
    static find(query: string, lines: string[]): JevRequest {
        const ids = lines.map((_, index) => TaskQuestions.lineId(index));
        return {
            model: TaskQuestions.MODEL,
            state: {
                query,
                document: lines
                    .map(
                        (line, index) =>
                            `${ids[index]}| ${line.slice(0, TaskQuestions.LINE_CHARS)}`,
                    )
                    .join('\n'),
            },
            questions: {
                where: {
                    type: 'choice',
                    instructions: 'Which line of `document` contains what `query` asks for?',
                    criteria: Object.fromEntries(ids.map((id) => [id, null])),
                },
                exists: {
                    type: 'noul',
                    instructions: 'Does any line of `document` contain what `query` asks for?',
                    criteria: {
                        true: 'At least one line of `document` states what `query` asks for',
                        false: 'No line of `document` is about what `query` asks for',
                    },
                },
            },
        };
    }

    static shows(until: string, text: string): JevRequest {
        return {
            model: TaskQuestions.MODEL,
            state: { until, new_text: text },
            questions: {
                shows: {
                    type: 'noul',
                    instructions: 'Does `new_text` show what `until` describes?',
                    criteria: TaskQuestions.SHOWS_CRITERIA,
                },
            },
        };
    }
}
