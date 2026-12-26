import Job from '../../models/Job.js';
import { CLOSED_STATUSES } from '../../utils/technicianPrivacy.js';
import { getPushStatus, removeDeviceToken, saveDeviceToken, sendPush } from './push.service.js';
import { listNotifications, markAllRead, markRead } from './notifications.service.js';

async function getNotifications(req, res, next) {
  try {
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const unreadOnly = req.query.unread === 'true';
    const result = await listNotifications(req.user.id, { unreadOnly, limit });
    /* A technician's alerts about finished jobs keep the vehicle, not the customer. */
    if (req.user.role === 'technician' && result.data.length) {
      const refs = [...new Set(result.data.map((n) => n.meta?.reference).filter(Boolean))];
      const closed = new Map((await Job.find({ reference: { $in: refs }, status: { $in: CLOSED_STATUSES } }).select('reference vehicle')).map((job) => [job.reference, job.vehicle?.registration ?? '']));
      result.data = result.data.map((n) => (closed.has(n.meta?.reference) ? { ...n, title: `Job ${n.meta.reference}`, body: closed.get(n.meta.reference) } : n));
    }
    return res.json(result);
  } catch (error) { next(error); }
}

async function readNotification(req, res, next) {
  try {
    const notification = await markRead(req.user.id, req.params.id);
    return res.json({ data: { notification } });
  } catch (error) { next(error); }
}

async function readAllNotifications(req, res, next) {
  try {
    return res.json({ data: await markAllRead(req.user.id) });
  } catch (error) { next(error); }
}

async function registerDevice(req, res, next) {
  try {
    const token = String(req.body?.token ?? '').trim();
    if (!token) return res.status(400).json({ error: { message: 'A device token is required.' } });
    return res.json({ data: await saveDeviceToken(req.user.id, token) });
  } catch (error) { next(error); }
}

async function unregisterDevice(req, res, next) {
  try {
    return res.json({ data: await removeDeviceToken(String(req.body?.token ?? '').trim()) });
  } catch (error) { next(error); }
}

async function pushStatus(req, res, next) {
  try { return res.json({ data: await getPushStatus(req.user.id) }); } catch (error) { next(error); }
}

async function pushTest(req, res, next) {
  try {
    const result = await sendPush(req.user.id, { title: 'TrackMaster test alert', body: 'If you can read this, phone alerts work.', link: '/' });
    return res.json({ data: result });
  } catch (error) { next(error); }
}

export {
  pushStatus,
  pushTest, registerDevice, unregisterDevice, getNotifications, readNotification, readAllNotifications };
