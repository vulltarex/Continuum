import { useEffect, useState } from 'react';

const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const money = (cents: number | null | undefined) => cents == null ? '—' : eur.format(cents / 100);
export const tonnes = (value: number) => `${value.toLocaleString('en-IE')} t`;
export const words = (value: string) => {
  const text = value.toLowerCase().replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
export const time = (value: string) => new Date(value).toLocaleTimeString('en-GB', { hour12: false });
export function ttl(expiresAt: string | null | undefined, now: number): string {
  const end = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(end)) return 'Unavailable';
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  return seconds === 0 ? 'EXPIRED' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
