import { Router } from 'express';
import { technicianPrivacy } from '../../utils/technicianPrivacy.js';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import {
  earnings,
  installationList,
  redoConfirm,
  removalConfirm,
  removalList,
  engineKill,
  engineKillUnsupported,
  batteryLow,
  portalCheck,
  job,
  jobs,
  recordTest,
  selectDevice,
  stock,
  submit,
  summary,
  selfOptions,
  selfCustomers,
  selfCreate,
  selfVehicles,
  selfMine,
} from './technician.controller.js';

/**
 * The technician portal. Every route is scoped to the technician record linked
 * to the signed-in login; no endpoint accepts a technician id from the client.
 */
export const technicianRouter = Router();

technicianRouter.use(requireAuth, requireRole('technician'));
technicianRouter.use(technicianPrivacy);

technicianRouter.get('/summary', summary);
technicianRouter.get('/jobs', jobs);
technicianRouter.get('/jobs/:id', job);
technicianRouter.post('/jobs/:id/stock', selectDevice);
technicianRouter.patch('/jobs/:id/tests', recordTest);
technicianRouter.post('/jobs/:id/portal-check', portalCheck);
technicianRouter.post('/jobs/:id/engine-kill-request', engineKill);
technicianRouter.post('/jobs/:id/engine-kill-unsupported', engineKillUnsupported);
technicianRouter.post('/jobs/:id/battery-low', batteryLow);
technicianRouter.post('/jobs/:id/submit', submit);
technicianRouter.get('/self-installations/options', selfOptions);
technicianRouter.get('/self-installations/customers', selfCustomers);
technicianRouter.get('/self-installations/vehicles', selfVehicles);
technicianRouter.get('/self-installations', selfMine);
technicianRouter.post('/self-installations', selfCreate);
technicianRouter.get('/stock', stock);
technicianRouter.get('/earnings', earnings);
technicianRouter.get('/installations', installationList);
technicianRouter.get('/removals', removalList);
technicianRouter.post('/jobs/:id/removal-confirm', removalConfirm);
technicianRouter.post('/jobs/:id/redo-confirm', redoConfirm);
