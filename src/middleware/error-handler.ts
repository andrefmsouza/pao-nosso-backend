import { Prisma } from '@prisma/client';
import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import { STATUS_CODES } from 'node:http';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

/** Errors follow RFC 9457 (problem details), plus a stable `code` clients can branch on. */
function sendProblem(res: Response, status: number, code: string, detail: string, extra: object = {}) {
    res.status(status)
        .type('application/problem+json')
        .json({ type: 'about:blank', title: STATUS_CODES[status], status, code, detail, ...extra });
}

export const notFoundHandler: RequestHandler = (req, res) => {
    sendProblem(res, 404, 'route_not_found', `There is no ${req.method} ${req.path} route.`);
};

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
    if (error instanceof AppError) {
        // Routes may set a more specific challenge (the MCP endpoint points to its OAuth metadata)
        if (error.status === 401 && !res.get('www-authenticate'))
            res.set('www-authenticate', 'Bearer realm="pao-nosso"');
        return sendProblem(
            res,
            error.status,
            error.code,
            error.message,
            error.details ? { errors: error.details } : {},
        );
    }
    if (error instanceof ZodError) {
        const errors = error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            message: issue.message,
        }));
        return sendProblem(res, 400, 'validation_error', 'The request has invalid fields.', { errors });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return sendProblem(res, 409, 'already_exists', 'A record with the same unique value already exists.');
    }
    // Errors from express.json(), such as malformed JSON or a body that is too large
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
        const type = (error as { type?: unknown }).type;
        return sendProblem(
            res,
            status,
            typeof type === 'string' ? type : 'bad_request',
            STATUS_CODES[status] ?? 'Bad request',
        );
    }

    req.log.error({ err: error }, 'Unhandled error');
    // The request id lets support find the log line; the error itself stays internal
    return sendProblem(res, 500, 'internal_error', 'Something went wrong on our side.', { requestId: req.id });
};
