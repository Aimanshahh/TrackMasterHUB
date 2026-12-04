import { Router } from 'express';

import { requireAuth, requireRole } from '../../middleware/auth.js';
import {
  approveRefundRequest, createRefundRequest, getRefundRequest, listRefundRequests, rejectRefundRequest, searchRefundableInvoices,
} from './refunds.service.js';

export const refundsRouter = Router();
const wrap = (fn) => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };

refundsRouter.use(requireAuth);
const desk = requireRole('admin', 'operations', 'manager');
const adminOnly = requireRole('admin');

refundsRouter.get('/invoices', desk, wrap(async (req, res) => res.json({ data: await searchRefundableInvoices(req.query.q) })));
refundsRouter.get('/', desk, wrap(async (req, res) => res.json({ data: await listRefundRequests({ status: req.query.status }) })));
refundsRouter.get('/:id', desk, wrap(async (req, res) => res.json({ data: await getRefundRequest(req.params.id) })));
refundsRouter.post('/', requireRole('admin', 'operations'), wrap(async (req, res) => res.status(201).json({ data: await createRefundRequest(req.body ?? {}, req.user) })));
refundsRouter.post('/:id/approve', adminOnly, wrap(async (req, res) => res.json({ data: await approveRefundRequest(req.params.id, req.body ?? {}, req.user) })));
refundsRouter.post('/:id/reject', adminOnly, wrap(async (req, res) => res.json({ data: await rejectRefundRequest(req.params.id, req.body ?? {}, req.user) })));
