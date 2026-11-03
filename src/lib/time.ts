import { z } from 'zod';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
        formatters.set(timeZone, formatter);
    }
    return formatter;
}

function wallClock(date: Date, timeZone: string) {
    const parts = formatterFor(timeZone).formatToParts(date);
    const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
    return {
        year: read('year'),
        month: read('month'),
        day: read('day'),
        hour: read('hour'),
        minute: read('minute'),
        second: read('second'),
    };
}

/** Offset between UTC and the time zone at a given instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
    const local = wallClock(new Date(instant), timeZone);
    const asUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    return asUtc - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of `hour`:00 on `isoDate` (YYYY-MM-DD) in `timeZone`. */
export function zonedTimeToUtc(isoDate: string, hour: number, timeZone: string): Date {
    const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
    const asUtc = Date.UTC(year, month - 1, day, hour);
    // Two passes, so the result is right even when the offset changes on that day (DST)
    const firstGuess = asUtc - offsetAt(asUtc, timeZone);
    return new Date(asUtc - offsetAt(firstGuess, timeZone));
}

/** Calendar date (YYYY-MM-DD) of an instant in `timeZone`. */
export function dateInZone(timeZone: string, instant: Date = new Date()): string {
    const { year, month, day } = wallClock(instant, timeZone);
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(isoDate: string, days: number): string {
    const date = new Date(`${isoDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

/** Value for a Postgres DATE column (Prisma maps it to midnight UTC). */
export const toDateColumn = (isoDate: string): Date => new Date(`${isoDate}T00:00:00.000Z`);

export const fromDateColumn = (date: Date): string => date.toISOString().slice(0, 10);

export const isoDateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the YYYY-MM-DD format.')
    .refine((value) => {
        const date = toDateColumn(value);
        return !Number.isNaN(date.getTime()) && fromDateColumn(date) === value;
    }, 'Not a valid calendar date.');
