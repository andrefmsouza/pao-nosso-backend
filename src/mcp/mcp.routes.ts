import { InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router, type RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import {
    apiKeyFrom,
    authenticateCompanyApiKey,
    bearerToken,
    type CompanyApiKeyActor,
    type CompanyOAuthActor,
} from '../middleware/auth.js';
import { createMcpServer } from './mcp.server.js';
import { authenticateOAuthToken, mcpResourceUrl } from './oauth/oauth.provider.js';

/**
 * Remote MCP server (Streamable HTTP, stateless). Agents authenticate in one of two ways:
 * - OAuth 2.1 (the MCP authorization spec): the person approves the agent in the browser;
 * - a company API key, for headless agents and scripts.
 */
export const mcpRouter = Router();

/**
 * 401 answers point to the protected resource metadata (RFC 9728), which is how MCP clients
 * discover the authorization server and start the OAuth flow on their own.
 */
const authenticateAgent: RequestHandler = async (req, res, next) => {
    const challenge = () => {
        res.set(
            'www-authenticate',
            `Bearer resource_metadata="${getOAuthProtectedResourceMetadataUrl(mcpResourceUrl())}"`,
        );
        return new AppError(401, 'unauthorized', 'Connect through OAuth or send a company API key.');
    };

    let actor: CompanyApiKeyActor | CompanyOAuthActor;
    const apiKey = apiKeyFrom(req, 'cpk');
    const token = bearerToken(req);
    try {
        if (apiKey) actor = await authenticateCompanyApiKey(apiKey);
        else if (token?.startsWith('mat_')) actor = (await authenticateOAuthToken(token)).actor;
        else throw challenge();
    } catch (error) {
        const rejected = error instanceof AppError ? error.status === 401 : error instanceof InvalidTokenError;
        throw rejected ? challenge() : error;
    }
    res.locals.company = actor;
    next();
};

mcpRouter.post('/', authenticateAgent, async (req, res) => {
    const actor = res.locals.company as CompanyApiKeyActor | CompanyOAuthActor;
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
