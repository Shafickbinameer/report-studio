/**
 * api-dialog.js is Load from API: where the data dialog gets a payload from an
 * API's response instead of from typing.
 *
 * Two ways in, because there are two situations. Someone with the API open in
 * another tool - Postman, the browser's network panel, a curl in a terminal -
 * already has the response, and pasting it is the fastest thing there is.
 * Someone without it has a URL, and wants the designer to go and get it, and to
 * do so again next week when the data has changed.
 *
 * Either way the response goes through the same transform (api-source.js), and
 * the result is shown as it is typed: the first few rows of what the report
 * will get, and every path that does not lead anywhere, by name. A mapping is
 * written by trial - try `data.lines`, see it is `data.items`, fix it - and a
 * dialog that only said so after Apply would make that a loop of round trips.
 *
 * Headers live in this dialog and in the designer's memory, and nowhere else.
 * The settings it hands back for saving are built by sourceSettings, which
 * does not know headers exist.
 *
 * Its own module rather than more of dialog.js: it has its own state, a fetch,
 * and two lists to keep in step, and none of that is shared with the others.
 * It borrows only the shell.
 */

import { openDialog } from './dialog.js';
import { esc } from '../render/items.js';
import { datasets, requiredKeys } from './sample-data.js';
import {
    applyTransform, coverage, defaultDataset, parseResponse, previewOf, sourceSettings
} from './api-source.js';


/**
 * Asks for a response and a transform, and resolves to the payload they make.
 *
 * @param {Element} root
 * @param {object} options
 * @param {object} options.layout the report, for the names it reads
 * @param {object|null} [options.source] the saved settings - url, root, mapping
 * @param {{name: string, value: string}[]} [options.headers] this session's
 *   headers for the saved URL, if any were typed earlier
 * @param {(request: {url: string, headers: object[]}) => Promise<{text: string, via: string}>} [options.load]
 *   fetches a URL; absent, only pasting is offered
 * @returns {Promise<{data: object, source: object, headers: object[]}|null>}
 *   null when cancelled
 */
export function askApi(root, { layout, source = null, headers = [], load = null } = {}) {
    const state = {
        mode: source?.url && load ? 'url' : 'paste',
        pasted: undefined,
        fetched: undefined,
        url: source?.url ?? '',
        headers: headers.length ? structuredClone(headers) : [],
        root: source?.root ?? '',
        mapping: structuredClone(Array.isArray(source?.mapping) ? source.mapping : []),
        result: null
    };

    const fallback = defaultDataset(layout);

    return openDialog(root, 'api-dialog', apiMarkup(layout, state, Boolean(load)), (host, done) => {
        const $ = (role) => host.querySelector(`[data-role="${role}"]`);

        const response = $('response');
        const responseError = $('response-error');
        const confirm = $('confirm');

        const drawHeaders = () => {
            $('headers').innerHTML = state.headers.map(headerRow).join('');
        };

        const drawMapping = () => {
            $('mapping').innerHTML = state.mapping.map(mappingRow).join('');
        };

        const showMode = () => {
            for (const group of host.querySelectorAll('[data-group]')) {
                group.hidden = group.dataset.group !== state.mode;
            }
        };

        /** the response the transform reads: the pasted one, or the fetched one */
        const current = () => (state.mode === 'paste' ? state.pasted : state.fetched);

        /**
         * Runs the transform and shows what came out. Cheap enough to do on
         * every keystroke - a sample response is small, and the preview only
         * prints a few rows of it.
         */
        const refresh = () => {
            const got = current();
            const errors = $('errors');
            const note = $('preview-note');
            const preview = $('preview');

            state.result = null;
            errors.innerHTML = '';

            if (!got || got.value === undefined) {
                preview.textContent = '';
                note.textContent = state.mode === 'paste'
                    ? 'Paste a response to see what the report will get.'
                    : 'Fetch the URL to see what the report will get.';
                confirm.disabled = true;
                return;
            }

            const { data, errors: problems } = applyTransform(got.value, {
                root: state.root, mapping: state.mapping
            }, { dataset: fallback });

            errors.innerHTML = problems
                .map(problem => `<li data-path="${esc(problem.path)}">${esc(problem.message)}</li>`)
                .join('');

            if (!data) {
                preview.textContent = '';
                note.textContent = '';
                confirm.disabled = true;
                return;
            }

            const { shown, cut } = previewOf(data);
            preview.textContent = JSON.stringify(shown, null, 2);
            note.textContent = notes(cut, coverage(data, layout));

            state.result = problems.length ? null : data;
            confirm.disabled = !state.result;
        };

        const readPasted = () => {
            const text = response.value;

            if (!text.trim()) {
                state.pasted = undefined;
                responseError.textContent = '';
            } else {
                const parsed = parseResponse(text);
                state.pasted = parsed.error ? undefined : parsed;
                responseError.textContent = parsed.error ?? '';
            }
        };

        host.addEventListener('input', event => {
            const node = event.target;
            const role = node.dataset?.role;

            if (role === 'response') readPasted();
            else if (role === 'url') state.url = node.value;
            else if (role === 'root') state.root = node.value;
            else if (role === 'mode') return;
            else if (node.dataset?.key) {
                const n = Number(node.closest('[data-n]')?.dataset.n);
                const f = node.closest('[data-f]')?.dataset.f;
                const h = node.closest('[data-h]')?.dataset.h;

                if (h !== undefined) {
                    const row = state.headers[Number(h)];
                    if (row) row[node.dataset.key] = node.value;
                    /** a header changes nothing until the next fetch */
                    return;
                }

                const entry = state.mapping[n];
                if (!entry) return;

                if (f !== undefined) {
                    const field = entry.fields?.[Number(f)];
                    if (field) field[node.dataset.key] = node.value;
                } else {
                    entry[node.dataset.key] = node.value;
                }
            }

            refresh();
        });

        host.addEventListener('change', event => {
            if (event.target.dataset?.role !== 'mode') return;

            state.mode = event.target.value;
            responseError.textContent = state.mode === 'paste' && response.value.trim()
                ? (parseResponse(response.value).error ?? '')
                : '';
            showMode();
            refresh();
        });

        host.addEventListener('click', event => {
            const button = event.target.closest?.('[data-api-action]');
            if (!button) return;

            event.preventDefault();

            const action = button.dataset.apiAction;
            const n = Number(button.closest('[data-n]')?.dataset.n);
            const f = Number(button.closest('[data-f]')?.dataset.f);
            const h = Number(button.closest('[data-h]')?.dataset.h);

            if (action === 'add-header') {
                state.headers.push({ name: '', value: '' });
                drawHeaders();
                $('headers').querySelector(`[data-h="${state.headers.length - 1}"] input`)?.focus();
                return;
            }

            if (action === 'remove-header') {
                state.headers.splice(h, 1);
                drawHeaders();
                return;
            }

            if (action === 'add-map') {
                state.mapping.push({ target: '', path: '', fields: [] });
                drawMapping();
                $('mapping').querySelector(`[data-n="${state.mapping.length - 1}"] input`)?.focus();
            } else if (action === 'remove-map') {
                state.mapping.splice(n, 1);
                drawMapping();
            } else if (action === 'add-field') {
                const entry = state.mapping[n];
                if (!entry) return;
                (entry.fields ??= []).push({ name: '', path: '' });
                drawMapping();
                $('mapping')
                    .querySelector(`[data-n="${n}"] [data-f="${entry.fields.length - 1}"] input`)?.focus();
            } else if (action === 'remove-field') {
                state.mapping[n]?.fields?.splice(f, 1);
                drawMapping();
            }

            refresh();
        });

        $('fetch')?.addEventListener('click', async () => {
            const button = $('fetch');
            const status = $('fetch-status');

            button.disabled = true;
            status.textContent = 'Fetching...';
            responseError.textContent = '';

            try {
                const answer = await load({ url: state.url, headers: state.headers });
                const parsed = parseResponse(answer.text);

                state.fetched = parsed.error ? undefined : parsed;
                responseError.textContent = parsed.error ?? '';
                status.textContent = parsed.error ? '' : fetchedNote(state.url, answer);
            } catch (error) {
                state.fetched = undefined;
                status.textContent = '';
                responseError.textContent = error?.message ?? String(error);
            } finally {
                button.disabled = false;
            }

            refresh();
        });

        confirm.addEventListener('click', () => {
            if (!state.result) return;

            done({
                data: state.result,
                source: sourceSettings({
                    url: state.mode === 'url' ? state.url : '',
                    root: state.root,
                    mapping: state.mapping
                }),
                headers: state.headers.filter(row => String(row.name ?? '').trim())
            });
        });

        drawHeaders();
        drawMapping();
        showMode();
        refresh();

        (state.mode === 'url' ? $('url') : response)?.focus();
    });
}


/** what came back, and which way - the server's or the browser's */
function fetchedNote(url, answer) {
    let host = url;

    try {
        host = new URL(url).host;
    } catch { /* already checked by the fetch; this is only for the words */ }

    const size = new Blob([answer.text ?? '']).size;
    const amount = size < 1024 ? `${size} bytes` : `${Math.round(size / 1024)} KB`;

    return `Fetched ${amount} from ${host}` +
        (answer.via === 'server' ? ' through the designer\'s server.' : '.');
}


/**
 * The words under the preview: which lists were cut short, and which of the
 * report's datasets the result does not supply. The second is not an error -
 * those preview with sample rows - but it is the answer to "why does my table
 * still say Name 1?".
 */
function notes(cut, { missing, notLists }) {
    const said = [];

    if (cut.length) {
        said.push(`Showing the first rows only: ${cut
            .map(c => `${c.path} has ${c.total}`).join(', ')}.`);
    }

    if (missing.length) {
        said.push(`Not in the result, so they preview with sample rows: ${missing.join(', ')}.`);
    }

    if (notLists.length) {
        said.push(`The report reads rows from ${notLists.join(', ')}, but the result has ` +
            `something other than a list there.`);
    }

    return said.join(' ');
}


function headerRow(row, h) {
    return `
    <div class="dz-api-row dz-api-header" data-h="${h}">
        <input type="text" data-key="name" value="${esc(row.name ?? '')}" spellcheck="false"
               autocomplete="off" placeholder="Authorization" aria-label="Header name ${h + 1}">
        <input type="text" data-key="value" value="${esc(row.value ?? '')}" spellcheck="false"
               autocomplete="off" placeholder="Bearer ..." aria-label="Header value ${h + 1}">
        <button type="button" class="dz-icon" data-api-action="remove-header"
                title="Remove this header" aria-label="Remove header ${h + 1}">&times;</button>
    </div>`;
}


function mappingRow(entry, n) {
    const fields = Array.isArray(entry.fields) ? entry.fields : [];

    return `
    <div class="dz-api-map" data-n="${n}">
        <div class="dz-api-row">
            <input type="text" data-key="target" value="${esc(entry.target ?? '')}"
                   list="dz-api-targets" spellcheck="false" autocomplete="off"
                   placeholder="dataset or key" aria-label="Report name ${n + 1}">
            <span class="dz-api-from" aria-hidden="true">&larr;</span>
            <input type="text" data-key="path" value="${esc(entry.path ?? '')}"
                   spellcheck="false" autocomplete="off"
                   placeholder="path, as data.lines" aria-label="Path for mapping ${n + 1}">
            <button type="button" class="dz-icon" data-api-action="remove-map"
                    title="Remove this mapping" aria-label="Remove mapping ${n + 1}">&times;</button>
        </div>

        ${fields.map((field, f) => `
        <div class="dz-api-row dz-api-field" data-f="${f}">
            <input type="text" data-key="name" value="${esc(field.name ?? '')}"
                   list="dz-api-fields" spellcheck="false" autocomplete="off"
                   placeholder="field" aria-label="Field name ${f + 1} of mapping ${n + 1}">
            <span class="dz-api-from" aria-hidden="true">&larr;</span>
            <input type="text" data-key="path" value="${esc(field.path ?? '')}"
                   spellcheck="false" autocomplete="off"
                   placeholder="its name in each row" aria-label="Path for field ${f + 1} of mapping ${n + 1}">
            <button type="button" class="dz-icon" data-api-action="remove-field"
                    title="Remove this rename" aria-label="Remove field ${f + 1} of mapping ${n + 1}">&times;</button>
        </div>`).join('')}

        <button type="button" class="dz-api-link" data-api-action="add-field">Rename a field</button>
    </div>`;
}


/**
 * The names the report reads, offered as suggestions while typing a mapping -
 * suggestions only, since the response may supply a key the report will read
 * once the next placeholder is added.
 */
function suggestions(layout) {
    const sets = datasets(layout);
    const { root } = requiredKeys(layout);

    const targets = [...new Set([...sets.keys(), ...root])];
    const fields = [...new Set([...sets.values()].flatMap(set => [...set]))];

    const options = (list) => list.map(name => `<option value="${esc(name)}"></option>`).join('');

    return `
        <datalist id="dz-api-targets">${options(targets)}</datalist>
        <datalist id="dz-api-fields">${options(fields)}</datalist>`;
}


function apiMarkup(layout, state, canFetch) {
    const mode = (value, label) => `
        <label class="dz-format-type">
            <input type="radio" name="dz-api-mode" data-role="mode" value="${value}"
                   ${state.mode === value ? 'checked' : ''}>
            <span>${label}</span>
        </label>`;

    return `
    <div class="modal-backdrop" data-role="backdrop"></div>

    <div class="modal-card is-wide dz-api-card" role="dialog" aria-modal="true"
         aria-labelledby="dz-api-title">
        <h2 id="dz-api-title">Load from API</h2>

        ${canFetch ? `
        <fieldset class="dz-format-types">
            <legend>Response</legend>
            <div class="dz-format-track">
                ${mode('paste', 'Paste a response')}
                ${mode('url', 'Fetch a URL')}
            </div>
        </fieldset>` : ''}

        <div data-group="paste">
            <textarea class="dz-payload dz-api-response" data-role="response" rows="7"
                      spellcheck="false" aria-label="Response"
                      placeholder='{ "data": { "results": [ ... ] } }'></textarea>
        </div>

        ${canFetch ? `
        <div data-group="url" hidden>
            <div class="dz-field">
                <label for="dz-api-url">URL</label>
                <input type="url" id="dz-api-url" data-role="url" value="${esc(state.url)}"
                       spellcheck="false" autocomplete="off"
                       placeholder="https://api.example.com/invoices/42">
            </div>

            <div class="dz-field">
                <label>Headers</label>
                <div class="dz-api-rows" data-role="headers"></div>
                <button type="button" class="dz-add-row" data-api-action="add-header">Add header</button>
            </div>

            <p class="modal-summary dz-api-hint">
                Headers, such as an Authorization token, are kept only while the
                designer is open. They are never saved with the report or its data.
            </p>

            <div class="dz-api-fetch">
                <button type="button" class="dz-api-button" data-role="fetch">Fetch</button>
                <span class="dz-api-status" data-role="fetch-status" aria-live="polite"></span>
            </div>
        </div>` : ''}

        <p class="dz-parse-error" data-role="response-error" aria-live="polite"></p>

        <div class="dz-field">
            <label for="dz-api-root">Use the part at <span class="dz-api-optional">optional</span></label>
            <input type="text" id="dz-api-root" data-role="root" value="${esc(state.root)}"
                   spellcheck="false" autocomplete="off"
                   placeholder="data.results - leave empty for the whole response">
        </div>

        <div class="dz-field">
            <label>Map to the report's names <span class="dz-api-optional">optional</span></label>
            <div class="dz-api-rows" data-role="mapping"></div>
            <button type="button" class="dz-add-row" data-api-action="add-map">Add mapping</button>
        </div>

        ${suggestions(layout)}

        <div class="dz-field">
            <label>Result</label>
            <pre class="dz-api-preview" data-role="preview" aria-live="polite"></pre>
        </div>

        <p class="modal-summary dz-api-note" data-role="preview-note"></p>
        <ul class="dz-api-errors" data-role="errors" aria-live="polite"></ul>

        <div class="modal-actions">
            <button type="button" data-role="cancel">Cancel</button>
            <button type="button" class="is-primary" data-role="confirm" disabled>Apply</button>
        </div>
    </div>`;
}
