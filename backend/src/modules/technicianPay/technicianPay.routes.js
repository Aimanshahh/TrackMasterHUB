import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.js';
import {
  getAccount,
  listAccounts,
  recordPayment,
  reverseEarning,
  previewPayment,
  createInstallationPayment,
  markPaymentPaid,
  cancelPendingPayment,
  uploadProof,
  readProof,
} from './technicianPay.service.js';

export const technicianPayRouter = Router();

technicianPayRouter.use(requireAuth);

async function accounts(req, res, next) {
  try { return res.json(await listAccounts()); } catch (error) { next(error); }
}

async function account(req, res, next) {
  try { return res.json({ data: await getAccount(req.params.id) }); } catch (error) { next(error); }
}

async function postPayment(req, res, next) {
  try { return res.status(201).json({ data: await recordPayment(req.params.id, req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

async function postReverse(req, res, next) {
  try { return res.json({ data: await reverseEarning(req.params.id, req.body ?? {}, req.user) }); } catch (error) { next(error); }
}

const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };

/* Money is the admin's decision, never operations' or a technician's. */
technicianPayRouter.get('/', requireAdmin, accounts);
technicianPayRouter.get('/:id', requireAdmin, account);
technicianPayRouter.post('/:id/payments', requireAdmin, postPayment);
technicianPayRouter.post('/earnings/:id/reverse', requireAdmin, postReverse);

technicianPayRouter.post('/:id/preview', requireAdmin, wrap(async (req, res) => res.json({ data: await previewPayment(req.params.id, req.body ?? {}, req.user) })));
technicianPayRouter.post('/:id/installation-payments', requireAdmin, wrap(async (req, res) => res.status(201).json({ data: await createInstallationPayment(req.params.id, req.body ?? {}, req.user) })));
technicianPayRouter.post('/:id/proofs', requireAdmin, wrap(async (req, res) => res.status(201).json({ data: await uploadProof(req.params.id, req.body ?? {}, req.user) })));
technicianPayRouter.post('/payments/:paymentId/mark-paid', requireAdmin, wrap(async (req, res) => res.json({ data: await markPaymentPaid(req.params.paymentId, req.body ?? {}, req.user) })));
technicianPayRouter.post('/payments/:paymentId/cancel', requireAdmin, wrap(async (req, res) => res.json({ data: await cancelPendingPayment(req.params.paymentId, req.user) })));
technicianPayRouter.get('/proofs/:proofId', requireAdmin, wrap(async (req, res) => {
  const proof = await readProof(req.params.proofId);
  res.set('Content-Type', proof.mimeType);
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('X-Content-Type-Options', 'nosniff');
  return res.send(proof.bytes);
}));
