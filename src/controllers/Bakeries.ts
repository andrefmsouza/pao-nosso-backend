import { Bakeries } from '../models/Bakeries';
import { handleController } from '../utils/handleController';

export default class BakeriesController {
    static async register(data: any) {
        return handleController(async () => {
            const result = await Bakeries.register(data);
            return { status: 201, json: { status: true, data: result } };
        });
    }

    static async list(data: any) {
        return handleController(async () => {
            const result = await Bakeries.list(data);
            return {
                status: 200,
                json: { status: true, data: result.data, page: result.page, totalPages: result.totalPages, total: result.total },
            };
        });
    }

    static async read(data: any) {
        return handleController(async () => {
            const result = await Bakeries.read(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }

    static async update(data: any) {
        return handleController(async () => {
            // Garante que a padaria só atualiza o próprio cadastro
            const id = data.bakeryData?.id ?? data.id;
            await Bakeries.update({ id, bakeryData: data });
            return { status: 200, json: { status: true } };
        });
    }

    static async remove(data: any) {
        return handleController(async () => {
            await Bakeries.delete(data);
            return { status: 200, json: { status: true } };
        });
    }
}
