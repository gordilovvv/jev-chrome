/** Внешний вид курсора агента: цвета, подпись, форма стрелки и стили. */
export class CursorStyle {
    static readonly COLOR = '#FFFFFF';
    static readonly EDGE = '#111111';
    static readonly LABEL = 'Jev';
    static readonly ARROW = 'M2 2 L6.3 14.3 L8.5 9.5 L14 7.8 Z';
    static readonly LAYER =
        'position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:strict';

    static css(color = CursorStyle.COLOR, edge = CursorStyle.EDGE): string {
        return `
            .cursor { position:absolute; left:0; top:0; will-change:transform; }
            svg { display:block; overflow:visible; transform-origin: 2px 2px;
                transition: transform .1s cubic-bezier(.2,.8,.3,1.2);
                filter: drop-shadow(0 1px 1px rgba(0,0,0,.18)); }
            path { fill:${color}; stroke:${edge}; stroke-width:1.5; stroke-linejoin:round; }
            .tag { position:absolute; left:14px; top:15px; padding:1px 7px; border-radius:999px;
                background-color:${edge}; border:1px solid ${color}; color:${color};
                white-space:nowrap; opacity:.9;
                font:500 11px/14px Inter, -apple-system, system-ui, sans-serif;
                transition: transform .1s cubic-bezier(.2,.8,.3,1.2); transform-origin: 0 0; }

            .down svg { transform: scale(.84); }
            .down .tag { transform: translate(-1px,-1px) scale(.96); }

            .busy .tag { background-image: linear-gradient(100deg, transparent 30%,
                rgba(255,255,255,.35) 50%, transparent 70%); background-size: 220% 100%;
                animation: shine 1.3s linear infinite; }
            @keyframes shine { from { background-position: 120% 0; }
                to { background-position: -120% 0; } }`;
    }
}
