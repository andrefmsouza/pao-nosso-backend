import { Companies } from '../models/Companies';
import { handleController } from '../utils/handleController';

export default class CompaniesController {
    static async register(data: any) {
        return handleController(async () => {
            const result = await Companies.register(data);
            return { status: 201, json: { status: true, data: result } };
        });
    }

    static async login(data: any) {
        return handleController(async () => {
            const result = await Companies.login(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }

    static async me(data: any) {
        return handleController(async () => {
            const result = await Companies.me(data);
            return { status: 200, json: { status: true, data: result } };
        });
    }
}
