import express from 'express';
import { denyRoles, requireAuth, requireRole } from '../../middleware/auth.js';
import { getMergePreview, postMerge, getCustomerYears, checkDuplicates, getCustomerHistoryReport, getCustomers, getCustomer, createCustomerRecord, patchCustomerRecord, deleteCustomerRecord } from './customers.controller.js';
import { deleteHotLead, getHotLeads, postHotLead } from './hotLeads.controller.js';

const router = express.Router();

router.use(requireAuth);
router.use(denyRoles('technician'));

router.get('/', getCustomers);
router.get('/years', getCustomerYears);

/* Hot leads: a flag on the same customer record, not a second customer. */
router.get('/hot-leads', requireRole('admin', 'manager', 'salesperson'), getHotLeads);
router.post('/:id/hot-lead', requireRole('admin', 'manager', 'salesperson'), postHotLead);
router.delete('/:id/hot-lead', requireRole('admin', 'manager', 'salesperson'), deleteHotLead);

router.get('/check-duplicate', checkDuplicates);
router.get('/:id/history', getCustomerHistoryReport);
router.get('/:id', getCustomer);
router.post('/', createCustomerRecord);
router.get('/:id/merge-preview', requireRole('admin', 'manager', 'operations'), getMergePreview);
router.post('/:id/merge', requireRole('admin', 'manager', 'operations'), postMerge);
router.patch('/:id', patchCustomerRecord);
router.delete('/:id', requireRole('admin', 'manager', 'salesperson'), deleteCustomerRecord);

export const customersRouter = router;
