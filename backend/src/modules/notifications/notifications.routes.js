import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { pushStatus, pushTest, registerDevice, unregisterDevice, getNotifications, readAllNotifications, readNotification } from './notifications.controller.js';

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);
notificationsRouter.get('/', getNotifications);
notificationsRouter.post('/read-all', readAllNotifications);
notificationsRouter.patch('/:id/read', readNotification);
notificationsRouter.get('/push-status', pushStatus);
notificationsRouter.post('/push-test', pushTest);
notificationsRouter.post('/device', registerDevice);
notificationsRouter.delete('/device', unregisterDevice);
