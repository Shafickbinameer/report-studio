/**
 * The dev server's sample fetcher, and the source file kept beside a report.
 *
 * Driven through a real http server like routes.test.js, with the *outgoing*
 * fetch injected: what is specified is what the route lets through, refuses
 * and cuts off, and a real network would make every one of those claims about
 * somebody else's server instead.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReportRoutes } from '../src/server/routes.js';
import { fetchSample } from '../src/server/fetch-sample.js';

let dir;
let server;
let base;
let upstream;

/** what the API "answers": replaced per test */
const answer = (body, init = {}) => new Response(body, {
    status: 200, headers: { 'content-type': 'application/json' }, ...init
});

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'report-studio-fetch-'));
    upstream = vi.fn(async () => answer('{"data":{"items":[1,2]}}'));

    const handle = createReportRoutes({
        dir,
        fetchSample: { fetch: (...args) => upstream(...args), timeoutMs: 200, maxBytes: 1000 }
    });

    server = createServer((req, res) => {
        handle(req, res, () => {
            res.statusCode = 404;
            res.end('fell through');
        });
    });

    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
    await new Promise(ok => server.close(ok));
    await rm(dir, { recursive: true, force: true });
});


const post = (body, headers = { 'Content-Type': 'application/json' }) =>
    fetch(`${base}/__reports/_fetch-sample`, {
        method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body)
    });


describe('POST /__reports/_fetch-sample', () => {
    it('fetches the URL and hands back the API\'s status and body', async () => {
        const response = await post({ url: 'https://api.example.com/items' });
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body).toMatchObject({ status: 200, body: '{"data":{"items":[1,2]}}' });
        expect(body.contentType).toMatch(/application\/json/);
        expect(upstream.mock.calls[0][0]).toBe('https://api.example.com/items');
    });

    it('forwards the headers it was given, and nothing of the request it came in on', async () => {
        await fetch(`${base}/__reports/_fetch-sample`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: 'session=mine' },
            body: JSON.stringify({ url: 'https://api.example.com/x', headers: { Authorization: 'Bearer t' } })
        });

        const sent = upstream.mock.calls[0][1].headers;

        expect(sent.Authorization).toBe('Bearer t');
        expect(Object.keys(sent).map(k => k.toLowerCase())).not.toContain('cookie');
    });

    it('passes the API\'s own refusal through as data, not as its own failure', async () => {
        upstream = vi.fn(async () => answer('{"error":"no"}', { status: 401, statusText: 'Unauthorized' }));

        const response = await post({ url: 'https://api.example.com/x' });

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ status: 401, statusText: 'Unauthorized' });
    });

    it('refuses anything but http and https, without fetching', async () => {
        for (const url of ['file:///etc/passwd', 'data:application/json,{}', 'ftp://x.example/a', 'javascript:1']) {
            const response = await post({ url });

            expect(response.status, url).toBe(400);
            expect((await response.json()).error, url).toMatch(/only http:\/\/ and https:\/\//);
        }

        expect(upstream).not.toHaveBeenCalled();
    });

    it('refuses something that is not a URL at all', async () => {
        const response = await post({ url: 'not a url' });

        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(/not a full URL/);
    });

    it('refuses a header name that is not one, naming it', async () => {
        const response = await post({ url: 'https://api.example.com/x', headers: { 'Bad Name': 'x' } });

        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatch(/"Bad Name" is not a usable header name/);
        expect(upstream).not.toHaveBeenCalled();
    });

    it('refuses a header value that would split the request', async () => {
        const response = await post({ url: 'https://api.example.com/x', headers: { X: 'a\r\nInjected: 1' } });
        expect(response.status).toBe(400);
    });

    it('gives up on an API that does not answer in time', async () => {
        upstream = vi.fn((url, { signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
        }));

        const started = Date.now();
        const response = await post({ url: 'https://slow.example.com/x' });

        expect(response.status).toBe(504);
        expect((await response.json()).error).toMatch(/slow\.example\.com did not answer within 0\.2 seconds/);
        expect(Date.now() - started).toBeLessThan(5000);
    });

    it('refuses an answer that says it is larger than the cap, before reading it', async () => {
        upstream = vi.fn(async () => answer('{}', { headers: { 'content-length': '5000' } }));

        const response = await post({ url: 'https://big.example.com/x' });

        expect(response.status).toBe(502);
        expect((await response.json()).error).toMatch(/larger than .* MB/);
    });

    it('stops reading an answer that passes the cap without saying so', async () => {
        /** a stream with no declared length, which goes on past the cap */
        let pulled = 0;
        const stream = new ReadableStream({
            pull(controller) {
                pulled++;
                controller.enqueue(new TextEncoder().encode('x'.repeat(300)));
                if (pulled > 100) controller.close();
            }
        });

        upstream = vi.fn(async () => new Response(stream, { status: 200 }));

        const response = await post({ url: 'https://big.example.com/x' });

        expect(response.status).toBe(502);
        expect((await response.json()).error).toMatch(/too big for sample data/);
        expect(pulled).toBeLessThan(20);
    });

    it('says when the API cannot be reached at all', async () => {
        upstream = vi.fn(async () => {
            throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
        });

        const response = await post({ url: 'https://nowhere.example/x' });

        expect(response.status).toBe(502);
        expect((await response.json()).error).toBe('could not reach nowhere.example: ENOTFOUND');
    });

    it('takes JSON only, so another site\'s plain form post cannot use it', async () => {
        const response = await post({ url: 'https://api.example.com/x' }, { 'Content-Type': 'text/plain' });

        expect(response.status).toBe(415);
        expect(upstream).not.toHaveBeenCalled();
    });

    it('refuses a request from a page on another origin', async () => {
        const response = await post({ url: 'https://api.example.com/x' }, {
            'Content-Type': 'application/json', Origin: 'https://evil.example'
        });

        expect(response.status).toBe(403);
        expect(upstream).not.toHaveBeenCalled();
    });

    it('accepts one from the page it serves', async () => {
        const response = await post({ url: 'https://api.example.com/x' }, {
            'Content-Type': 'application/json', Origin: base
        });

        expect(response.status).toBe(200);
    });

    it('is POST only', async () => {
        expect((await fetch(`${base}/__reports/_fetch-sample`)).status).toBe(405);
    });

    it('says when the request body is not JSON', async () => {
        const response = await post('{ nope');
        expect(response.status).toBe(400);
    });

    it('cannot be mistaken for a report, nor a report for it', async () => {
        /** an underscore cannot start a report id, so there is no report to shadow */
        const response = await fetch(`${base}/__reports/_fetch-sample/data`);
        expect(response.status).toBe(400);
    });
});


describe('fetchSample on its own', () => {
    it('reads a body without a stream, within the cap', async () => {
        const fake = async () => ({
            status: 200, statusText: 'OK', headers: new Headers(), body: null, text: async () => '{"a":1}'
        });

        const { status, body } = await fetchSample({ url: 'https://api.example.com' }, { fetch: fake });

        expect(status).toBe(200);
        expect(body.body).toBe('{"a":1}');
    });

    it('caps a body without a stream too', async () => {
        const fake = async () => ({
            status: 200, headers: new Headers(), body: null, text: async () => 'x'.repeat(50)
        });

        const { status } = await fetchSample({ url: 'https://api.example.com' }, { fetch: fake, maxBytes: 10 });
        expect(status).toBe(502);
    });
});


describe('the source file beside a report', () => {
    const putSource = (id, source) => fetch(`${base}/__reports/${id}/source`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(source)
    });

    it('is 404 until the data has been loaded from an API', async () => {
        expect((await fetch(`${base}/__reports/invoice/source`)).status).toBe(404);
    });

    it('writes <id>.source.json and reads it back', async () => {
        const source = { url: 'https://api.example.com/x', root: 'data', mapping: [] };
        await putSource('invoice', source);

        expect(JSON.parse(await readFile(join(dir, 'invoice.source.json'), 'utf8'))).toEqual(source);
        expect(await fetch(`${base}/__reports/invoice/source`).then(r => r.json())).toEqual(source);
    });

    it('never writes headers to disk, whatever it is sent', async () => {
        await putSource('invoice', {
            url: 'https://api.example.com/x',
            root: '',
            mapping: [],
            headers: { Authorization: 'Bearer secret' },
            token: 'secret'
        });

        const written = await readFile(join(dir, 'invoice.source.json'), 'utf8');

        expect(written).not.toContain('secret');
        expect(Object.keys(JSON.parse(written)).sort()).toEqual(['mapping', 'root', 'url']);
    });

    it('is not listed as a report', async () => {
        await fetch(`${base}/__reports/invoice`, {
            method: 'PUT', body: JSON.stringify({ version: 1, name: 'Invoice', bands: [] })
        });
        await putSource('invoice', { url: 'https://api.example.com/x' });

        const { reports } = await fetch(`${base}/__reports`).then(r => r.json());
        expect(reports.map(r => r.id)).toEqual(['invoice']);
    });

    it('goes when the report goes', async () => {
        await fetch(`${base}/__reports/invoice`, {
            method: 'PUT', body: JSON.stringify({ version: 1, name: 'Invoice', bands: [] })
        });
        await putSource('invoice', { url: 'https://api.example.com/x' });

        await fetch(`${base}/__reports/invoice`, { method: 'DELETE' });

        await expect(readFile(join(dir, 'invoice.source.json'), 'utf8')).rejects.toThrow();
    });

    it('cannot be deleted on its own', async () => {
        await putSource('invoice', { url: 'https://api.example.com/x' });
        expect((await fetch(`${base}/__reports/invoice/source`, { method: 'DELETE' })).status).toBe(405);
    });
});
