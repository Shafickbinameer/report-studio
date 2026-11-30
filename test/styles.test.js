/**
 * The stylesheets, checked as text.
 *
 * Nothing else in the suite reads CSS, which is how a stylesheet split across
 * files once shipped with an `@media print` block whose closing brace had been
 * left in the other file. An unbalanced brace does not fail loudly - it eats
 * every rule after it, so the screen simply loses its styling and the tests all
 * still pass.
 *
 * These are cheap structural checks, not a parser. They catch the failure mode
 * that actually happened: a rule cut in half, an import in the wrong place, a
 * selector that vanished when a file was split.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';

/**
 * Newlines are normalised because the selectors below are looked for as literal
 * text, newline and all: a multi-line selector is never found in a CRLF
 * checkout, and the miss reads as a deleted rule rather than as a git setting.
 * .gitattributes pins the endings to LF; this keeps the check honest anyway.
 */
const read = (file) =>
    readFileSync(resolvePath(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');

const SHEETS = [
    'src/shared/theme.css',
    'src/shared/brand.css',
    'src/shared/dropdown.css',
    'src/shared/modal.css',
    'src/render/report.css',
    'src/designer/styles.css',
    'src/preview/chrome.css',
    'src/preview/styles.css',
    'src/grid/grid.css'
];

/** braces inside comments and strings would skew the count */
function stripNoise(css) {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/"(?:[^"\\]|\\.)*"/g, '""')
        .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

const count = (text, ch) => (text.match(new RegExp(`\\${ch}`, 'g')) || []).length;


describe.each(SHEETS)('%s', (file) => {
    const css = read(file);
    const bare = stripNoise(css);

    it('balances its braces', () => {
        expect(count(bare, '{')).toBe(count(bare, '}'));
    });

    it('never nests a rule two deep outside a media block', () => {
        /**
         * A stray closing brace shows up as the depth going negative long
         * before the totals stop matching, so this catches it at the line.
         */
        /**
         * Walked once and asserted once. Two expects per character was some
         * two hundred thousand of them for the designer's sheet, which ran past
         * the timeout whenever the whole suite shared the machine.
         */
        let depth = 0;
        let line = 1;
        let fault = null;

        for (const ch of bare) {
            if (ch === '\n') line++;
            else if (ch === '{') depth++;
            else if (ch === '}') depth--;

            if (depth < 0 || depth > 2) {
                fault = `depth ${depth} at line ${line} of the sheet with comments stripped`;
                break;
            }
        }

        expect(fault).toBeNull();
    });

    it('puts every @import before the first rule', () => {
        /** CSS drops an @import that follows a rule, silently */
        const firstRule = bare.indexOf('{');
        const lastImport = bare.lastIndexOf('@import');

        if (lastImport === -1 || firstRule === -1) return;
        expect(lastImport).toBeLessThan(firstRule);
    });

    it('closes every block it opens by the end of the file', () => {
        /** a sheet that is nothing but imports has no block to close */
        if (!bare.includes('{')) return;

        expect(bare.trim().endsWith('}')).toBe(true);
    });

    it('styles nothing of the host page it is linked into', () => {
        /**
         * `* { margin: 0 }`, `body { font-family: Courier Prime }` and the
         * palette on :root were all here once, so linking viewer.css set the
         * host's whole page in Courier and took its margins away - and a host
         * with its own --border or --accent fought the viewer over them.
         * Every rule names something the package owns instead.
         */
        const global = /^(\*|:root|html|body)(?![\w-])/;
        const leaks = [];

        for (const chunk of bare.split('}')) {
            if (!chunk.includes('{')) continue;

            for (const part of chunk.split('{').at(-2).split(',')) {
                const selector = part.trim();
                if (selector && !selector.startsWith('@') && global.test(selector)) {
                    leaks.push(selector);
                }
            }
        }

        expect(leaks, 'a rule that reaches the host page').toEqual([]);
    });
});


describe('what each sheet is responsible for', () => {
    it('keeps the palette in the shared theme, not in a screen', () => {
        expect(read('src/shared/theme.css')).toContain('--surface:');

        for (const file of ['src/designer/styles.css', 'src/preview/styles.css']) {
            expect(read(file)).not.toContain('--surface:');
        }
    });

    it('scopes the report rules under .page, so a rail is not restyled', () => {
        /**
         * The bare `p`/`table`/`th` selectors this replaced were safe while the
         * whole window was the report. The designer has a properties rail full
         * of its own paragraphs and would have had them absolutely positioned.
         */
        const report = stripNoise(read('src/render/report.css'));

        for (const rule of report.split('}')) {
            const selector = rule.split('{')[0].trim();
            if (!selector) continue;

            for (const part of selector.split(',')) {
                expect(part.trim()).toMatch(/^\.(page|band)\b/);
            }
        }
    });

    it('gives the dialog shell to both screens and the cards to neither', () => {
        expect(read('src/shared/modal.css')).toContain('.modal-card');
        /** the export format cards are the preview's business alone */
        expect(read('src/shared/modal.css')).not.toContain('.format-note');
        expect(read('src/preview/chrome.css')).toContain('.format-note');
    });

    it('has both screens import every layer they draw with', () => {
        for (const file of ['src/designer/styles.css', 'src/preview/styles.css']) {
            const css = read(file);

            expect(css).toContain('shared/theme.css');
            expect(css).toContain('render/report.css');
            expect(css).toContain('shared/modal.css');
        }
    });

    it('gives the designer the viewer chrome it opens a report with', () => {
        /**
         * "Open the report in its own tab" calls openViewerWindow, which builds
         * a window out of the designer page's stylesheets and mounts a viewer
         * into it. The viewer's toolbar and pager are drawn by chrome.js and
         * styled by chrome.css - which the designer never draws itself, so it
         * was never imported, so the report opened in that window came up as
         * unstyled markup.
         */
        expect(read('src/designer/styles.css')).toContain('preview/chrome.css');
    });

    it('scopes every viewer rule to the mount, so importing it is safe', () => {
        /**
         * The designer imports this file for the sake of the window it opens a
         * report into, and the designer's canvas draws `class="page dz-page"`.
         * An unscoped `.page { display: none }` - which is how the viewer pages
         * its report - therefore blanked the design sheet. Every rule is scoped
         * to .report-viewer for that reason, and a host linking viewer.css
         * beside its own stylesheet gets the same protection.
         *
         * The exceptions are the mount and the two classes a page puts around
         * it. The print rule that stops the backdrop printing names
         * .graph-paper rather than body, so it leaves a host's page alone.
         */
        const allowed = /^(\.report-viewer|\.graph-paper|\.report-fills-window)(?![\w-])/;
        const chrome = stripNoise(read('src/preview/chrome.css'));
        const leaks = [];

        for (const chunk of chrome.split('}')) {
            const head = chunk.split('{')[0];
            if (!chunk.includes('{')) continue;

            for (const part of head.split(',')) {
                const selector = part.trim().replace(/^@media[^{]*$/, '');
                if (!selector || selector.startsWith('@')) continue;

                if (!allowed.test(selector)) leaks.push(selector);
            }
        }

        expect(leaks, 'a viewer rule that reaches outside its mount').toEqual([]);
    });

    it('keeps the designer canvas visible with the viewer chrome imported', () => {
        /**
         * The one that actually broke: the sheet vanished because a rule the
         * designer had never seen before now hid it. Pinned as a selector check
         * because the failure is invisible to every other spec in the suite.
         */
        const chrome = stripNoise(read('src/preview/chrome.css'));

        expect(chrome).not.toMatch(/(^|[},])\s*\.page\s*\{/);
        expect(chrome).toContain('.report-viewer .page');
    });

    it('keeps the viewer chrome free of the layers both screens already have', () => {
        /**
         * The designer imports chrome.css beside its own copies of the shared
         * layers. Were the chrome to import them too they would be applied
         * twice on that page, and the second copy would outrank anything the
         * designer had overridden in between.
         */
        const chrome = read('src/preview/chrome.css');

        expect(chrome).not.toContain('@import');
    });

    /** Print and Export at work spin where their glyph was, more slowly for reduced motion */
    it('gives a busy toolbar button a spinner in place of its glyph', () => {
        const chrome = read('src/preview/chrome.css');

        const rule = (selector) => {
            const at = chrome.indexOf(`${selector} {`);
            return at === -1 ? '' : chrome.slice(at, chrome.indexOf('}', at));
        };

        const busy = '.report-viewer .toolbar button[aria-busy="true"]';

        expect(rule(`${busy} > svg`)).toContain('display: none');
        expect(rule(`${busy}::before`)).toContain('animation: report-viewer-spin');
        expect(chrome).toContain('@keyframes report-viewer-spin');

        /** one of the reduced-motion blocks slows the spinner */
        const reduced = chrome.split('@media (prefers-reduced-motion: reduce)').slice(1)
            .map(block => block.slice(0, block.indexOf('}\n}')));
        expect(reduced.some(block => block.includes(`${busy}::before`))).toBe(true);
    });

    it('leaves the sheet a consumer links a complete one', () => {
        /** report-studio/viewer.css is documented as the only file to link */
        const css = read('src/preview/styles.css');

        for (const layer of ['shared/theme.css', 'render/report.css',
            'shared/modal.css', 'shared/dropdown.css', 'chrome.css']) {
            expect(css, layer).toContain(layer);
        }
    });
});


describe('rules that reach further than they mean to', () => {
    const designer = stripNoise(read('src/designer/styles.css'));

    /** the declarations of the first rule whose selector matches exactly */
    function ruleFor(selector) {
        for (const chunk of designer.split('}')) {
            const [head, body] = chunk.split('{');
            if (!body) continue;

            if (head.trim() === selector) return body;
        }
        return null;
    }

    it('does not size every dialog field for the narrowest one', () => {
        /**
         * `.modal-card .dz-field` was `auto 90px`, written for a column count
         * and then silently squeezing everything that arrived later - the
         * report picker and the save dialog's name box were both 90px wide
         * because of it, and 714 specs passed while they were.
         *
         * A base rule inside a component scope sets the general case; the
         * narrow one asks for itself.
         */
        const base = ruleFor('.modal-card .dz-field');

        expect(base, 'the modal field base rule has gone').not.toBeNull();
        expect(base).not.toMatch(/grid-template-columns:[^;]*\d+px/);
    });

    it('keeps the narrow dialog field opt-in, by its own class', () => {
        const narrow = ruleFor('.modal-card .dz-field-count');

        expect(narrow).not.toBeNull();
        expect(narrow).toMatch(/grid-template-columns:.*px/);
    });

    it('keeps the designer inside the element it was mounted in', () => {
        /**
         * The bar was position: fixed and the row below it 100vh tall, so a
         * designer mounted under a host's own header sat over that header -
         * and over the tabs the user would have left by. The README says the
         * designer mounts like the viewer, in any element; this holds it to it.
         */
        const root = ruleFor('.report-designer');
        const bar = ruleFor('.dz-bar');
        const body = ruleFor('.dz-body');

        expect(root).toMatch(/height:\s*100%/);
        expect(bar).not.toMatch(/position:\s*fixed/);
        expect(body).not.toMatch(/100vh/);
        expect(body).toMatch(/flex:\s*1/);
    });

    it('keeps what the rail positions inside the rail, so the window never scrolls', () => {
        /**
         * The rail's screen-reader labels are position: absolute. With the
         * rail unpositioned they were placed against the window, not the rail
         * - and a long rail (a labels report) left them below the window's
         * edge, so the whole designer scrolled up into ~120px of empty space.
         */
        expect(ruleFor('.dz-panel .dz-sr')).toMatch(/position:\s*absolute/);
        expect(ruleFor('.dz-panel')).toMatch(/position:\s*relative/);

        /** and anything that slips past its own area is cut off at the designer's edge */
        expect(ruleFor('.report-designer')).toMatch(/overflow:\s*clip/);
    });

    it('lets a host hide either screen with the hidden attribute', () => {
        /**
         * Both roots are display: flex, and a class outranks the browser's own
         * [hidden] { display: none } - so a host hiding the designer behind a
         * tab still had it drawn under the report.
         */
        const chrome = stripNoise(read('src/preview/chrome.css'));

        expect(ruleFor('.report-designer[hidden]')).toMatch(/display:\s*none/);
        expect(chrome).toMatch(/\.report-viewer\[hidden\]\s*\{\s*display:\s*none/);
    });

    it('gives the report picker a rule that outranks the field base', () => {
        /**
         * Both are class selectors, so a `.dz-field-picker` rule loses to a
         * `.modal-card .dz-field` one however far down the file it sits. The
         * picker's rules carry the same scope for that reason.
         */
        for (const line of designer.split('\n')) {
            const head = line.trim();
            if (!head.startsWith('.dz-field-picker')) continue;

            expect(head, 'a picker rule that cannot win').toBe('unreachable');
        }
    });
});


describe('the stylesheet a consumer links', () => {
    const report = read('src/render/report.css');

    it('carries a fallback for every colour it uses', () => {
        /**
         * An application that links this and nothing else has none of the
         * designer's variables. Without a fallback `border: 1px solid
         * var(--border)` resolves to nothing, the table looks borderless, and
         * the report looks broken rather than unthemed.
         */
        const bare = stripNoise(report).match(/var\(--[a-z-]+\s*\)/g) ?? [];
        expect(bare, 'a variable with no fallback').toEqual([]);
    });

    it('keeps the two rules that are not decoration', () => {
        /**
         * These are why a report drawn without this sheet is wrong rather than
         * merely plain: column widths are ignored without the first, and every
         * text item is pushed off its position by the browser's default
         * paragraph margin without the second.
         */
        expect(report).toMatch(/table-layout:\s*fixed/);
        expect(report).toMatch(/\.page p\s*\{[^}]*margin:\s*0/s);
    });

    it('is reachable by the name the README gives it', () => {
        const pkg = JSON.parse(read('package.json'));

        expect(pkg.exports['./report.css']).toBe('./src/render/report.css');
    });
});


describe('report.css - a table row is exactly its declared height', () => {
    /**
     * The engine paginates a table as headerHeight + rows x rowHeight. A <tr>
     * honours `height` only as a minimum, and under border-collapse a 1px cell
     * rule costs another pixel per row on top of it - so cell padding and cell
     * borders both grew the table past the space that was reserved for it. Two
     * pixels a row is invisible until the thirtieth row prints over the page
     * footer, so the height, the padding and the rules all belong to the .cell
     * box, where they cannot add to the row.
     */
    const css = stripNoise(read('src/render/report.css'));

    const rule = (selector) => {
        const at = css.indexOf(selector);
        if (at === -1) return null;
        return css.slice(at, css.indexOf('}', at));
    };

    it('leaves the cell itself nothing that can add to a row', () => {
        const cells = rule('.page th,\n.page td');

        expect(cells).not.toBeNull();
        expect(cells).toMatch(/border:\s*none/);
        expect(cells).toMatch(/padding:\s*0/);
    });

    it('draws the rules inside the .cell box instead', () => {
        const cell = rule('.page .cell');

        expect(cell).not.toBeNull();
        expect(cell).toMatch(/box-sizing:\s*border-box/);
        expect(cell).toMatch(/border-top:\s*var\(--rs-rule-width, 1px\)/);
        expect(cell).toMatch(/border-left:\s*var\(--rs-rule-width, 1px\)/);
    });

    it('closes the grid on the outer right and bottom edges', () => {
        expect(css).toMatch(/\.page tr > :last-child \.cell\s*\{[^}]*border-right/);
        expect(css).toMatch(/\.page tbody tr:last-child \.cell\s*\{[^}]*border-bottom/);
    });
});


describe('report.css - the table chooses its own header', () => {
    const css = stripNoise(read('src/render/report.css'));

    it('reads the fill and the text colour the table set, each with a fallback', () => {
        expect(css).toContain('background: var(--rs-head-bg, var(--surface-muted, #f1f3f5))');
        expect(css).toContain('color: var(--rs-head-color, inherit)');
    });

    /**
     * A host that links this sheet and nothing else has no table that has said
     * anything - so the header has to look like a header on the fallback alone.
     */
    it('still draws a header for a table that sets nothing', () => {
        expect(css).toMatch(/\.page th\s*\{[^}]*font-weight:\s*600/s);
    });

    /** .cell takes the body colour; inside a header the header's own must win */
    it('keeps the header colour over the body colour inside the cell box', () => {
        expect(css).toMatch(/\.page th \.cell\s*\{[^}]*color:\s*var\(--rs-head-color, var\(--rs-cell-color, inherit\)\)/s);
    });
});


describe('report.css - text breaks where the engine measured it', () => {
    const css = stripNoise(read('src/render/report.css'));

    /** wrapLines cuts a word wider than its box; the browser has to as well */
    it('breaks a word too wide for its box rather than running it past the edge', () => {
        expect(css).toMatch(/\.page p\s*\{[^}]*overflow-wrap:\s*anywhere/s);
    });
});


describe('report.css - the table chooses its own grid', () => {
    const css = stripNoise(read('src/render/report.css'));

    it('reads the width, style and colour the table set, each with a fallback', () => {
        for (const side of ['border-top', 'border-left', 'border-right', 'border-bottom']) {
            expect(css, side).toContain(
                `${side}: var(--rs-rule-width, 1px) var(--rs-rule-style, solid) ` +
                `var(--rs-rule-color, var(--border, #cdd4db))`);
        }
    });

    /**
     * A table that says nothing is still drawn: the sheet is shipped for a host
     * to link on its own, and a grid that only appeared once the designer had
     * touched it would read as no grid at all.
     */
    it('draws a hairline for a table that sets nothing', () => {
        expect(css).toContain('var(--rs-rule-width, 1px)');
        expect(css).toContain('var(--rs-rule-style, solid)');
    });
});


describe('the designer page', () => {
    /**
     * The designer is height: 100% of its mount. On its own page nothing gave
     * the mount a height, so the designer was only as tall as its contents -
     * and with a small page and a box selected, its bottom edge rose two-thirds
     * of the way up the window and fell again on deselecting.
     */
    it('gives the page, and so the designer on it, the window\'s height', () => {
        const css = stripNoise(read('src/designer/styles.css'));
        const rule = css.match(/\.report-studio-page,\s*\.report-studio-page body\s*\{([^}]*)\}/);

        expect(rule).not.toBeNull();
        expect(rule[1]).toMatch(/height:\s*100%/);
    });

    it('is the page that carries the class the rule is written for', () => {
        expect(read('src/designer/index.html')).toMatch(/<html[^>]*class="report-studio-page"/);
    });
});