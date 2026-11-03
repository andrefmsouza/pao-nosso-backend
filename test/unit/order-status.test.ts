import { describe, expect, it } from 'vitest';
import { statusFromDeliveries } from '../../src/modules/orders/order-status.js';

describe('statusFromDeliveries', () => {
    it('waits while any delivery is in flight', () => {
        expect(statusFromDeliveries(['delivered', 'pending'])).toBeNull();
        expect(statusFromDeliveries(['processing'])).toBeNull();
    });

    it('is confirmed, partial or failed once every delivery finished', () => {
        expect(statusFromDeliveries(['delivered', 'delivered'])).toBe('confirmed');
        expect(statusFromDeliveries(['delivered', 'failed'])).toBe('partial');
        expect(statusFromDeliveries(['failed', 'failed'])).toBe('failed');
    });

    it('ignores cancelled deliveries', () => {
        expect(statusFromDeliveries(['cancelled', 'delivered'])).toBe('confirmed');
        expect(statusFromDeliveries(['cancelled'])).toBeNull();
    });
});
