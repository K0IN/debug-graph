import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import { createServer, request, IncomingMessage } from 'node:http';
import { join } from 'node:path';

const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
};

function listTools(id: number): string {
    return JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list' });
}

async function assertToolsResponse(response: Response, id: number): Promise<void> {
    assert.equal(response.status, 200);
    const body = (await response.json()) as { id?: number; result?: { tools: { name: string }[] } };
    assert.equal(body.id, id);
    assert.ok(body.result?.tools.some((tool) => tool.name === 'get_active_session'));
}

suite('MCP HTTP server', function () {
    this.timeout(5000);

    test('handles a second request while the first request is still open', async () => {
        const { handleStreamableHttp } = require(join(__dirname, '../../../dist/mcp-server.js')) as {
            handleStreamableHttp: (server: ReturnType<typeof createServer>, version: string) => void;
        };
        const server = createServer();
        handleStreamableHttp(server, 'test');
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        try {
            const address = server.address();
            assert.ok(address && typeof address !== 'string');
            const url = `http://127.0.0.1:${address.port}/mcp`;
            const receivedFirstRequest = once(server, 'request');
            const first = request(url, {
                method: 'POST',
                headers: { ...headers, 'Transfer-Encoding': 'chunked' },
                signal: AbortSignal.timeout(3000),
            });
            const firstResponse = once(first, 'response').then(([message]) => {
                const response: IncomingMessage = message;
                return assertToolsResponse(new Response(response, { status: response.statusCode }), 1);
            });
            // Handle an early request failure while the second request runs.
            void firstResponse.catch(() => undefined);
            first.flushHeaders();

            await receivedFirstRequest;
            const second = await fetch(url, {
                method: 'POST',
                headers,
                body: listTools(2),
                signal: AbortSignal.timeout(3000),
            });
            await assertToolsResponse(second, 2);

            first.end(listTools(1));
            await firstResponse;
        } finally {
            server.close();
            server.closeAllConnections();
        }
    });
});
