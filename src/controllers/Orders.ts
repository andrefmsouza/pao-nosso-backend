import { Orders } from '../models/Orders';
import { handleController } from '../utils/handleController';

export default class OrdersController {
    static async place(data: any) {
        return handleController(async () => {
            const result = await Orders.place(data);
            return { status: 201, json: { status: true, data: result } };
        });
    }

    static async list(data: any) {
        return handleController(async () => {
            const result = await Orders.list(data);
            return {
                status: 200,
                json: { status: true, data: result.data, page: result.page, totalPages: result.totalPages, total: result.total },
            };
        });
    }

    static async read(data: any) {
        return handleController(async () => {
            const result = await Orders.read(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }

    static async cancel(data: any) {
        return handleController(async () => {
            await Orders.cancel(data);
            return { status: 200, json: { status: true } };
        });
    }

    static async getToday(data: any) {
        return handleController(async () => {
            const result = await Orders.getToday(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }
}
