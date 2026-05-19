import { NextFunction, Request, Response } from 'express';

export default class ExpressAdapter {
    static create(fn: any) {
        return async function (req: Request, res: Response, next: NextFunction) {
            try {
                const obj = await fn({
                    ...req.params,
                    ...req.query,
                    ...req.body,
                    ...res.locals,
                    ...req.headers,
                    nextFunction: next,
                });
                res.status(obj.status).json(obj.json);
            } catch (error) {
                next(error);
            }
        };
    }
}
