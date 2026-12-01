/**
 * My HR (Fitri, 1 Dec 2026): small helpers shared by the staff member's own HR tabs (My details) and the Staff payroll
 * run screen. No API calls here: the office works out which screens make which calls from the imports.
 */
import type { StaffClockFlag } from '@prima/core';

/** RM1,234.50 */
export const rm = (n: number) => `RM${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "November 2026" from 2026-11. */
export const monthLabel = (p: string) =>
  new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-MY', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** 7 h 30 min */
export function hoursLabel(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** The staff clock's flags in plain words (as on the Clock screen). */
export const CLOCK_FLAG: Record<StaffClockFlag, string> = {
  NO_GPS: 'No location',
  AWAY_FROM_BASE: 'Away from base',
  FACE_NOT_MATCHED: 'Face not matched',
  NO_LIVENESS: 'Photo of a photo?',
  PHOTO_ONLY: 'Photo, no face match',
  PHONE_TIME_OFF: 'Phone time off',
  NO_SIGN_OUT: 'Did not sign out',
  LEFT_BEFORE_SIGN_OUT: 'Left the office before signing out',
  FACE_PENDING: 'Face check not done',
  OUT_OF_AREA: 'Outside the area',
  ROUGH_GPS: 'Location only approximate',
  NO_PLACE_CODE: 'No office code typed',
  PLACE_CODE_WRONG: 'Office code wrong',
  GPS_TOO_EXACT: 'Location looks set by an app',
};

/** Saves a CSV file on this device. Nothing leaves the phone or laptop. */
export function saveCsv(filename: string, rows: (string | number)[][]) {
  const cell = (c: string | number) => (typeof c === 'number' ? String(c) : /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  const body = `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
  const url = URL.createObjectURL(new Blob(['﻿', body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
