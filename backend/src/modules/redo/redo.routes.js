import { Router } from 'express';

import { requireAuth, requireRole } from '../../middleware/auth.js';
import {
  addRedoPhoto, cancelRedo, customerRedoPhotos, customerRedoReports, listRedoRequests, pushComplaintForRedo, readPhotoFile,
  redoRequestDetail, removeRedoPhoto, reviewRedo, saveRedoDraft, scheduleRedo, startRedo, submitRedoReport, technicianRedoDetail,
} from './redo.service.js';

/**
 * Complaint REDO workflow. Operations (and admin) manage requests, technicians work only their own jobs,
 * and managers can read reports and photos for the customer profile.
 */
export const redoRouter = Router();
redoRouter.use(requireAuth);

const wrap = (handler, status = 200) => async (req, res, next) => {
  try { return res.status(status).json({ data: await handler(req) }); } catch (error) { next(error); }
};

const desk = requireRole('admin', 'operations');
const readers = requireRole('admin', 'operations', 'manager');
const tech = requireRole('technician');

/* Operations */
redoRouter.post('/complaints/:id/push', desk, wrap((req) => pushComplaintForRedo(req.params.id, req.body ?? {}, req.user), 201));
redoRouter.get('/requests', desk, async (req, res, next) => { try { return res.json(await listRedoRequests(req.query)); } catch (error) { next(error); } });
redoRouter.get('/requests/:id', desk, wrap((req) => redoRequestDetail(req.params.id)));
redoRouter.post('/requests/:id/schedule', desk, wrap((req) => scheduleRedo(req.params.id, req.body ?? {}, req.user)));
redoRouter.post('/requests/:id/cancel', desk, wrap((req) => cancelRedo(req.params.id, req.body ?? {}, req.user)));
redoRouter.post('/requests/:id/review', desk, wrap((req) => reviewRedo(req.params.id, req.body ?? {}, req.user)));

/* Customer profile */
redoRouter.get('/customers/:customerId/reports', readers, wrap((req) => customerRedoReports(req.params.customerId)));
redoRouter.get('/customers/:customerId/photos', readers, wrap((req) => customerRedoPhotos(req.params.customerId)));

/* Technician */
redoRouter.get('/mine/:id', tech, wrap((req) => technicianRedoDetail(req.user, req.params.id)));
redoRouter.post('/mine/:id/start', tech, wrap((req) => startRedo(req.user, req.params.id)));
redoRouter.patch('/mine/:id/draft', tech, wrap((req) => saveRedoDraft(req.user, req.params.id, req.body ?? {})));
redoRouter.post('/mine/:id/photos', tech, wrap((req) => addRedoPhoto(req.user, req.params.id, req.body ?? {}), 201));
redoRouter.delete('/mine/:id/photos/:photoId', tech, wrap((req) => removeRedoPhoto(req.user, req.params.id, req.params.photoId)));
redoRouter.post('/mine/:id/submit', tech, wrap((req) => submitRedoReport(req.user, req.params.id, req.body ?? {}), 201));

/* The picture itself (staff roles; a technician only sees photos from their own jobs). */
redoRouter.get('/photos/:photoId', requireRole('admin', 'operations', 'manager', 'technician'), async (req, res, next) => {
  try {
    const file = await readPhotoFile(req.user, req.params.photoId);
    res.set('Content-Type', file.mimeType);
    res.set('Cache-Control', 'private, max-age=86400');
    return res.send(file.buffer);
  } catch (error) { next(error); }
});
