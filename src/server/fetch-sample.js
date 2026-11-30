/**
 * fetch-sample.js fetches an API's response on the designer's behalf.
 *
 * The designer can load its preview data from an API, and a page on localhost
 * asking some other site for JSON is exactly what CORS exists to stop: most
 * APIs answer curl and refuse the browser. CORS is a browser rule, so Node is
 * not bound by it - the dev server makes the request and passes the answer
 * back, and the designer gets the same response the host application will.
 *
 * A server that fetches any URL it is handed is a tool for whoever can reach
 * it, so it is kept narrow:
 *
 * - http and https only. No file:, no data:, nothing that reads the local
 *   machine through the back door.
 * - A timeout and a size cap, both applied to the body as well as the headers,
 *   so a slow or enormous answer cannot hold the dev server open.
 * - Only the headers the designer sent are forwarded. Nothing of the incoming
 *   request - its cookies, its origin - goes on to the API.
 * - JSON requests from the designer's own page only. A plain cross-site form
 *   post is a "simple" request the browser sends without asking; insisting on
 *   `application/json` makes any other site's page ask first, and the server
 *   never says yes. The Origin check refuses the ones that try anyway.
 *
 * The server is bound to the loopback address unless somebody asks otherwise
 * (see serve.js), which is the larger part of the safety; these are the part
 * that still holds when they do.
 */

/** the route, under the report prefix; `_` cannot start a report id, so no report can collide with it */
export const FETCH_SAMPLE_ROUTE = '_fetch-sample';

/** a sample is a page of JSON; an API that takes longer than this is not answering */
export const FETCH_TIMEOUT_MS = 15_000;

/** generous for a sample, small enough that a mistaken URL cannot fill memory */
export const FETCH_MAX_BYTES = 5 * 1024 * 1024;

/** the request from the designer: a URL and a few headers, nowhere near this */
export const REQUEST_MAX_BYTES = 64 * 1024;

/** RFC 9110's token: what a header name may be made of */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;


/**
 * Fetches a URL and reads its body as text, within the limits.
 *
 * Returns rather than throws, as `{ status, body }` for the route to send: the
 * status is the proxy's own (502 when the API could not be reached, 504 when it
 * took too long), and the API's status travels inside the body, so the designer
 * can tell "the server could not get there" from "the API said 401".
 *
 * @param {object} request
 * @param {string} request.url
 * @param {object} [request.headers] name to value
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] injectable, so the specs need no network
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxBytes]
 * @returns {Promise<{status: number, body: object}>}
 */
export async function fetchSample({ url, headers } = {}, {
    fetch: doFetch = globalThis.fetch,
    timeoutMs = FETCH_TIMEOUT_MS,
    maxBytes = FETCH_MAX_BYTES
} = {}) {
    let target;

    try {
        target = new URL(String(url ?? ''));
    } catch {
        return refuse(400, `"${url ?? ''}" is not a full URL - it needs to start with https:// or http://`);
    }

    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        return refuse(400, `only http:// and https:// addresses can be fetched, not ${target.protocol}//`);
    }

    const sent = checkHeaders(headers);
    if (sent.error) return refuse(400, sent.error);

    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, timeoutMs);

    const seconds = `${Math.round(timeoutMs / 100) / 10} seconds`;

    try {
        let response;

        try {
            response = await doFetch(target.href, {
                method: 'GET',
                headers: { Accept: 'application/json', ...sent.headers },
                signal: controller.signal,
                redirect: 'follow'
            });
        } catch (error) {
            if (timedOut) return refuse(504, `${target.host} did not answer within ${seconds}`);

            return refuse(502, `could not reach ${target.host}: ${reason(error)}`);
        }

        /** a declared length over the cap is refused before a byte is read */
        const declared = Number(response.headers?.get?.('content-length'));

        if (Number.isFinite(declared) && declared > maxBytes) {
            controller.abort();
            return refuse(502, tooLarge(target.host, maxBytes));
        }

        let text;

        try {
            text = await readCapped(response, maxBytes, controller);
        } catch (error) {
            if (error?.tooLarge) return refuse(502, tooLarge(target.host, maxBytes));
            if (timedOut) return refuse(504, `${target.host} did not finish answering within ${seconds}`);

            return refuse(502, `the answer from ${target.host} broke off: ${reason(error)}`);
        }

        return {
            status: 200,
            body: {
                status: response.status,
                statusText: response.statusText ?? '',
                contentType: response.headers?.get?.('content-type') ?? '',
                body: text
            }
        };
    } finally {
        clearTimeout(timer);
    }
}


/**
 * The body as text, stopping the moment it passes the cap.
 *
 * Read chunk by chunk rather than with response.text(): a server that sends no
 * Content-Length, or lies in it, would otherwise be read whole into memory
 * before anything here could count it.
 */
async function readCapped(response, maxBytes, controller) {
    const decoder = new TextDecoder();

    if (!response.body || typeof response.body[Symbol.asyncIterator] !== 'function') {
        const text = await response.text();

        if (Buffer.byteLength(text) > maxBytes) throw Object.assign(new Error('too large'), { tooLarge: true });
        return text;
    }

    let size = 0;
    let text = '';

    for await (const chunk of response.body) {
        size += chunk.byteLength;

        if (size > maxBytes) {
            controller.abort();
            throw Object.assign(new Error('too large'), { tooLarge: true });
        }

        text += decoder.decode(chunk, { stream: true });
    }

    return text + decoder.decode();
}


/**
 * The headers to forward, or the reason they cannot be.
 *
 * Checked here rather than left to fetch, whose own complaint about a bad
 * header name is a TypeError that says nothing about which header it was.
 */
function checkHeaders(headers) {
    if (headers == null) return { headers: {} };

    if (typeof headers !== 'object' || Array.isArray(headers)) {
        return { error: 'headers must be an object of header names to values' };
    }

    const out = {};

    for (const [name, value] of Object.entries(headers)) {
        if (!HEADER_NAME.test(name)) {
            return { error: `"${name}" is not a usable header name` };
        }

        const text = String(value ?? '');

        if (/[\r\n\0]/.test(text)) {
            return { error: `the value of the "${name}" header has a line break in it` };
        }

        out[name] = text;
    }

    return { headers: out };
}


/**
 * Whether a request may use the proxy: JSON, from the page this server serves.
 *
 * @param {import('node:http').IncomingMessage} req
 * @returns {{status: number, error: string}|null} null when it may
 */
export function refuseRequest(req) {
    const type = String(req.headers?.['content-type'] ?? '');

    if (!/^application\/json\b/i.test(type)) {
        return { status: 415, error: 'send the request as application/json' };
    }

    const origin = req.headers?.origin;

    if (origin && origin !== 'null') {
        let host = null;

        try {
            host = new URL(origin).host;
        } catch { /* an origin that is not a URL is not this page's */ }

        if (host !== req.headers?.host) {
            return { status: 403, error: 'only the designer served from here may fetch through it' };
        }
    }

    return null;
}


function refuse(status, error) {
    return { status, body: { error } };
}


function tooLarge(host, maxBytes) {
    return `the answer from ${host} is larger than ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB - ` +
        `too big for sample data; ask the API for fewer rows`;
}


/** the useful part of a fetch failure, which Node hides one level down */
function reason(error) {
    return String(error?.cause?.code ?? error?.cause?.message ?? error?.message ?? error);
}
