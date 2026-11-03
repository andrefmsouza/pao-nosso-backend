/** An error that is safe to show to API clients. Rendered as RFC 9457 problem details. */
export class AppError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly details?: unknown,
    ) {
        super(message);
        this.name = 'AppError';
    }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
    new AppError(400, code, message, details);

export const unauthorized = (message = 'Missing or invalid credentials.') => new AppError(401, 'unauthorized', message);

export const forbidden = (message = 'You do not have permission to do this.') =>
    new AppError(403, 'forbidden', message);

export const notFound = (resource: string) => new AppError(404, 'not_found', `${resource} not found.`);

export const conflict = (code: string, message: string) => new AppError(409, code, message);

export const unprocessable = (code: string, message: string, details?: unknown) =>
    new AppError(422, code, message, details);
