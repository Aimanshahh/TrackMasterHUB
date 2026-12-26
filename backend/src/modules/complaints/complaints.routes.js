import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { getVehicles, postResolveComplaint, getComplaintMessages, postMessageManual, postMessageRetry, getComplaints, patchComplaint, postComplaint } from './complaints.controller.js';

export const complaintsRouter = Router();

complaintsRouter.use(requireAuth);
complaintsRouter.get('/vehicles', requireRole('admin', 'operations', 'manager', 'salesperson'), getVehicles);
complaintsRouter.get('/', requireRole('admin', 'operations', 'manager', 'salesperson'), getComplaints);
complaintsRouter.post('/', requireRole('admin', 'operations', 'manager', 'salesperson'), postComplaint);
complaintsRouter.patch('/:id', requireRole('admin', 'operations'), patchComplaint);
complaintsRouter.post('/:id/resolve', requireRole('admin', 'operations'), postResolveComplaint);
complaintsRouter.get('/:id/messages', requireRole('admin', 'operations', 'manager', 'salesperson'), getComplaintMessages);
complaintsRouter.post('/messages/:messageId/retry', requireRole('admin', 'operations'), postMessageRetry);
complaintsRouter.post('/messages/:messageId/manual', requireRole('admin', 'operations'), postMessageManual);
