import { assignMicrophoneFromDevice, sendMicrophoneSim } from './microphoneSim.service.js';
import {
  assignMicrophone,
  createMicrophone,
  listMicrophones,
  listTestingQueue,
  microphoneTasks,
  microphoneAssigned,
  refreshReview,
  releaseMicrophone,
  reviewInstallation,
  updateSchedule,
  updateTechnicianRates,
} from './review.service.js';

async function getReviews(req, res, next) {
  try {
    return res.json(await listTestingQueue());
  } catch (error) { next(error); }
}

async function postReview(req, res, next) {
  try {
    return res.json({ data: await reviewInstallation(req.params.id, req.body ?? {}, req.user) });
  } catch (error) { next(error); }
}

async function postRefreshReview(req, res, next) {
  try {
    return res.json({ data: await refreshReview(req.params.id) });
  } catch (error) { next(error); }
}

async function patchSchedule(req, res, next) {
  try {
    return res.json({ data: { job: await updateSchedule(req.params.id, req.body ?? {}, req.user) } });
  } catch (error) { next(error); }
}

async function getMicrophones(req, res, next) {
  try {
    return res.json(await listMicrophones());
  } catch (error) { next(error); }
}

async function postMicrophone(req, res, next) {
  try {
    return res.status(201).json({ data: { microphone: await createMicrophone(req.body ?? {}, req.user) } });
  } catch (error) { next(error); }
}

async function postAssignMicrophone(req, res, next) {
  try {
    return res.json({ data: await assignMicrophone(req.params.id, req.body ?? {}, req.user) });
  } catch (error) { next(error); }
}

async function postAssignMicrophoneSim(req, res, next) {
  try {
    return res.json({ data: await assignMicrophoneFromDevice(req.params.jobId, req.body ?? {}, req.user) });
  } catch (error) { next(error); }
}

async function postSendMicrophoneSim(req, res, next) {
  try {
    return res.json({ data: await sendMicrophoneSim(req.params.jobId, String(req.body?.contact ?? 'primary'), req.user) });
  } catch (error) { next(error); }
}

async function postReleaseMicrophone(req, res, next) {
  try {
    return res.json({ data: { microphone: await releaseMicrophone(req.params.id, req.body ?? {}, req.user) } });
  } catch (error) { next(error); }
}

async function getMicrophoneTasks(req, res, next) {
  try {
    return res.json(await microphoneTasks());
  } catch (error) { next(error); }
}

async function getMicrophoneAssigned(req, res, next) {
  try {
    return res.json(await microphoneAssigned());
  } catch (error) { next(error); }
}

async function patchTechnicianRates(req, res, next) {
  try {
    return res.json({ data: { technician: await updateTechnicianRates(req.params.id, req.body ?? {}, req.user) } });
  } catch (error) { next(error); }
}

export {
  getReviews,
  postRefreshReview,
  postReview,
  patchSchedule,
  getMicrophones,
  postMicrophone,
  postAssignMicrophone,
  postAssignMicrophoneSim,
  postSendMicrophoneSim,
  postReleaseMicrophone,
  getMicrophoneTasks,
  getMicrophoneAssigned,
  patchTechnicianRates,
};
