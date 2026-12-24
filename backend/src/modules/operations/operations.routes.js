import { makeError } from '../../middleware/errors.js';
import { errorCodes } from '../../config/errorCodes.js';
import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import {
  getDevices,
  getJobs,
  getSims,
  getStationStock,
  getSummary,
  getTechnicianStock,
  getTechnicians,
  patchDevice,
  postPairDevice,
  postUnpairDevice,
  patchDeviceConfigured,
  patchJob,
  removeJob,
  patchEngineKill,
  patchSim,
  patchTechnician,
  postDevice,
  postJob,
  postSim,
  postTechnician,
} from './operations.controller.js';
import {
  getMicrophoneTasks,
  getMicrophoneAssigned,
  getMicrophones,
  getReviews,
  patchSchedule,
  patchTechnicianRates,
  postAssignMicrophone,
  postAssignMicrophoneSim,
  postSendMicrophoneSim,
  postMicrophone,
  postReleaseMicrophone,
  postRefreshReview,
  postReview,
} from './review.controller.js';
import {
  getDeskCustomer,
  getDeskCustomers,
  getShezzPreview,
  getPortalLogins,
  postPortalLogins,
  postPortalLoginsAuto,
  getStockCheck,
  getFittedOutside,
  postBackToStock,
  postStockCheck,
  postShezzSync,
  getMessageTemplates,
  postMessagePreview,
  postMessageTemplate,
  postWhatsAppSend,
  postBindPortalSim,
  getRedos,
  postRedo,
  postRedoCancel,
  getRemovalVehicles,
  getRemovals,
  postRemoval,
  postRemovalCancel,
  postRemovalReverse,
  getTransfers,
  postTransfer,
  postTransferCancel,
  postTransferDone,
  postPastInstallation,
} from './desk.controller.js';

export const operationsRouter = Router();

operationsRouter.use(requireAuth);

const deskOnly = requireRole('admin', 'operations');
/* A manager may send AMC reminders only, not other templates (some of them carry app passwords). */
const managerAmcOnly = (req, _res, next) => (req.user.role === 'manager' && req.body?.amcReminder !== true
  ? next(makeError(errorCodes.FORBIDDEN, 'Managers can only send AMC reminders.', 403))
  : next());

operationsRouter.get('/summary', deskOnly, getSummary);
operationsRouter.get('/stock-by-station', deskOnly, getStationStock);

operationsRouter.get('/stock-by-technician', deskOnly, getTechnicianStock);

operationsRouter.get('/jobs', deskOnly, getJobs);
// A salesperson can push a customer request into the queue; only the desk can
// list the queue or change an existing job.
operationsRouter.post('/jobs', requireRole('admin', 'operations', 'salesperson'), postJob);
operationsRouter.patch('/jobs/:id', requireRole('admin', 'operations', 'manager'), patchJob);
operationsRouter.delete('/jobs/:id', requireRole('admin', 'operations', 'manager'), removeJob);
// Engine kill status is updated on its own, even after the installation is complete.
operationsRouter.patch('/jobs/:id/engine-kill', deskOnly, patchEngineKill);

operationsRouter.get('/technicians', deskOnly, getTechnicians);
operationsRouter.post('/technicians', deskOnly, postTechnician);
operationsRouter.patch('/technicians/:id', deskOnly, patchTechnician);
// Installation rates are money, so only the admin may change them.
operationsRouter.patch('/technicians/:id/rates', requireRole('admin'), patchTechnicianRates);

// Installation testing review: operations inspects what the technician submitted.
operationsRouter.get('/reviews', deskOnly, getReviews);
operationsRouter.post('/jobs/:id/review', deskOnly, postReview);
operationsRouter.post('/jobs/:id/review/refresh', deskOnly, postRefreshReview);
operationsRouter.patch('/jobs/:id/schedule', deskOnly, patchSchedule);

// One-way microphone numbers (Standard and Premium packages).
operationsRouter.get('/microphones', deskOnly, getMicrophones);
operationsRouter.post('/microphones', deskOnly, postMicrophone);
operationsRouter.post('/microphones/:id/assign', deskOnly, postAssignMicrophone);
operationsRouter.post('/microphones/:id/release', deskOnly, postReleaseMicrophone);
operationsRouter.post('/microphone-tasks/:jobId/assign-sim', deskOnly, postAssignMicrophoneSim);
operationsRouter.post('/microphone-tasks/:jobId/send-sim', deskOnly, postSendMicrophoneSim);
operationsRouter.get('/microphone-tasks', deskOnly, getMicrophoneTasks);
operationsRouter.get('/microphone-assigned', deskOnly, getMicrophoneAssigned);

operationsRouter.get('/devices', deskOnly, getDevices);
operationsRouter.post('/devices', deskOnly, postDevice);
operationsRouter.patch('/devices/:id', deskOnly, patchDevice);
operationsRouter.post('/devices/:id/pair', deskOnly, postPairDevice);
operationsRouter.post('/devices/:id/unpair', deskOnly, postUnpairDevice);
operationsRouter.patch('/devices/:id/configured', deskOnly, patchDeviceConfigured);

operationsRouter.get('/sims', deskOnly, getSims);
operationsRouter.post('/sims', deskOnly, postSim);
operationsRouter.patch('/sims/:id', deskOnly, patchSim);

// Search-first customer lookup and profile for the desk. No prices or security briefing.
operationsRouter.get('/shezz/preview', deskOnly, getShezzPreview);
operationsRouter.post('/shezz/sync', deskOnly, postShezzSync);
operationsRouter.get('/portal-logins', deskOnly, getPortalLogins);
operationsRouter.post('/portal-logins', deskOnly, postPortalLogins);
operationsRouter.post('/portal-logins/auto', deskOnly, postPortalLoginsAuto);
operationsRouter.get('/stock-check', deskOnly, getStockCheck);
operationsRouter.post('/stock-check', deskOnly, postStockCheck);
operationsRouter.get('/fitted-devices', deskOnly, getFittedOutside);
operationsRouter.post('/fitted-devices/back-to-stock', deskOnly, postBackToStock);
operationsRouter.post('/stock-portal/bind-sim', deskOnly, postBindPortalSim);
operationsRouter.get('/removals/vehicles', deskOnly, getRemovalVehicles);
operationsRouter.get('/removals', deskOnly, getRemovals);
operationsRouter.post('/removals', deskOnly, postRemoval);
operationsRouter.post('/removals/:id/cancel', deskOnly, postRemovalCancel);
operationsRouter.get('/transfers', deskOnly, getTransfers);
operationsRouter.post('/transfers', deskOnly, postTransfer);
operationsRouter.post('/transfers/:id/cancel', deskOnly, postTransferCancel);
operationsRouter.post('/transfers/:id/done', deskOnly, postTransferDone);
operationsRouter.post('/past-installations', requireRole('admin'), postPastInstallation);
operationsRouter.post('/removals/:id/undo', requireRole('admin'), postRemovalReverse);
operationsRouter.get('/redos', deskOnly, getRedos);
operationsRouter.post('/redos', deskOnly, postRedo);
operationsRouter.post('/redos/:id/cancel', deskOnly, postRedoCancel);
operationsRouter.get('/customers', deskOnly, getDeskCustomers);
operationsRouter.get('/customers/:id', deskOnly, getDeskCustomer);

// WhatsApp template sender (goes out through the WhatsApp gateway).
operationsRouter.get('/message-templates', deskOnly, getMessageTemplates);
operationsRouter.post('/message-templates', deskOnly, postMessageTemplate);
operationsRouter.post('/whatsapp/preview', requireRole('admin', 'operations', 'manager'), managerAmcOnly, postMessagePreview);
operationsRouter.post('/whatsapp/send', requireRole('admin', 'operations', 'manager'), managerAmcOnly, postWhatsAppSend);
