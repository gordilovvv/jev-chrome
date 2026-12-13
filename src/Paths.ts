import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Где лежат данные сервера. Запуск из папки с исходниками (src/ или plugin/server/) — данные
 * в этой же папке проекта; иначе в ~/.jev-browser. JEV_BROWSER_DATA задаёт папку явно.
 */
export class Paths {
    private static readonly HERE = dirname(fileURLToPath(import.meta.url));
    private static readonly HOME = Paths.home();

    static readonly LOGS = join(Paths.HOME, 'logs');
    static readonly KNOWLEDGE = join(Paths.HOME, 'knowledge');
    static readonly CACHE = join(Paths.HOME, 'node_modules', '.cache', 'jev-chrome');
    static readonly ENV = join(Paths.HOME, '.env');
    static readonly SWIFT = [Paths.HERE, join(Paths.HERE, 'Adapters', 'Input')]
        .map((dir) => join(dir, 'MacInputHelper.swift'))
        .find((file) => existsSync(file));

    private static home(): string {
        if (process.env.JEV_BROWSER_DATA) {
            return resolve(process.env.JEV_BROWSER_DATA);
        }
        const project = ['..', '../..']
            .map((up) => resolve(Paths.HERE, up))
            .find((root) => existsSync(join(root, 'src', 'Mcp.ts')));
        return project ?? join(homedir(), '.jev-browser');
    }
}
