import { getPushStatus, removeDeviceToken, saveDeviceToken, sendPush } from './push.service.js';
import { listNotifications, markAllRead, markRead } from './notifications.service.js';

async function getNotifications(req, res, next) {
  try {
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const unreadOnly = req.query.unread === 'true';
    return res.json(await listNotifications(req.user.id, { unreadOnly, limit }));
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
