import JWT from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET_KEY || 'test-jwt-secret-key';

export const TEST_COMPANY_USER = {
    id:        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    email:     'admin@empresa.com',
    role:      'member',
    companyId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
};

export const TEST_ADMIN_USER = {
    id:        'cccccccc-cccc-cccc-cccc-cccccccccccc',
    email:     'admin@empresa.com',
    role:      'admin',
    companyId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
};

export function generateToken(
    payload: { id: string; email: string; role: string; companyId: string },
    expiresIn: string | number = '1h'
) {
    return JWT.sign(payload, JWT_SECRET, { expiresIn });
}

export const userToken  = () => generateToken(TEST_COMPANY_USER);
export const adminToken = () => generateToken(TEST_ADMIN_USER);
export const expiredToken = () => generateToken(TEST_COMPANY_USER, '-1s');
