import { deleteSale } from '../operations/operations.service.js';
import { getSummary, listMyJobs, updateJobPackage } from './salesperson.service.js';

export const getMySummary = async (req, res) => {
  try {
    const data = await getSummary(req.user._id);
    res.json({ data });
  } catch (error) {
    res.status(500).json({ error: { message: error.message } });
  }
};

export const removeMySale = async (req, res) => {
  try {
    res.json({ data: await deleteSale(req.params.jobId, req.user) });
  } catch (error) {
    res.status(error.status ?? 400).json({ error: { message: error.message } });
  }
};

export const getMyJobs = async (req, res) => {
  try {
    const data = await listMyJobs(req.user._id, req.query);
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const updatePackage = async (req, res) => {
  try {
    const { packageKey, quotedPrice, packageChecklist, packageFeatures, approvalReason } = req.body;
    if (!packageKey || quotedPrice === undefined) {
      return res.status(400).json({ error: { message: "packageKey and quotedPrice are required." } });
    }
    const job = await updateJobPackage(req.user._id, req.params.jobId, packageKey, quotedPrice, { packageChecklist, packageFeatures, approvalReason });
    res.json({ success: true, job: job.toApiJson() });
  } catch (error) {
    res.status(400).json({ error: { message: error.message } });
  }
};
