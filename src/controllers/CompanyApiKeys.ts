import { CompanyApiKeys } from '../models/CompanyApiKeys';
import { handleController } from '../utils/handleController';

export default class CompanyApiKeysController {
    static async create(data: any) {
        return handleController(async () => {
            const result = await CompanyApiKeys.create(data);
            return { status: 201, json: { status: true, data: result } };
        });
    }

    static async list(data: any) {
        return handleController(async () => {
            const result = await CompanyApiKeys.list(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }

    static async revoke(data: any) {
        return handleController(async () => {
            await CompanyApiKeys.revoke(data);
            return { status: 200, json: { status: true } };
        });
    }
}
