import { Products } from '../models/Products';
import { handleController } from '../utils/handleController';

export default class ProductsController {
    static async create(data: any) {
        return handleController(async () => {
            // bakeryId vem da autenticação, não da URL (segurança)
            const bakeryId = data.bakeryData?.id;
            const result = await Products.create({ ...data, bakeryId });
            return { status: 201, json: { status: true, data: result } };
        });
    }

    static async list(data: any) {
        return handleController(async () => {
            const result = await Products.list(data);
            return {
                status: 200,
                json: { status: true, data: result.data, page: result.page, totalPages: result.totalPages, total: result.total },
            };
        });
    }

    static async read(data: any) {
        return handleController(async () => {
            const result = await Products.read(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }

    static async update(data: any) {
        return handleController(async () => {
            const bakeryId = data.bakeryData?.id;
            await Products.update({ ...data, bakeryId });
            return { status: 200, json: { status: true } };
        });
    }

    static async remove(data: any) {
        return handleController(async () => {
            const bakeryId = data.bakeryData?.id;
            await Products.delete({ ...data, bakeryId });
            return { status: 200, json: { status: true } };
        });
    }

    static async compare(data: any) {
        return handleController(async () => {
            const result = await Products.compare({ productName: data.name });
            return { status: 200, json: { status: true, data: result } };
        });
    }
}
