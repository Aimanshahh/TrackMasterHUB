import User from '../../models/User.js';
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

/* A salesperson takes payment only for their own customers (or a sale they made themselves). */
async function ownCustomer(req, customerId) {
  const { default: Customer } = await import('../../models/Customer.js');
  const customer = await Customer.findById(customerId).select('owner');
  if (!customer) return { error: { status: 404, message: 'No customer matches that id.' } };
  if (String(customer.owner) !== String(req.user.id)) return { error: { status: 403, message: 'You can record payments only for your own customers.' } };
  return { customer };
}

export const getMyCustomerPayments = async (req, res, next) => {
  try {
    const check = await ownCustomer(req, req.params.customerId);
    if (check.error) return res.status(check.error.status).json({ error: { message: check.error.message } });
    const { customerPaymentRows } = await import('../billing/billing.service.js');
    return res.json({ data: await customerPaymentRows(req.params.customerId) });
  } catch (error) { next(error); }
};

export const postMyCustomerPayment = async (req, res, next) => {
  try {
    const check = await ownCustomer(req, req.params.customerId);
    if (check.error) return res.status(check.error.status).json({ error: { message: check.error.message } });
    const { recordCustomerPayment, customerPaymentRows } = await import('../billing/billing.service.js');
    const body = req.body ?? {};
    const rows = await customerPaymentRows(req.params.customerId);
    if (!rows.some((row) => row.jobId === String(body.jobId))) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose one of this customer\'s finished installations.' } });
    }
    /* Installation payments only, and the vehicle must be one of this customer's finished installations. */
    const result = await recordCustomerPayment(req.params.customerId, {
      kind: 'installation',
      jobId: body.jobId,
      amount: body.amount,
      method: body.method,
      receivedAt: body.receivedAt,
      transactionRef: body.transactionRef,
      note: body.note,
      confirmOverpay: body.confirmOverpay === true,
      proof: body.proof,
    }, req.user);
    return res.status(201).json({ data: result });
  } catch (error) { next(error); }
};

export const postMyCustomerAmcPayment = async (req, res, next) => {
  try {
    const check = await ownCustomer(req, req.params.customerId);
    if (check.error) return res.status(check.error.status).json({ error: { message: check.error.message } });
    const { recordAmcPayment, customerPaymentRows } = await import('../billing/billing.service.js');
    const body = req.body ?? {};
    const rows = await customerPaymentRows(req.params.customerId);
    if (!rows.some((row) => row.jobId === String(body.jobId) && !row.removal)) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose one of this customer\'s finished installations.' } });
    }
    const result = await recordAmcPayment(req.params.customerId, {
      jobId: body.jobId,
      amount: body.amount,
      method: body.method,
      receivedAt: body.receivedAt,
      amcExpiryDate: body.amcExpiryDate,
      transactionRef: body.transactionRef,
      note: body.note,
      proof: body.proof,
    }, req.user);
    return res.status(201).json({ data: result });
  } catch (error) { next(error); }
};

/** Saves or removes the signed-in salesperson's own profile picture. */
export const putProfilePhoto = async (req, res, next) => {
  try {
    const photo = req.body?.photo ?? null;
    if (photo !== null && !(typeof photo === 'string' && photo.length <= 150000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(photo))) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a JPG, PNG or WebP picture.' } });
    }
    await User.updateOne({ _id: req.user._id }, photo ? { $set: { photo } } : { $unset: { photo: 1 } });
    return res.json({ data: { photo } });
  } catch (error) { next(error); }
};
