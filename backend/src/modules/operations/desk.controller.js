import { applyStockCheck, previewStockCheck } from './stockCheck.service.js';
import { applyPortalLogins, autoApplyPortalLogins, previewPortalLogins } from './portalLogins.service.js';
import { applyShezzSync, previewShezzSync } from './shezz.service.js';
import { listFittedOutside, sendBackToStock } from './portalVehicle.js';
import { recordPastInstallation } from './backfill.service.js';
import { reverseRemovalJob, cancelRemovalJob, createRemovalJob, listRemovalJobs, searchInstalledVehicles } from '../technician/removal.service.js';
import { cancelTransferJob, createTransferJob, listTransferJobs, markTransferDone } from '../technician/transfer.service.js';
import { cancelRedoJob, createRedoJob, listRedoJobs } from '../technician/redo.service.js';
import { bindSimFromPortal } from './stockPortal.service.js';
import { getCustomerProfile, searchCustomers } from './customers.service.js';
import { createTemplate, listTemplates, previewMessage, sendTemplateMessage } from './whatsapp.service.js';

export async function getDeskCustomers(req, res, next) {
  try {
    return res.json(await searchCustomers({ search: req.query.search, limit: req.query.limit }));
  } catch (error) { next(error); }
}

export async function getDeskCustomer(req, res, next) {
  try {
    return res.json({ data: await getCustomerProfile(req.params.id) });
  } catch (error) { next(error); }
}

export async function getMessageTemplates(req, res, next) {
  try {
    return res.json(await listTemplates());
  } catch (error) { next(error); }
}

export async function postMessageTemplate(req, res, next) {
  try {
    return res.status(201).json({ data: { template: await createTemplate(req.body ?? {}, req.user) } });
  } catch (error) { next(error); }
}

export async function postMessagePreview(req, res, next) {
  try {
    return res.json({ data: await previewMessage(req.body ?? {}) });
  } catch (error) { next(error); }
}

export async function postWhatsAppSend(req, res, next) {
  try {
    return res.json({ data: await sendTemplateMessage(req.body ?? {}, req.user) });
  } catch (error) { next(error); }
}

export async function getShezzPreview(req, res, next) {
  try {
    return res.json({ data: await previewShezzSync() });
  } catch (error) { next(error); }
}

export async function postShezzSync(req, res, next) {
  try {
    return res.json({ data: await applyShezzSync(req.body ?? {}, req.user) });
  } catch (error) { next(error); }
}

export async function getStockCheck(req, res, next) {
  try { return res.json({ data: await previewStockCheck() }); } catch (error) { next(error); }
}

export async function postStockCheck(req, res, next) {
  try { return res.json({ data: await applyStockCheck(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

export async function getFittedOutside(req, res, next) {
  try { return res.json({ data: await listFittedOutside() }); } catch (error) { next(error); }
}

export async function postBackToStock(req, res, next) {
  try { return res.json({ data: await sendBackToStock(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

export async function postBindPortalSim(req, res, next) {
  try {
    return res.json({ data: await bindSimFromPortal(String(req.body?.imei ?? '').trim()) });
  } catch (error) { next(error); }
}

export async function getRemovalVehicles(req, res, next) {
  try { return res.json({ data: await searchInstalledVehicles(req.query.q) }); } catch (error) { next(error); }
}
export async function getRemovals(req, res, next) {
  try { return res.json({ data: await listRemovalJobs() }); } catch (error) { next(error); }
}
export async function postRemoval(req, res, next) {
  try { return res.status(201).json({ data: await createRemovalJob(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}
export async function getTransfers(req, res, next) {
  try { return res.json({ data: await listTransferJobs() }); } catch (error) { next(error); }
}
export async function postTransfer(req, res, next) {
  try { return res.status(201).json({ data: await createTransferJob(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}
export async function postTransferCancel(req, res, next) {
  try { return res.json({ data: await cancelTransferJob(req.params.id, req.user) }); } catch (error) { next(error); }
}
export async function postPastInstallation(req, res, next) {
  try { return res.status(201).json({ data: await recordPastInstallation(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

export async function postTransferDone(req, res, next) {
  try { return res.json({ data: await markTransferDone(req.params.id, req.body ?? {}, req.user) }); } catch (error) { next(error); }
}
export async function postRemovalCancel(req, res, next) {
  try { return res.json({ data: await cancelRemovalJob(req.params.id, req.user) }); } catch (error) { next(error); }
}
export async function postRemovalReverse(req, res, next) {
  try { return res.json({ data: await reverseRemovalJob(req.params.id, req.user) }); } catch (error) { next(error); }
}
export async function getRedos(req, res, next) {
  try { return res.json({ data: await listRedoJobs() }); } catch (error) { next(error); }
}
export async function postRedo(req, res, next) {
  try { return res.status(201).json({ data: await createRedoJob(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}
export async function postRedoCancel(req, res, next) {
  try { return res.json({ data: await cancelRedoJob(req.params.id, req.user) }); } catch (error) { next(error); }
}

export async function getPortalLogins(req, res, next) {
  try { return res.json({ data: await previewPortalLogins() }); } catch (error) { next(error); }
}

export async function postPortalLogins(req, res, next) {
  try { return res.json({ data: await applyPortalLogins(req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

export async function postPortalLoginsAuto(req, res, next) {
  try {
    const { refreshPortals } = await import('../technician/portalCheck.js');
    await refreshPortals();
    return res.json({ data: await autoApplyPortalLogins(req.user) });
  } catch (error) { next(error); }
}
