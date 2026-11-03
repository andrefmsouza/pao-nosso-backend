import { execSync } from 'node:child_process';

export const testDatabaseUrl = () =>
    process.env.TEST_DATABASE_URL ?? 'postgresql://pao_nosso:pao_nosso@localhost:5432/pao_nosso_test';

/** Applies pending migrations to the test database once per run. Each test then truncates the tables. */
export default function setup() {
    const url = testDatabaseUrl();
    if (!new URL(url).pathname.endsWith('_test')) {
        throw new Error(`Refusing to run tests against "${url}": the database name must end with _test.`);
    }
    execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
}
