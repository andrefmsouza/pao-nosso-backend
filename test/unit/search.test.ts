import { describe, expect, it } from 'vitest';
import { searchKey } from '../../src/lib/search.js';

describe('searchKey', () => {
    it('drops accents and case so people can type without them', () => {
        expect(searchKey('Pão de Queijo')).toBe('pao de queijo');
        expect(searchKey('CAFÉ com LEITE')).toBe('cafe com leite');
        expect(searchKey('Açaí  na   tigela ')).toBe('acai na tigela');
    });

    it('matches what a person types without accents', () => {
        expect(searchKey('Pão Francês').includes(searchKey('pao frances'))).toBe(true);
    });
});
