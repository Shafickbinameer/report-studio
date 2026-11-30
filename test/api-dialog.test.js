/**
 * @vitest-environment jsdom
 *
 * Load from API, driven through the designer's data dialog.
 *
 * The store is injected, as in save.test.js: the routes behind it have their
 * own suite against a real server (fetch-sample.test.js), and what is specified
 * here is the flow a person goes through - paste or fetch, see the preview,
 * apply, save - and what does and does not reach the disk at the end of it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDesigner } from '../src/designer/designer.js';
import { StoreError } from '../src/shared/store.js';
import { layout, table, band } from './helpers/layout.js';

beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
    document.body.innerHTML = '<div id="report-designer"></div>';
});

let designer = null;
afterEach(() => {
    designer?.destroy();
    designer = null;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});


const RESPONSE = {
    data: {
        lines: [
            { name: 'Cable', quantity: 2, price: 40 },
            { name: 'Router', quantity: 1, price: 900 },
            { name: 'Clip', quantity: 5, price: 10 },
            { name: 'Tape', quantity: 3, price: 15 }
        ]
    }
};

/** a table over `items`, reading name, qty and price */
const report = () => layout({ bands: [band('detail', [table({ id: 'tbl' })])] });


function fakeStore({ data = {}, sources = {}, fetchSample = null } = {}) {
    const store = {
        data,
        sources,
        calls: [],
        async list() { return []; },
        async load() { throw new StoreError('none'); },
        async save(id) { return { id }; },
        async loadData(id) { return data[id] ?? null; },
        async saveData(id, payload) {
            this.calls.push(`saveData:${id}`);
            data[id] = structuredClone(payload);
            return { id };
        },
        async loadSource(id) { return sources[id] ?? null; },
        async saveSource(id, source) {
            this.calls.push(`saveSource:${id}`);
            sources[id] = structuredClone(source);
            return { id };
        }
    };

    if (fetchSample) store.fetchSample = fetchSample;
    return store;
}

function mount(store, id = 'sales') {
    designer = createDesigner({ mount: '#report-designer', layout: report(), id, store });
    return designer;
}

const root = () => document.getElementById('report-designer');
const dialog = (role) => root().querySelector(`[data-role="${role}"]`);
const data = () => dialog('data-dialog');
const api = () => dialog('api-dialog');
const inApi = (role) => api().querySelector(`[data-role="${role}"]`);

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function click(node) {
    node?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function type(node, value) {
    node.value = value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
}

function choose(mode) {
    const radio = api().querySelector(`[data-role="mode"][value="${mode}"]`);
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
}

async function openApi() {
    click(root().querySelector('.dz-bar [data-action="data"]'));
    await settle();
    click(data().querySelector('[data-role="load-api"]'));
    await settle();
}

/** a mapping of `items` <- data.lines, with qty renamed from quantity */
function mapLines() {
    click(api().querySelector('[data-api-action="add-map"]'));
    const map = api().querySelector('[data-n="0"]');
    type(map.querySelector('[data-key="target"]'), 'items');
    type(map.querySelector('[data-key="path"]'), 'lines');

    click(map.querySelector('[data-api-action="add-field"]'));
    const field = api().querySelector('[data-n="0"] [data-f="0"]');
    type(field.querySelector('[data-key="name"]'), 'qty');
    type(field.querySelector('[data-key="path"]'), 'quantity');
}


describe('Load from API, pasting a response', () => {
    it('is offered in the data dialog', async () => {
        mount(fakeStore());

        click(root().querySelector('.dz-bar [data-action="data"]'));
        await settle();

        expect(data().querySelector('[data-role="load-api"]').textContent).toBe('Load from API');
        /** nothing to reload until something has been loaded from a URL */
        expect(data().querySelector('[data-role="reload-api"]').hidden).toBe(true);
    });

    it('previews the transformed result as it is typed, first rows only', async () => {
        mount(fakeStore());
        await openApi();

        expect(inApi('confirm').disabled).toBe(true);

        type(inApi('response'), JSON.stringify(RESPONSE));
        type(inApi('root'), 'data');
        mapLines();

        const shown = JSON.parse(inApi('preview').textContent);

        expect(shown.items).toHaveLength(3);
        expect(shown.items[0]).toMatchObject({ name: 'Cable', qty: 2, price: 40 });
        expect(inApi('preview-note').textContent).toMatch(/items has 4/);
        expect(inApi('confirm').disabled).toBe(false);
    });

    it('names a bad path, and will not apply until it is fixed', async () => {
        mount(fakeStore());
        await openApi();

        type(inApi('response'), JSON.stringify(RESPONSE));
        type(inApi('root'), 'data.results');

        const error = api().querySelector('[data-role="errors"] li');

        expect(error.dataset.path).toBe('data.results');
        expect(error.textContent).toMatch(/there is no "results" in data \(it has lines\)/);
        expect(inApi('confirm').disabled).toBe(true);

        type(inApi('root'), 'data');
        mapLines();

        expect(api().querySelector('[data-role="errors"] li')).toBeNull();
        expect(inApi('confirm').disabled).toBe(false);
    });

    it('says when what was pasted is not JSON', async () => {
        mount(fakeStore());
        await openApi();

        type(inApi('response'), '<html><body>Sign in</body></html>');

        expect(inApi('response-error').textContent).toMatch(/HTML, not JSON/);
        expect(inApi('confirm').disabled).toBe(true);
    });

    it('apply fills the data box, and Save data writes it', async () => {
        const store = fakeStore();
        mount(store);
        await openApi();

        type(inApi('response'), JSON.stringify(RESPONSE));
        type(inApi('root'), 'data');
        mapLines();
        click(inApi('confirm'));
        await settle();

        expect(api()).toBeNull();

        const payload = JSON.parse(data().querySelector('[data-role="payload"]').value);
        expect(payload.items).toHaveLength(4);
        expect(payload.items[3]).toMatchObject({ name: 'Tape', qty: 3 });

        /** nothing is written until Save data */
        expect(store.calls).toEqual([]);

        click(data().querySelector('[data-role="confirm"]'));
        await settle();

        expect(store.data.sales.items[1]).toMatchObject({ name: 'Router', qty: 1, price: 900 });
        expect(store.sources.sales).toEqual({
            root: 'data',
            mapping: [{ target: 'items', path: 'lines', fields: [{ name: 'qty', path: 'quantity' }] }]
        });
    });

    it('writes nothing when the data dialog is cancelled afterwards', async () => {
        const store = fakeStore();
        mount(store);
        await openApi();

        type(inApi('response'), JSON.stringify({ items: [{ name: 'x' }] }));
        click(inApi('confirm'));
        await settle();

        click(data().querySelector('[data-role="cancel"]'));
        await settle();

        expect(store.calls).toEqual([]);
    });

    it('cancelling Load from API leaves the data box as it was', async () => {
        mount(fakeStore());
        click(root().querySelector('.dz-bar [data-action="data"]'));
        await settle();

        const before = data().querySelector('[data-role="payload"]').value;

        click(data().querySelector('[data-role="load-api"]'));
        await settle();
        click(api().querySelector('[data-role="cancel"]'));
        await settle();

        expect(api()).toBeNull();
        expect(data()).not.toBeNull();
        expect(data().querySelector('[data-role="payload"]').value).toBe(before);
    });

    it('a bare list becomes the rows of the report\'s one dataset', async () => {
        mount(fakeStore());
        await openApi();

        type(inApi('response'), JSON.stringify(RESPONSE.data.lines));

        expect(JSON.parse(inApi('preview').textContent).items).toHaveLength(3);
        expect(inApi('confirm').disabled).toBe(false);
    });
});


describe('Load from API, fetching a URL', () => {
    const URL_ = 'https://api.example.com/invoices/42';

    function fetchingStore(extra = {}) {
        const fetchSample = vi.fn(async () => ({
            status: 200, statusText: 'OK', contentType: 'application/json',
            body: JSON.stringify(RESPONSE)
        }));

        return { store: fakeStore({ fetchSample, ...extra }), fetchSample };
    }

    async function fetchWithHeader() {
        choose('url');
        type(inApi('url'), URL_);

        click(api().querySelector('[data-api-action="add-header"]'));
        const header = api().querySelector('[data-h="0"]');
        type(header.querySelector('[data-key="name"]'), 'Authorization');
        type(header.querySelector('[data-key="value"]'), 'Bearer very-secret');

        click(inApi('fetch'));
        await settle();
        await settle();
    }

    it('fetches through the designer\'s server, with the headers given', async () => {
        const { store, fetchSample } = fetchingStore();
        mount(store);
        await openApi();
        await fetchWithHeader();

        expect(fetchSample).toHaveBeenCalledWith(URL_, { Authorization: 'Bearer very-secret' });
        expect(inApi('fetch-status').textContent).toMatch(/from api\.example\.com through the designer's server/);

        type(inApi('root'), 'data');
        mapLines();

        expect(JSON.parse(inApi('preview').textContent).items[0].qty).toBe(2);
    });

    it('saves the URL and the transform, and never the headers', async () => {
        const { store } = fetchingStore();
        mount(store);
        await openApi();
        await fetchWithHeader();

        type(inApi('root'), 'data');
        mapLines();
        click(inApi('confirm'));
        await settle();

        click(data().querySelector('[data-role="confirm"]'));
        await settle();

        expect(store.sources.sales.url).toBe(URL_);
        expect(JSON.stringify(store.sources)).not.toContain('very-secret');
        expect(JSON.stringify(store.sources)).not.toContain('Authorization');
        expect(JSON.stringify(store.data)).not.toContain('very-secret');
        expect(JSON.stringify(designer.layout)).not.toContain('very-secret');
    });

    it('offers Reload once there is a URL, and Reload fetches and transforms again', async () => {
        const { store, fetchSample } = fetchingStore();
        mount(store);
        await openApi();
        await fetchWithHeader();
        type(inApi('root'), 'data');
        mapLines();
        click(inApi('confirm'));
        await settle();

        const reload = data().querySelector('[data-role="reload-api"]');
        expect(reload.hidden).toBe(false);

        /** the data changed upstream */
        fetchSample.mockImplementation(async () => ({
            status: 200, body: JSON.stringify({ data: { lines: [{ name: 'New', quantity: 9 }] } })
        }));

        click(reload);
        await settle();
        await settle();

        const payload = JSON.parse(data().querySelector('[data-role="payload"]').value);
        expect(payload.items).toEqual([{ name: 'New', quantity: 9, qty: 9 }]);

        /** the session's header went with it, though it was never saved */
        expect(fetchSample).toHaveBeenLastCalledWith(URL_, { Authorization: 'Bearer very-secret' });
    });

    it('reloads from the saved source in a later visit to the dialog', async () => {
        const { store, fetchSample } = fetchingStore({
            sources: { sales: { url: URL_, root: 'data', mapping: [{ target: 'items', path: 'lines', fields: [] }] } }
        });
        mount(store);

        click(root().querySelector('.dz-bar [data-action="data"]'));
        await settle();

        const reload = data().querySelector('[data-role="reload-api"]');
        expect(reload.hidden).toBe(false);

        click(reload);
        await settle();
        await settle();

        /** a new session: there are no headers to send, and none were saved */
        expect(fetchSample).toHaveBeenCalledWith(URL_, {});
        expect(JSON.parse(data().querySelector('[data-role="payload"]').value).items).toHaveLength(4);
    });

    it('says why Reload failed, beside the button', async () => {
        const fetchSample = vi.fn(async () => ({ status: 401, statusText: 'Unauthorized', body: '' }));
        const store = fakeStore({ fetchSample, sources: { sales: { url: URL_, root: '', mapping: [] } } });
        mount(store);

        click(root().querySelector('.dz-bar [data-action="data"]'));
        await settle();
        click(data().querySelector('[data-role="reload-api"]'));
        await settle();
        await settle();

        expect(data().querySelector('[data-role="api-status"]').textContent)
            .toMatch(/answered 401 Unauthorized - it may need an Authorization header/);
    });

    it('opens on the saved URL and transform', async () => {
        const store = fakeStore({
            fetchSample: vi.fn(),
            sources: { sales: { url: URL_, root: 'data', mapping: [{ target: 'items', path: 'lines', fields: [] }] } }
        });
        mount(store);
        await openApi();

        expect(api().querySelector('[data-role="mode"][value="url"]').checked).toBe(true);
        expect(inApi('url').value).toBe(URL_);
        expect(inApi('root').value).toBe('data');
        expect(api().querySelector('[data-n="0"] [data-key="path"]').value).toBe('lines');
    });

    it('explains CORS when there is no server and the browser refuses', async () => {
        /** a host's own store, with no fetchSample: the page fetches directly */
        const store = fakeStore();
        const refuse = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
        vi.stubGlobal('fetch', refuse);

        mount(store);
        await openApi();

        choose('url');
        type(inApi('url'), URL_);
        click(inApi('fetch'));
        await settle();
        await settle();

        expect(refuse).toHaveBeenCalled();
        expect(inApi('response-error').textContent).toMatch(/CORS/);
        expect(inApi('response-error').textContent).toMatch(/paste/);
        expect(inApi('confirm').disabled).toBe(true);
    });

    it('refuses a URL that is not http or https, without fetching', async () => {
        const { store, fetchSample } = fetchingStore();
        mount(store);
        await openApi();

        choose('url');
        type(inApi('url'), 'file:///etc/passwd');
        click(inApi('fetch'));
        await settle();

        expect(fetchSample).not.toHaveBeenCalled();
        expect(inApi('response-error').textContent).toMatch(/Only http:\/\/ and https:\/\//);
    });
});
