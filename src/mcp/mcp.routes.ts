import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router, type RequestHandler } from 'express';
import { forbidden } from '../lib/errors.js';
import { companyActor, requireCompanyApiKey } from '../middleware/auth.js';
import { createMcpServer } from './mcp.server.js';

/** Remote MCP server (Streamable HTTP, stateless). Agents authenticate with a company API key. */
export const mcpRouter = Router();

mcpRouter.post('/', requireCompanyApiKey, async (req, res) => {
    const actor = companyActor(res);
    if (actor.kind !== 'api-key') throw forbidden();

    const server = createMcpServer(actor);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
        void transport.close();
        void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
});

const methodNotAllowed: RequestHandler = (_req, res) => {
    res.status(405)
        .set('allow', 'POST')
        .json({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'This MCP server is stateless. Use POST.' },
            id: null,
        });
};

mcpRouter.get('/', methodNotAllowed);
mcpRouter.delete('/', methodNotAllowed);
