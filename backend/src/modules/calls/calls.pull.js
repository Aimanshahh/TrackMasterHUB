import { env } from '../../config/env.js';
import CallLog from '../../models/CallLog.js';
import { recordCall } from './calls.service.js';

const PAGE = 2000;
const EVERY_MS = 5 * 60 * 1000;

/**
 * Fetches the call results the L8 server has saved and stores the new ones. Calls already held are skipped by their call id,
 * so asking again from a little earlier is harmless. Returns how many new calls were stored.
 */
export async function pullCalls() {
  if (!env.robocallFeedUrl || !env.robocallFeedToken) return { stored: 0, skipped: 'not configured' };

  // Start a little before the newest call we hold, so nothing that arrived late is missed.
  const newest = await CallLog.findOne({ 'raw.l8': true }).sort({ calledAt: -1 }).select('calledAt').lean();
  let after = newest ? new Date(newest.calledAt.getTime() - 15 * 60 * 1000).toISOString() : '';
  let stored = 0;

  for (let round = 0; round < 50; round += 1) {
    const url = new URL(env.robocallFeedUrl);
    url.searchParams.set('limit', String(PAGE));
    if (after) url.searchParams.set('after', after);
    const response = await fetch(url, { headers: { 'X-Feed-Token': env.robocallFeedToken }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Call feed answered ${response.status}`);
    const { items = [] } = await response.json();

    for (const item of items) {
      const result = await recordCall({ ...item, l8: true });
      if (result.stored) stored += 1;
    }
    if (items.length < PAGE) break;
    const last = items[items.length - 1].received_at_iso;
    if (!last || last === after) break;
    after = last;
  }
  return { stored };
}

export function startCallPull() {
  if (process.env.NODE_ENV === 'test' || !env.robocallFeedUrl || !env.robocallFeedToken) return;
  const run = () => pullCalls().then((r) => { if (r.stored) console.log(`Robocall: ${r.stored} new call(s) fetched.`); }).catch((error) => console.warn('Robocall fetch failed:', error.message));
  setTimeout(run, 30 * 1000);
  setInterval(run, EVERY_MS).unref?.();
}
