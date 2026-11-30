/**
 * Search key for names: no accents, lower case, single spaces.
 * "Pão  de Queijo" and "pao de queijo" both become "pao de queijo".
 * Stored next to the name and used for every catalog search, so people (and agents) can type without accents.
 */
export function searchKey(value: string): string {
    return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
