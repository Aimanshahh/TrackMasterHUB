import {
  getEarnings,
  getJob,
  getStock,
  getSummary,
  listJobs,
  markBatteryBackupLow,
  markEngineKillUnsupported,
  requestEngineKillTest,
  runPortalCheck,
  saveTest,
  selectStock,
  submitForReview,
} from './technician.service.js';
import { customerVehiclesForTechnician, mySelfInstallations, createSelfInstallation, searchCustomersForTechnician, selfInstallOptions } from './selfInstall.service.js';

async function summary(req, res, next) {
  try {
    return res.json({ data: await getSummary(req.user) });
  } catch (error) { next(error); }
}

async function jobs(req, res, next) {
  try {
    return res.json(await listJobs(req.user, req.query));
  } catch (error) { next(error); }
}

async function job(req, res, next) {
  try {
    return res.json({ data: await getJob(req.user, req.params.id) });
  } catch (error) { next(error); }
}

async function selectDevice(req, res, next) {
  try {
    return res.json({ data: await selectStock(req.user, req.params.id, req.body ?? {}) });
  } catch (error) { next(error); }
}

async function recordTest(req, res, next) {
  try {
    return res.json({ data: await saveTest(req.user, req.params.id, req.body ?? {}) });
  } catch (error) { next(error); }
}

async function engineKill(req, res, next) {
  try {
    return res.json({ data: await requestEngineKillTest(req.user, req.params.id, req.body ?? {}) });
  } catch (error) { next(error); }
}

async function portalCheck(req, res, next) {
  try {
    return res.json({ data: await runPortalCheck(req.user, req.params.id, { auto: req.body?.auto === true }) });
  } catch (error) { next(error); }
}

async function batteryLow(req, res, next) {
  try {
    return res.json({ data: await markBatteryBackupLow(req.user, req.params.id, req.body ?? {}) });
  } catch (error) { next(error); }
}

async function engineKillUnsupported(req, res, next) {
  try {
    return res.json({ data: await markEngineKillUnsupported(req.user, req.params.id, req.body ?? {}) });
  } catch (error) { next(error); }
}

async function submit(req, res, next) {
  try {
    return res.json({ data: await submitForReview(req.user, req.params.id) });
  } catch (error) { next(error); }
}

async function stock(req, res, next) {
  try {
    return res.json({ data: await getStock(req.user) });
  } catch (error) { next(error); }
}

async function earnings(req, res, next) {
  try {
    return res.json({ data: await getEarnings(req.user) });
  } catch (error) { next(error); }
}

import { confirmRemoval, currentTechnician, listInstallations, listRemovals } from './removal.service.js';
import { confirmRedo } from './redo.service.js';

async function removalConfirm(req, res, next) {
  try { return res.status(201).json({ data: await confirmRemoval(req.user, req.params.id, req.body ?? {}) }); } catch (error) { next(error); }
}
async function redoConfirm(req, res, next) {
  try {
    const technician = await currentTechnician(req.user);
    return res.status(201).json({ data: await confirmRedo(req.user, req.params.id, req.body ?? {}, technician) });
  } catch (error) { next(error); }
}
async function removalList(req, res, next) {
  try { return res.json({ data: await listRemovals(req.user) }); } catch (error) { next(error); }
}
async function installationList(req, res, next) {
  try { return res.json({ data: await listInstallations(req.user) }); } catch (error) { next(error); }
}

export {
  batteryLow, redoConfirm, removalConfirm, removalList, installationList, summary, jobs, job, selectDevice, recordTest, engineKill, portalCheck, engineKillUnsupported, submit, stock, earnings };

async function selfOptions(req, res, next) {
  try { return res.json({ data: await selfInstallOptions(req.user) }); } catch (error) { next(error); }
}
async function selfCustomers(req, res, next) {
  try { return res.json({ data: await searchCustomersForTechnician(req.user, req.query.q) }); } catch (error) { next(error); }
}
async function selfCreate(req, res, next) {
  try { return res.status(201).json({ data: await createSelfInstallation(req.user, req.body ?? {}) }); } catch (error) { next(error); }
}

async function selfVehicles(req, res, next) {
  try { return res.json({ data: await customerVehiclesForTechnician(req.user, req.query.customerId) }); } catch (error) { next(error); }
}
async function selfMine(req, res, next) {
  try { return res.json({ data: await mySelfInstallations(req.user) }); } catch (error) { next(error); }
}

export { selfOptions, selfCustomers, selfCreate, selfVehicles, selfMine };
